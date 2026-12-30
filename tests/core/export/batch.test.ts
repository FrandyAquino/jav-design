import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { newExportNames, outputDimensions, renderExportItems, type FileVariant } from "../../../src/core/export/batch.ts";
import { storedZipParts } from "../../../src/core/export/zip.ts";

test("los nombres de exportación conservan acentos, escalas y unicidad sin rutas", () => {
  const name = newExportNames();
  const variant: FileVariant = { format: "png", size: { kind: "scale", value: 2 } };
  assert.equal(name("../Diseño/ Portada", variant), "Diseño- Portada@2x.png");
  assert.equal(name("../diseño/ portada", variant), "diseño- portada (2)@2x.png");
  assert.equal(name("CON", variant), "_CON@2x.png");
  assert.equal(name("Portada", { ...variant, size: { kind: "scale", value: 0.5 } }), "Portada@0.5x.png");
  assert.equal(name("Portada", { ...variant, format: "svg", size: { kind: "width", value: 240 } }), "Portada@240w.svg");
});

test("la escala 4× y los lados fijos usan las proporciones medidas y el límite de salida", () => {
  assert.deepEqual(outputDimensions({ kind: "scale", value: 4 }, 430, 270), { width: 1720, height: 1080, reduced: false });
  assert.deepEqual(outputDimensions({ kind: "width", value: 64 }, 430, 270), { width: 64, height: 40, reduced: false });
  assert.deepEqual(outputDimensions({ kind: "height", value: 2500 }, 1280, 640), { width: 4000, height: 2000, reduced: true });
  assert.throws(() => outputDimensions({ kind: "width", value: 0 }, 100, 100));
});

test("unzip verifica las entradas ZIP almacenadas, incluso vacías y con UTF-8", async () => {
  const folder = mkdtempSync(join(tmpdir(), "jav-export-zip-"));
  try {
    const bytes = new TextEncoder().encode("datos ✓");
    const archive = join(folder, "export.zip");
    const parts = storedZipParts([{ name: "Diseño@2x.svg", bytes }, { name: "vacío.png", bytes: new Uint8Array() }]);
    assert.equal(parts[1], bytes, "reutiliza el búfer de cada archivo");
    writeFileSync(archive, new Uint8Array(await new Blob(parts).arrayBuffer()));
    assert.match(execFileSync("unzip", ["-t", archive], { encoding: "utf8" }), /No errors detected/);
    assert.deepEqual(execFileSync("unzip", ["-p", archive, "*@2x.svg"]), Buffer.from(bytes));
    assert.throws(() => storedZipParts([{ name: "../escape", bytes }]), /Nombre de archivo ZIP no válido/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("un archivo fallido conserva el orden y las otras salidas", async () => {
  const log: string[] = [];
  const outputs = await renderExportItems([1, 2, 3].map(value => ({ name: `capa-${value}`, value })), async value => {
    if (value === 2) throw new Error("Recurso inválido");
    return { result: value };
  }, update => log.push(`${update.name}:${update.status}`), new AbortController().signal);
  assert.deepEqual(outputs, [1, 3]);
  assert.deepEqual(log, ["capa-1:running", "capa-1:done", "capa-2:running", "capa-2:failed", "capa-3:running", "capa-3:done"]);
});

test("el aborto durante una captura impide publicar su resultado y empezar otro archivo", async () => {
  const controller = new AbortController();
  const starts: number[] = [];
  const updates: string[] = [];
  await assert.rejects(renderExportItems([1, 2, 3].map(value => ({ name: String(value), value })), async value => {
    starts.push(value);
    if (value === 2) controller.abort();
    return { result: value };
  }, update => updates.push(update.status), controller.signal), { name: "AbortError" });
  assert.deepEqual(starts, [1, 2]);
  assert.deepEqual(updates, ["running", "done", "running"]);
});

test("un SVG no lleva sufijo de escala en el nombre", () => {
  const name = newExportNames();
  const size = { kind: "scale" as const, value: 2 };
  assert.equal(name("Tarjeta", { format: "svg", size }), "Tarjeta.svg");
  assert.equal(name("Tarjeta", { format: "pdf", size }), "Tarjeta@2x.pdf");
  assert.equal(name("Tarjeta", { format: "png", size }), "Tarjeta@2x.png");
});
