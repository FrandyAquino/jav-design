import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { ExportProgress, FileTarget, FileVariant } from "../../../src/core/export/batch.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { exportCounts, exportFiles, type DialogVariant } from "../../../src/editor/services/exportFiles.ts";
import type { screenshot, ScreenshotRequest, ScreenshotResult } from "../../../src/editor/services/screenshot.ts";
import { useEditor } from "../../../src/editor/state/store.ts";

const saved = useEditor.getState();
const png: FileVariant = { format: "png", size: { kind: "scale", value: 1 } };
const pdf: FileVariant = { ...png, format: "pdf" };
const targets: FileTarget[] = [
  { id: "a", page: "p", name: "Pantalla A" },
  { id: "b", page: "p", name: "Pantalla B" },
  { id: "c", page: "p", name: "Pantalla C" },
];

beforeEach(() => {
  const doc = blankDocument("Proyecto");
  doc.pages = [
    { id: "p", name: "Principal", children: targets.map(({ id, name }) => ({ id: id!, name, type: "frame", width: 100, height: 80 })) },
    { id: "q", name: "Secundaria", children: [] },
  ];
  useEditor.setState({ doc, docId: "proyecto-a", pageId: "p" });
});

afterEach(() => useEditor.setState(saved, true));

function shot(width = 100, data = "png"): ScreenshotResult {
  return { data: btoa(data), mimeType: "image/png", width, height: 80, context: 0, scale: 1 };
}

function jpeg(width: number, scale: number): ScreenshotResult {
  const height = 80 * scale;
  const w = width * scale;
  const binary = String.fromCharCode(0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, w >> 8, w & 255, 1, 1, 0x11, 0, 0xff, 0xd9);
  return { ...shot(w, binary), mimeType: "image/jpeg", height, scale };
}

function fixture(capture: typeof screenshot = async req => shot(100, req.id)) {
  const downloads: { blob: Blob; name: string }[] = [];
  const log: ExportProgress[] = [];
  const controller = new AbortController();
  const run = (list: readonly FileTarget[], variants: readonly DialogVariant[]) => exportFiles("proyecto-a", list, variants, "Documento",
    update => log.push(update), controller.signal, { capture, save: (blob, name) => downloads.push({ blob, name }) });
  return { downloads, log, controller, run };
}

async function unzip(blob: Blob, ...args: string[]) {
  const folder = await mkdtemp(join(tmpdir(), "jav-export-files-"));
  try {
    const file = join(folder, "salida.zip");
    await writeFile(file, new Uint8Array(await blob.arrayBuffer()));
    return execFileSync("unzip", [args[0]!, file, ...args.slice(1)], { encoding: "utf8" }).trim();
  } finally {
    await rm(folder, { force: true, recursive: true });
  }
}

test("un archivo sale directo; los archivos de un lote salen en un solo ZIP", async () => {
  const f = fixture();
  assert.equal(await f.run(targets.slice(0, 1), [png]), 1);
  assert.equal(f.downloads[0]?.name, "Pantalla A.png");
  assert.equal(f.downloads[0]?.blob.type, "image/png");
  assert.equal(await f.downloads[0]?.blob.text(), "a");
  assert.equal(await f.run(targets.slice(0, 2), [png]), 2);
  assert.equal(f.downloads[1]?.name, "Documento.zip");
  assert.equal(f.downloads[1]?.blob.type, "application/zip");
  assert.equal(await unzip(f.downloads[1]!.blob, "-Z1"), "Pantalla A.png\nPantalla B.png");
});

test("cada configuración PDF produce un archivo y conserva el orden de las páginas válidas", async () => {
  const visits: string[] = [];
  const f = fixture(async (req, _signal, size) => {
    assert.equal(req.format, "jpeg");
    visits.push(`${req.id}@${size?.value}`);
    if (req.id === "b") return shot();
    return jpeg(req.id === "a" ? 100 : 140, size!.value);
  });
  const two: FileVariant = { ...pdf, size: { kind: "scale", value: 2 } };
  assert.deepEqual(exportCounts(3, [pdf]), { items: 3, files: 1 });
  assert.equal(await f.run([targets[2]!, targets[1]!, targets[0]!], [pdf]), 1);
  const document = await f.downloads[0]!.blob.text();
  assert.equal(f.downloads[0]!.blob.type, "application/pdf");
  assert.match(document, /\/Count 2/);
  assert.deepEqual([...document.matchAll(/\/MediaBox \[0 0 (\d+) 60\]/g)].map(match => match[1]), ["105", "75"]);
  assert.deepEqual(visits, ["c@1", "b@1", "a@1"]);
  assert.deepEqual(f.log.filter(update => update.status === "failed").map(update => update.message), ["La captura no es un JPEG válido"]);
  assert.equal(await f.run(targets, [pdf, two]), 2);
  assert.equal(await unzip(f.downloads[1]!.blob, "-Z1"), "Documento.pdf\nDocumento@2x.pdf");
  assert.match(await unzip(f.downloads[1]!.blob, "-p", "Documento@2x.pdf"), /\/Width 200 \/Height 160/);
});

