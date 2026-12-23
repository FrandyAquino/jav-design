import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { NodeInput } from "../../../src/core/model/schema.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { prepareImage } from "../../../src/editor/services/figImages.ts";
import type { PenPasteJob, PenPasteResult } from "../../../src/editor/services/penPaste.ts";
import {
  PEN_IMAGES_ACTION, PEN_IMAGES_ERRORS, applyPenImages, choosePenImageFolder, copyIds, pastePen, type PenPasteSession,
} from "../../../src/editor/state/importPen.ts";
import {
  PEN_FOLDER_LIMITS, penDirFromFiles, penImagesSummary, planPenImageUpdates, readPenImageFolder, type PenDirEntry, type PenDirHandle, type PenPickedFile,
} from "../../../src/editor/state/penImages.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { useToasts } from "../../../src/editor/state/toasts.ts";
import { pngBytes } from "../../helpers/figFixtures.ts";

const png = pngBytes(3, 2, [255, 0, 0, 255]);
const buf = (b: Uint8Array): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

function dir(files: Record<string, Uint8Array | { size: number }>, extra: PenDirEntry[] = [], reads: string[] = []): PenDirHandle {
  return {
    async *values() {
      for (const e of extra) yield e;
      for (const [name, data] of Object.entries(files)) {
        yield {
          kind: "file" as const,
          name,
          getFile: async () => ({
            size: data instanceof Uint8Array ? data.length : data.size,
            arrayBuffer: async () => {
              reads.push(name);
              return data instanceof Uint8Array ? buf(data) : new ArrayBuffer(0);
            },
          }),
        };
      }
    },
  };
}

test("readPenImageFolder: empareja por nombre (sin mayúsculas ni ruta), valida por bytes, tope antes de leer", async () => {
  const reads: string[] = [];
  const folder = dir(
    {
      "Foto.PNG": png,
      "falsa.png": new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"),
      "enorme.png": { size: PEN_FOLDER_LIMITS.maxFileBytes + 1 },
      "sobra.png": png,
    },
    [{ kind: "directory", name: "foto.png" }],
    reads,
  );
  const res = await readPenImageFolder(folder, ["file:///Users/otra/foto.png", "./falsa.png", "../x/enorme.png", "falta.png", "../"]);
  assert.deepEqual([...res.images.keys()], ["foto.png"]);
  assert.match(res.images.get("foto.png")!.src, /^data:image\/png;base64,/);
  assert.deepEqual([res.images.get("foto.png")!.width, res.images.get("foto.png")!.height], [3, 2]);
  assert.deepEqual(res.rejected.sort(), ["enorme.png", "falsa.png"]);
  assert.deepEqual(res.missing, ["falta.png"]);
  assert.ok(!reads.includes("enorme.png"), "lo grande no se lee");
  assert.ok(!reads.includes("sobra.png"), "lo que no se pidió no se lee");
});

test("readPenImageFolder: tope total de caracteres y archivos que fallan al leer", async () => {
  const big = { src: `data:image/png;base64,${"A".repeat(PEN_FOLDER_LIMITS.maxTotalChars - 100)}`, width: 1, height: 1 };
  const res = await readPenImageFolder(dir({ "a.png": png, "b.png": png }), ["a.png", "b.png"], async () => big);
  assert.equal(res.images.size, 1);
  assert.equal(res.rejected.length, 1);
  const broken: PenDirHandle = { async *values() { yield { kind: "file", name: "a.png", getFile: async () => { throw new Error("permiso"); } }; } };
  assert.deepEqual((await readPenImageFolder(broken, ["a.png"])).rejected, ["a.png"]);
  // Usa la preparación real (sniff) por defecto.
  assert.deepEqual(await prepareImage(png), (await readPenImageFolder(dir({ "a.png": png }), ["a.png"])).images.get("a.png"));
});

/** Carpeta con subcarpetas: `{ "images/a.png": bytes }` (datos sintéticos). */
function tree(files: Record<string, Uint8Array>, reads: string[] = []): PenDirHandle {
  const picked: PenPickedFile[] = Object.entries(files).map(([path, data]) => ({
    name: path.split("/").at(-1)!,
    webkitRelativePath: `raiz/${path}`,
    size: data.length,
    arrayBuffer: async () => {
      reads.push(path);
      return buf(data);
    },
  }));
  return penDirFromFiles(picked);
}

