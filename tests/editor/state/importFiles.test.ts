import { planSvgBatch } from "../../../src/editor/state/svgBatch.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { SVG_LIMITS } from "../../../src/core/model/svgXml.ts";
import {
  IMPORT_GAP,
  MAX_SVG_FILES,
  baseName,
  errorPrefix,
  importToast,
  pastedSvgText,
  readSvgFiles,
  splitSvgFiles,
  type FileLike,
} from "../../../src/editor/state/importFiles.ts";

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20" viewBox="0 0 40 20"><rect width="40" height="20" fill="#f00"/></svg>';
const EMPTY = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"></svg>';

function file(name: string, content: string, size = content.length): FileLike {
  return {
    name,
    size,
    slice: (start = 0, end = content.length) => ({ text: async () => content.slice(start, end) }),
    text: async () => content,
  };
}

test("baseName y errorPrefix: con y sin nombre", () => {
  assert.equal(baseName("logo.svg"), "logo");
  assert.equal(baseName("a.b.svg"), "a.b");
  assert.equal(baseName("sin-extension"), "sin-extension");
  assert.equal(errorPrefix("logo.svg"), "No se pudo importar «logo.svg»: ");
  assert.equal(errorPrefix(), "No se pudo importar el SVG: ");
});

test("splitSvgFiles: decide por contenido, nunca por extensión ni por tipo", async () => {
  const png = file("foto.png", "\u0089PNG\r\n\u001a\n....");
  const fake = file("falso.png", SVG);
  const real = file("raro.svg", "\u0089PNG\r\n\u001a\n....");
  const bom = file("bom.svg", `﻿<?xml version="1.0"?>\n<!-- hola -->\n${SVG}`);
  const { svgs, others } = await splitSvgFiles([png, fake, real, bom]);
  assert.deepEqual(svgs.map((f) => f.name), ["falso.png", "bom.svg"]);
  assert.deepEqual(others.map((f) => f.name), ["foto.png", "raro.svg"]);
});

test("splitSvgFiles: solo lee la cabecera, no el archivo entero", async () => {
  let asked = 0;
  const big: FileLike = {
    name: "grande.svg",
    size: 5_000_000,
    slice: (_s, e) => ({
      text: async () => {
        asked = e ?? -1;
        return SVG;
      },
    }),
    text: async () => assert.fail("no debe leerse entero"),
  };
  const { svgs } = await splitSvgFiles([big]);
  assert.equal(svgs.length, 1);
  assert.ok(asked > 0 && asked <= 4096);
});

test("readSvgFiles: más de 1 MB es error directo y no se lee", async () => {
  const heavy: FileLike = { ...file("pesa.svg", SVG), size: SVG_LIMITS.maxBytes + 1, text: async () => assert.fail("no debe leerse") };
  const ok = file("ok.svg", SVG);
  const { items, errors } = await readSvgFiles([heavy, ok]);
  assert.deepEqual(errors, ["No se pudo importar «pesa.svg»: pesa más de 1 MB"]);
  assert.deepEqual(items, [{ text: SVG, name: "ok.svg" }]);
});

test("planSvgBatch: una op por SVG, nombre del archivo, ids únicos y en fila con hueco", () => {
  const taken = new Set<string>();
  const plan = planSvgBatch([{ text: SVG, name: "logo.svg" }, { text: SVG, name: "marca.svg" }], { x: 100, y: 50 }, taken);
  assert.equal(plan.errors.length, 0);
  assert.equal(plan.ops.length, 2);
  assert.equal(plan.ids.length, 2);
  assert.notEqual(plan.ids[0], plan.ids[1]);
  const [a, b] = plan.ops.map((op) => (op.op === "insert" ? (op.node as Record<string, unknown>) : {}));
  assert.equal(a!.name, "logo");
  assert.equal(a!.id, plan.ids[0]);
  assert.equal(a!.x, 100);
  assert.equal(a!.y, 50);
  assert.equal(b!.name, "marca");
  assert.equal(b!.x, 100 + 40 + IMPORT_GAP);
  assert.equal(plan.end, 100 + 2 * (40 + IMPORT_GAP));
});

test("planSvgBatch: pegado sin nombre usa «SVG» (o el <title>)", () => {
  const plan = planSvgBatch([{ text: SVG }, { text: SVG.replace("<rect", "<title>Mi icono</title><rect") }], { x: 0, y: 0 }, new Set());
  const names = plan.ops.map((op) => (op.op === "insert" ? (op.node as { name: string }).name : ""));
  assert.deepEqual(names, ["SVG", "Mi icono"]);
});