test("código: nombres seguros y únicos, identidad explícita y un tema para todo el ZIP", async t => {
  useEditor.setState({ doc: { ...useEditor.getState().doc!, name: "CON" } });
  const requests: URL[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get("x-jav-client"), "editor");
    const target = new URL(url, "http://jav.test");
    requests.push(target);
    return new Response(target.searchParams.get("format"), { headers: { "content-disposition": 'attachment; filename="LPT1.html"' } });
  });
  const f = fixture();
  const list = [{ ...targets[0]!, name: "CON" }, { ...targets[1]!, name: "con" }];
  const formats: DialogVariant[] = [{ format: "html" }, { format: "react" }, { format: "theme" }, { format: "theme" }];
  assert.deepEqual(exportCounts(list.length, formats), { items: 5, files: 5 });
  assert.equal(await f.run(list, formats), 5);
  assert.equal(await unzip(f.downloads[0]!.blob, "-Z1"), "_CON.html\n_CON.tsx\n_con (2).html\n_con (2).tsx\n_con.theme.css");
  assert.match(await unzip(f.downloads[0]!.blob, "-p", "_con.theme.css"), /@theme/);
  assert.ok(requests.every(url => url.searchParams.get("docId") === "proyecto-a"));
  assert.deepEqual(requests.map(url => url.searchParams.get("fitFrame")), ["1", null, "1", null]);
  assert.equal(await f.run(list.slice(0, 1), [{ format: "html" }]), 1);
  assert.equal(f.downloads[1]!.name, "_LPT1.html");
});

test("el límite acumulado de 160 MB conserva lo preparado y deja pasar los siguientes archivos pequeños", async t => {
  let requests = 0;
  t.mock.method(globalThis, "fetch", async () => {
    if (++requests === 2) {
      const response = new Response("grande", { headers: { "content-length": String(160 * 1024 * 1024) } });
      t.mock.method(response, "arrayBuffer", () => assert.fail("no debe leer los bytes que superarían el límite"));
      return response;
    }
    return new Response("pequeño");
  });
  const f = fixture();
  assert.equal(await f.run(targets, [{ format: "html" }]), 2);
  assert.equal(await unzip(f.downloads[0]!.blob, "-Z1"), "Pantalla A.html\nPantalla C.html");
  assert.deepEqual(f.log.filter(update => update.status === "failed").map(update => update.message),
    ["Se alcanzó el límite de 160 MB por exportación"]);
});

test("ediciones concurrentes conservan las capturas y solo fallan las capas o páginas eliminadas", async () => {
  const calls: ScreenshotRequest[] = [];
  const f = fixture(async req => {
    calls.push(req);
    if (req.id === "a") {
      const doc = useEditor.getState().doc!;
      const [a, , c] = doc.pages[0]!.children;
      useEditor.setState({ doc: { ...doc, pages: [
        { ...doc.pages[0]!, children: [{ ...a!, width: 120 }] },
        { id: "r", name: "Movida", children: [c!] },
      ] } });
    }
    return shot();
  });
  const list = [...targets, { page: "q", name: "Secundaria" }];
  assert.equal(await f.run(list, [png]), 2);
  assert.deepEqual(calls.map(req => [req.id, req.page]), [["a", "p"], ["c", "r"]]);
  assert.equal(await unzip(f.downloads[0]!.blob, "-Z1"), "Pantalla A.png\nPantalla C.png");
  assert.deepEqual(f.log.filter(update => update.status === "failed").map(update => update.message), [
    "La capa ya no existe en el documento", "La página ya no existe en el documento",
  ]);
});

test("cambiar de documento durante un elemento conserva los anteriores e invalida el resto aunque se vuelva", async () => {
  const calls: (string | undefined)[] = [];
  const f = fixture(async req => {
    calls.push(req.id);
    if (req.id === "b") {
      useEditor.setState({ docId: "proyecto-b" });
      useEditor.setState({ docId: "proyecto-a" });
    }
    return shot();
  });
  assert.equal(await f.run(targets, [png]), 1);
  assert.deepEqual(calls, ["a", "b"]);
  assert.equal(await unzip(f.downloads[0]!.blob, "-Z1"), "Pantalla A.png");
  assert.deepEqual(f.log.filter(update => update.status === "failed").map(update => update.message), [
    "Se cambió de documento durante la exportación",
    "Se cambió de documento durante la exportación",
  ]);
});

test("un lote de otro documento se rechaza antes de usar ids coincidentes", async () => {
  const f = fixture(async () => assert.fail("no debe capturar el documento activo"));
  useEditor.setState({ docId: "proyecto-b" });
  await assert.rejects(f.run(targets, [png]), /El documento ya no está abierto/);
  assert.deepEqual(f.downloads, []);
});

test("cancelar el lote aborta la captura, descarta las salidas y evita los siguientes elementos", async () => {
  const calls: (string | undefined)[] = [];
  const f = fixture(async (req, signal) => {
    calls.push(req.id);
    if (req.id === "b") {
      f.controller.abort();
      assert.equal(signal?.aborted, true);
    }
    return shot();
  });
  await assert.rejects(f.run(targets, [png]), { name: "AbortError" });
  assert.deepEqual(calls, ["a", "b"]);
  assert.equal(f.downloads.length, 0);
});

test("el plazo cancela un elemento bloqueado con un mensaje en español y deja pasar el siguiente", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(async (req, signal) => {
    if (req.id !== "a") return shot();
    t.mock.timers.tick(60_000);
    assert.equal(signal?.aborted, true);
    return new Promise(() => {});
  });
  assert.equal(await f.run(targets.slice(0, 2), [png]), 1);
  assert.deepEqual(f.log.filter(update => update.status === "failed").map(update => update.message),
    ["La exportación del elemento tardó más de 60 s"]);
});