test("readPenImageFolder: busca en subcarpetas (≤ 4 niveles) y desempata homónimos por la ruta de la url", async () => {
  const red = png, blue = pngBytes(1, 1, [0, 0, 255, 255]);
  const reads: string[] = [];
  const folder = tree({ "foto.png": red, "images/foto.png": blue, "a/b/c/d/lejos.png": png, "a/b/c/d/e/honda.png": png, "otra/logo.png": png }, reads);
  const res = await readPenImageFolder(folder, ["./images/foto.png", "lejos.png", "honda.png", "file:///x/logo.png"]);
  assert.deepEqual(res.images.get("foto.png"), await prepareImage(blue), "gana la de ./images/");
  assert.ok(res.images.has("lejos.png") && res.images.has("logo.png"));
  assert.deepEqual(res.missing, ["honda.png"], "más de 4 niveles no se miran");
  assert.ok(!reads.includes("foto.png"), "el homónimo perdedor no se lee");
  // Sin carpeta en la url, a igualdad gana el menos profundo.
  const shallow = await readPenImageFolder(tree({ "x/foto.png": blue, "foto.png": red }), ["foto.png"]);
  assert.deepEqual(shallow.images.get("foto.png"), await prepareImage(red));
});

test("readPenImageFolder: tope de entradas entre todas las subcarpetas", async () => {
  const many: Record<string, Uint8Array> = {};
  for (let i = 0; i < PEN_FOLDER_LIMITS.maxEntries + 10; i++) many[`d${i % 3}/f${i}.txt`] = new Uint8Array(1);
  many["zz/final.png"] = png;
  const res = await readPenImageFolder(tree(many), ["final.png"]);
  assert.deepEqual(res.missing, ["final.png"]);
});

test("planPenImageUpdates: un rectángulo recortado que pasa a imagen pierde el marcador gris", () => {
  const a = { id: "r", type: "image", width: 10, height: 10, fill: "#D9D9D9" } as NodeInput;
  const b = { type: "image", width: 10, height: 10, src: "data:image/png;base64,AAAA", crop: { x: 0, y: 0, w: 0.5, h: 1 } } as NodeInput;
  const plan = planPenImageUpdates(a, b, docWith(a));
  assert.deepEqual(plan.ops, [{ op: "update", id: "r", props: { src: "data:image/png;base64,AAAA", crop: { x: 0, y: 0, w: 0.5, h: 1 }, fill: null } }]);
  // Si la persona cambió el relleno, no se toca nada de esa capa.
  const doc = docWith(a);
  (doc.pages[0]!.children[0]! as { fill: unknown }).fill = "#000000";
  assert.equal(planPenImageUpdates(a, b, doc).stale, 1);
});

const pasted = (): NodeInput => ({
  id: "root", type: "frame", width: 100, height: 100, children: [
    { id: "logo", type: "rect", width: 10, height: 10, fill: "#D9D9D9" },
    { id: "caja", type: "rect", width: 10, height: 10, fill: "#ff0000" },
    { id: "capas", type: "rect", width: 10, height: 10, fill: [{ type: "solid", color: "#00ff00" }, "#D9D9D9"] },
  ],
}) as NodeInput;
const withImages = (): NodeInput => ({
  type: "frame", width: 100, height: 100, children: [
    { type: "rect", width: 10, height: 10, fill: { type: "image", src: "data:image/png;base64,AAAA", fit: "contain" } },
    { type: "rect", width: 10, height: 10, fill: "#ff0000" },
    { type: "rect", width: 10, height: 10, fill: [{ type: "solid", color: "#00ff00" }, { type: "image", src: "data:image/png;base64,BBBB", fit: "stretch" }] },
  ],
}) as NodeInput;
const docWith = (node: NodeInput): JavDocument => {
  const doc = blankDocument("Pen");
  doc.pages[0]!.children = [structuredClone(node) as JavNode];
  return doc;
};