test("planSvgBatch: el que falla da su error con prefijo y el resto entra", () => {
  const plan = planSvgBatch(
    [{ text: EMPTY, name: "vacio.svg" }, { text: "<svg><g></svg>", name: "roto.svg" }, { text: SVG, name: "bien.svg" }, { text: EMPTY }],
    { x: 0, y: 0 },
    new Set(),
  );
  assert.equal(plan.ops.length, 1);
  assert.deepEqual(plan.errors[0], "No se pudo importar «vacio.svg»: no tiene nada que importar");
  assert.match(plan.errors[1]!, /^No se pudo importar «roto\.svg»: el XML no es válido \(línea 1: /);
  assert.equal(plan.errors[2], "No se pudo importar el SVG: no tiene nada que importar");
});

test("planSvgBatch: DOCTYPE da el error exacto", () => {
  const plan = planSvgBatch([{ text: `<!DOCTYPE svg [<!ENTITY a "b">]>${SVG}`, name: "x.svg" }], { x: 0, y: 0 }, new Set());
  assert.deepEqual(plan.errors, ["No se pudo importar «x.svg»: usa DOCTYPE o entidades, que no se admiten"]);
  assert.equal(plan.ops.length, 0);
});

test("planSvgBatch: los avisos de la conversión se recogen", () => {
  const withText = SVG.replace("</svg>", '<text x="1" y="9">Hola</text></svg>');
  const plan = planSvgBatch([{ text: withText, name: "t.svg" }], { x: 0, y: 0 }, new Set());
  assert.equal(plan.ops.length, 1);
  assert.ok(plan.warnings.some((w) => /texto/.test(w)));
});

test("importToast: sin avisos no hay toast; con avisos, el resumen y la lista en el tip", () => {
  assert.equal(importToast([]), null);
  assert.deepEqual(importToast(["1 texto no se importó"]), { message: "SVG importado · 1 aviso", tip: "1 texto no se importó" });
  const t = importToast(["a", "b", "c"])!;
  assert.equal(t.message, "SVG importado · 3 avisos");
  assert.equal(t.tip, "a\nb\nc");
});

test("pastedSvgText: image/svg+xml o text/plain que lo parece; texto normal, no", () => {
  const clip = (data: Record<string, string>) => ({ getData: (t: string) => data[t] ?? "" });
  assert.equal(pastedSvgText(clip({ "image/svg+xml": SVG })), SVG);
  assert.equal(pastedSvgText(clip({ "text/plain": `  \n${SVG}` })), `  \n${SVG}`);
  assert.equal(pastedSvgText(clip({ "text/plain": "hola <svg> mundo" })), null);
  assert.equal(pastedSvgText(clip({})), null);
});

test("tope de 10 SVG por gesto", () => {
  assert.equal(MAX_SVG_FILES, 10);
});

// Spec 024 · D4: un gesto con `.jav` solo importa documentos.
test("insertDroppedFiles: con un .jav no inserta imágenes ni SVG y avisa de los ignorados", async () => {
  const { insertDroppedFiles } = await import("../../../src/editor/state/importFiles.ts");
  const { useEditor } = await import("../../../src/editor/state/store.ts");
  const { useToasts } = await import("../../../src/editor/state/toasts.ts");
  const { blankDocument } = await import("../../../src/core/library/starter.ts");
  const doc = blankDocument("Actual");
  useEditor.setState({ doc, connected: false, error: null });
  useToasts.setState({ toasts: [] });
  const jav = file("copia.txt", '{"format": "jav", "pages": []}');
  const png = file("foto.png", "\u0089PNG\r\n\u001a\n....");
  const svg = file("logo.svg", SVG);
  await insertDroppedFiles([png, jav, svg] as unknown as File[], { x: 0, y: 0 });
  // Sin conexión el .jav da su error (no el de «no es una imagen compatible») y el documento no cambia.
  assert.equal(useEditor.getState().error, "No se pudo importar «copia.txt»: no hay conexión con el servidor");
  assert.equal(useEditor.getState().doc, doc);
  assert.deepEqual(useToasts.getState().toasts.map((t) => t.message), ["Se ignoraron 2 archivos que no son .jav. Suéltalos por separado."]);
});

test("insertDroppedFiles: sin documento, un .jav se importa igual (va antes de mirar doc)", async () => {
  const { insertDroppedFiles } = await import("../../../src/editor/state/importFiles.ts");
  const { useEditor } = await import("../../../src/editor/state/store.ts");
  useEditor.setState({ doc: null, connected: false, error: null });
  await insertDroppedFiles([file("p.jav", '{"format":"jav"}')] as unknown as File[], { x: 0, y: 0 });
  assert.equal(useEditor.getState().error, "No se pudo importar «p.jav»: no hay conexión con el servidor");
});

// Spec 026 · D11: un gesto con `.fig` solo importa documentos (`.fig` y `.jav`), en su orden.
function binFile(name: string, bytes: Uint8Array) {
  const ab = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  return {
    name,
    size: bytes.length,
    slice: (s = 0, e = bytes.length) => ({ arrayBuffer: async () => ab(bytes.slice(s, e)), text: async () => new TextDecoder().decode(bytes.slice(s, e)) }),
    text: async () => new TextDecoder().decode(bytes),
    arrayBuffer: async () => ab(bytes),
  };
}
const FIG_HEAD = new TextEncoder().encode("fig-kiwi0\u0000\u0000\u0000");

test("insertDroppedFiles: con un .fig no inserta imágenes ni SVG; importa .fig y .jav y avisa de los ignorados", async () => {
  const { insertDroppedFiles } = await import("../../../src/editor/state/importFiles.ts");
  const { useEditor } = await import("../../../src/editor/state/store.ts");
  const { useToasts } = await import("../../../src/editor/state/toasts.ts");
  const { blankDocument } = await import("../../../src/core/library/starter.ts");
  const doc = blankDocument("Actual");
  useEditor.setState({ doc, connected: false, error: null });
  useToasts.setState({ toasts: [] });
  const fig = binFile("diseño.png", FIG_HEAD);
  const jav = binFile("notas.txt", new TextEncoder().encode('{"format": "jav", "pages": []}'));
  const png = binFile("foto.png", new TextEncoder().encode("\u0089PNG\r\n\u001a\n...."));
  const svg = binFile("logo.svg", new TextEncoder().encode(SVG));
  await insertDroppedFiles([png, fig, svg, jav] as unknown as File[], { x: 0, y: 0 });
  // Sin conexión: los dos documentos dan su error (no «no es una imagen compatible») y el documento no cambia.
  assert.equal(
    useEditor.getState().error,
    "No se pudieron importar 2 archivos: «diseño.png» (no hay conexión con el servidor) · «notas.txt» (no hay conexión con el servidor)",
  );
  assert.equal(useEditor.getState().doc, doc);
  assert.deepEqual(useToasts.getState().toasts.map((t) => t.message), ["Se ignoraron 2 archivos que no son documentos (.fig o .jav). Suéltalos por separado."]);
});

test("insertDroppedFiles: un ZIP cualquiera va al camino de Figma; sin .fig, el .jav sigue como en la 024", async () => {
  const { insertDroppedFiles } = await import("../../../src/editor/state/importFiles.ts");
  const { useEditor } = await import("../../../src/editor/state/store.ts");
  const { useToasts } = await import("../../../src/editor/state/toasts.ts");
  useEditor.setState({ doc: null, connected: false, error: null });
  useToasts.setState({ toasts: [] });
  await insertDroppedFiles([binFile("cosas.zip", Uint8Array.of(0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0))] as unknown as File[], { x: 0, y: 0 });
  assert.equal(useEditor.getState().error, "No se pudo importar «cosas.zip»: no hay conexión con el servidor");
  assert.deepEqual(useToasts.getState().toasts, []);
  useEditor.setState({ error: null });
  await insertDroppedFiles([binFile("p.jav", new TextEncoder().encode('{"format":"jav"}')), file("foto.png", "\u0089PNG")] as unknown as File[], { x: 0, y: 0 });
  assert.deepEqual(useToasts.getState().toasts.map((t) => t.message), ["Se ignoró 1 archivo que no es .jav. Suéltalo por separado."]);
});

test("insertDroppedFiles: soltar un .fig con una importación en curso → «Espera a que termine…» sin leer", async () => {
  const { insertDroppedFiles } = await import("../../../src/editor/state/importFiles.ts");
  const { useEditor } = await import("../../../src/editor/state/store.ts");
  const { setImportingFig } = await import("../../../src/editor/state/importFig.ts");
  useEditor.setState({ connected: true, error: null });
  setImportingFig(true);
  try {
    const fig = { ...binFile("d.fig", FIG_HEAD), arrayBuffer: async () => assert.fail("no debe leerse") };
    await insertDroppedFiles([fig] as unknown as File[], { x: 0, y: 0 });
    assert.equal(useEditor.getState().error, "Espera a que termine la importación en curso");
    useEditor.setState({ error: null });
    // También un .jav suelto mientras se importa un .fig.
    await insertDroppedFiles([binFile("p.jav", new TextEncoder().encode('{"format":"jav"}'))] as unknown as File[], { x: 0, y: 0 });
    assert.equal(useEditor.getState().error, "Espera a que termine la importación en curso");
  } finally {
    setImportingFig(false);
    useEditor.setState({ connected: false });
  }
});