test("planPenImageUpdates: un update por capa que gana imagen, con su capa y su modo; no pisa lo cambiado", () => {
  const plan = planPenImageUpdates(pasted(), withImages(), docWith(pasted()));
  assert.deepEqual(plan.ops, [
    { op: "update", id: "capas", props: { fill: [{ type: "solid", color: "#00ff00" }, { type: "image", src: "data:image/png;base64,BBBB", fit: "stretch" }] } },
    { op: "update", id: "logo", props: { fill: { type: "image", src: "data:image/png;base64,AAAA", fit: "contain" } } },
  ]);
  assert.deepEqual([plan.applied, plan.stale], [2, 0]);
  // La persona cambió el relleno del logo y borró «capas»: no se tocan.
  const doc = docWith(pasted());
  const root = doc.pages[0]!.children[0]!;
  root.children![0]!.fill = "#123456";
  root.children!.splice(2, 1);
  const plan2 = planPenImageUpdates(pasted(), withImages(), doc);
  assert.deepEqual(plan2.ops, []);
  assert.deepEqual([plan2.applied, plan2.stale], [0, 2]);
  // Mismo relleno con las claves en otro orden: sigue siendo «como se pegó».
  const doc3 = docWith(pasted());
  (doc3.pages[0]!.children[0]!.children![2]! as { fill: unknown }).fill = [{ color: "#00ff00", type: "solid" }, "#D9D9D9"];
  assert.equal(planPenImageUpdates(pasted(), withImages(), doc3).applied, 2);
});

test("copyIds y resumen", () => {
  const b = withImages();
  copyIds(pasted(), b);
  assert.deepEqual([b.id, ...b.children!.map((c) => c.id)], ["root", "logo", "caja", "capas"]);
  assert.deepEqual(penImagesSummary({ applied: 2, stale: 0 }, { missing: [], rejected: [] }), { message: "Imágenes de Pen: 2 capas con imagen" });
  const s = penImagesSummary({ applied: 1, stale: 1 }, { missing: ["a.png"], rejected: ["b\n.png"] });
  assert.equal(s.message, "Imágenes de Pen: 1 capa con imagen · 1 no encontrada en la carpeta · 1 no válida o demasiado grande · 1 capa cambió desde el pegado y no se tocó");
  assert.equal(s.tip, "No encontradas: a.png\nNo válidas: b .png");
});

class FakeSocket {
  static OPEN = 1;
  static last: FakeSocket | null = null;
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() {
    FakeSocket.last = this;
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
  }
}

test("pastePen + carpeta: un lote para pegar, aviso con «Elegir carpeta…» y un lote «Imágenes de Pen»", async (t) => {
  const { connect } = await import("../../../src/editor/services/net.ts");
  const g = globalThis as unknown as { WebSocket: unknown; location: unknown };
  const saved = { ws: g.WebSocket, location: g.location };
  g.WebSocket = FakeSocket;
  g.location = { protocol: "http:", host: "127.0.0.1:4573" };
  const dispose = connect();
  t.after(() => {
    dispose();
    g.WebSocket = saved.ws;
    g.location = saved.location;
  });
  const ws = FakeSocket.last!;
  ws.readyState = 1;
  ws.onopen?.();
  const doc = blankDocument("Actual");
  const pageId = doc.pages[0]!.id;
  useEditor.setState({ doc, docId: "d1", pageId, error: null, tool: "rect", selection: [] });
  useToasts.setState({ toasts: [] });

  const jobs: PenPasteJob[] = [];
  const convert = async (job: PenPasteJob): Promise<PenPasteResult> => {
    jobs.push(job);
    const node = job.images?.length ? withImages() : pasted();
    for (const n of [node, ...(node.children ?? [])]) delete n.id;
    return { node, warnings: ["Aviso de prueba"], imageUrls: ["file:///x/logo.png", "file:///x/capas.png"] };
  };
  const paste = () => pastePen("<span data-pen-node-clipboard=\"x\">", { x: 10.4, y: 20 }, convert);
  const pending = paste();
  await paste();
  await new Promise(resolve => setImmediate(resolve));
  const batches = () => ws.sent.map((s) => JSON.parse(s) as { type: string; ref: string; node: NodeInput; updates: { op: string; id: string }[] }).filter((m) => m.type.startsWith("pen:"));
  assert.equal(batches().length, 1);
  assert.equal(batches()[0]!.type, "pen:paste");
  const reply = (ref: string, ok = true) => ws.onmessage?.({ data: JSON.stringify({ type: "pen:result", ref, ok, warnings: [], error: "rechazo" }) });
  assert.deepEqual(useEditor.getState().selection, []);
  reply(batches()[0]!.ref);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(useEditor.getState().tool, "rect");
  assert.equal(useToasts.getState().toasts.length, 0);
  const inserted = batches()[0]!.node;
  useEditor.setState({ doc: docWith(inserted) });
  await pending;
  assert.deepEqual(useEditor.getState().selection, [inserted.id]);
  assert.deepEqual(jobs[0], { html: "<span data-pen-node-clipboard=\"x\">", at: { x: 10, y: 20 } });
  const toast = useToasts.getState().toasts.at(-1)!;
  assert.equal(toast.message, "Pegado desde Pen · 2 imágenes sin cargar");
  assert.equal(toast.tip, "Aviso de prueba");
  assert.deepEqual(toast.actions.map((a) => a.label), [PEN_IMAGES_ACTION]);

  const session: PenPasteSession = { html: "h", at: { x: 10, y: 20 }, node: inserted, imageUrls: ["file:///x/logo.png", "file:///x/capas.png"], docId: "d1", convert };

  // Sin selector de carpetas: mensaje claro, nada se envía.
  await choosePenImageFolder(session, null);
  assert.equal(useEditor.getState().error, PEN_IMAGES_ERRORS.noPicker);
  // Cancelar el selector no es un error.
  useEditor.setState({ error: null });
  await choosePenImageFolder(session, async () => { throw new DOMException("cancelado", "AbortError"); });
  assert.equal(useEditor.getState().error, null);

  // Doble clic: el segundo no abre otro selector mientras el primero sigue abierto.
  let opened = 0;
  let release!: (d: PenDirHandle) => void;
  const slow = async () => {
    opened++;
    return new Promise<PenDirHandle>((r) => (release = r));
  };
  const first = choosePenImageFolder(session, slow);
  await choosePenImageFolder(session, slow);
  assert.equal(opened, 1);
  release(dir({ "logo.png": png, "capas.png": png }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(batches().length, 2);
  const imgBatch = batches()[1]!;
  assert.equal(imgBatch.type, "pen:images");
  assert.deepEqual(imgBatch.updates.map((o) => [o.op, o.id]).sort(), [["update", inserted.children![0]!.id], ["update", inserted.children![2]!.id]].sort());
  reply(imgBatch.ref);
  await first;
  assert.equal(jobs.at(-1)!.images!.length, 2);
  assert.match(useToasts.getState().toasts.at(-1)!.message, /^Imágenes de Pen: 2 capas con imagen$/);

  useToasts.setState({ toasts: [] });
  const refused = paste();
  await new Promise(resolve => setImmediate(resolve));
  reply(batches()[2]!.ref, false);
  await refused;
  assert.match(useEditor.getState().error ?? "", /rechazo/);
  assert.deepEqual(useEditor.getState().selection, [inserted.id]);
  assert.equal(useToasts.getState().toasts.length, 0);

  const moved = paste();
  await new Promise(resolve => setImmediate(resolve));
  reply(batches()[3]!.ref);
  useEditor.setState({ pageId: "otra", selection: [], tool: "rect" });
  await moved;
  assert.equal(useEditor.getState().tool, "rect");
  assert.deepEqual(useEditor.getState().selection, []);
  const info = useToasts.getState().toasts.at(-1)!;
  assert.match(info.message, /página de origen/);
  assert.equal(info.tip, "Aviso de prueba");
  assert.equal(info.actions[0]?.label, PEN_IMAGES_ACTION);

  // Otro documento abierto: no se envía a ciegas.
  useEditor.setState({ docId: "otro" });
  await applyPenImages(session, { images: new Map([["logo.png", { src: "data:image/png;base64,AAAA", width: 1, height: 1 }]]), missing: [], rejected: [] });
  assert.equal(useEditor.getState().error, PEN_IMAGES_ERRORS.moved);
  assert.equal(batches().length, 4);
});
