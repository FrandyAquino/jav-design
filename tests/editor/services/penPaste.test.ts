import assert from "node:assert/strict";
import { test } from "node:test";
import { PEN_PASTE_ERRORS } from "../../../src/core/pen/penClipboard.ts";
import { PEN_CONVERT_ERRORS, PEN_CONVERT_LIMITS } from "../../../src/core/pen/penConvert.ts";
import { parseNodeInput } from "../../../src/core/model/schema.ts";
import { FIG_WORKER_TIMEOUT_MS, REASON_TIMEOUT, convertPenPasteInWorker, setFigWorkerFactory, type WorkerLike } from "../../../src/editor/services/figClient.ts";
import { runFigJob, type FigWorkerRequest } from "../../../src/editor/services/figWorker.ts";
import { PEN_IMAGE_LIMITS, penImageName, penImagesFrom, penImageUrls, penReasonOf, runPenPasteJob } from "../../../src/editor/services/penPaste.ts";

const penHtml = (nodes: unknown[]): string =>
  `<meta charset="utf-8"><span data-pen-node-clipboard="${Buffer.from(JSON.stringify({ source: "x", localData: [], remoteData: { nodes } })).toString("base64")}">Node ID: a</span>`;
const imageFill = (url: string, mode = "cover") => ({ type: "image", enabled: true, url, mode });

test("penImageName: solo el nombre de archivo, en minúsculas, sin rutas ni `..`", () => {
  assert.equal(penImageName("file:///Users/x/Documents/Foto%20Grande.PNG"), "foto grande.png");
  assert.equal(penImageName("./img/a.png?v=2#frag"), "a.png");
  assert.equal(penImageName("C:\\fotos\\b.jpg"), "b.jpg");
  assert.equal(penImageName("a.webp"), "a.webp");
  for (const bad of ["", "file:///x/", "../", "..", "./.", "x/%2e%2e", "dir/a%2Fb.png", "a%5Cb.png", "a%0Ab.png", "a%00.png", "x".repeat(PEN_IMAGE_LIMITS.maxUrlChars + 1)]) {
    assert.equal(penImageName(bad), null, bad);
  }
  // Un escape roto no rompe: se compara tal cual.
  assert.equal(penImageName("dir/a%zz.png"), "a%zz.png");
});

test("penImageUrls: urls distintas de rellenos image activos, en orden, en todo el árbol", () => {
  const roots = [
    { type: "frame", fill: imageFill("file:///a/uno.png"), children: [
      { type: "rectangle", fill: ["#fff", imageFill("./dos.jpg"), { ...imageFill("./apagada.png"), enabled: false }] },
      { type: "group", children: [{ type: "rectangle", fill: imageFill("file:///a/uno.png") }] },
    ] },
    { type: "rectangle", fill: imageFill("../") },
    "basura", null, 7,
  ];
  assert.deepEqual(penImageUrls(roots), ["file:///a/uno.png", "./dos.jpg"]);
  // Topes: profundidad.
  let deep: Record<string, unknown> = { type: "rectangle", fill: imageFill("hondo.png") };
  for (let i = 0; i < PEN_IMAGE_LIMITS.maxDepth + 2; i++) deep = { type: "frame", children: [deep] };
  assert.deepEqual(penImageUrls([deep]), []);
  // Topes: cantidad.
  const many = Array.from({ length: PEN_IMAGE_LIMITS.maxImages + 50 }, (_, i) => ({ type: "rectangle", fill: imageFill(`i${i}.png`) }));
  assert.equal(penImageUrls(many).length, PEN_IMAGE_LIMITS.maxImages);
});

test("penImagesFrom: busca por nombre de archivo, no por ruta", () => {
  const img = { src: "data:image/png;base64,AAAA", width: 2, height: 3 };
  const images = penImagesFrom(new Map([["foto.png", img]]), 100);
  assert.deepEqual(images.get("file:///otra/carpeta/FOTO.png"), img);
  assert.equal(images.get("./otra.png"), null);
  assert.equal(images.get("../"), null);
  assert.equal(images.budget.chars, 100);
});

test("runPenPasteJob: convierte, lista las imágenes y filtra imágenes que no son data:image", () => {
  const html = penHtml([{ type: "frame", width: 100, height: 50, children: [{ type: "rectangle", width: 10, height: 10, fill: imageFill("file:///x/foto.png") }] }]);
  const res = runPenPasteJob({ html, at: { x: 3, y: 4 }, images: [["foto.png", { src: "javascript:alert(1)", width: 1, height: 1 }]] });
  parseNodeInput(res.node);
  assert.deepEqual({ x: res.node.x, y: res.node.y }, { x: 3, y: 4 });
  assert.deepEqual(res.imageUrls, ["file:///x/foto.png"]);
  assert.ok(!JSON.stringify(res.node).includes("javascript:"));
});

test("runPenPasteJob / penReasonOf: motivos conocidos; lo interno no se filtra", () => {
  assert.throws(() => runPenPasteJob({ html: "<p>nada</p>", at: { x: 0, y: 0 } }), (e) => penReasonOf(e) === PEN_PASTE_ERRORS.unreadable);
  assert.throws(() => runPenPasteJob({ html: penHtml([]), at: { x: 0, y: 0 } }), (e) => penReasonOf(e) === PEN_PASTE_ERRORS.empty);
  const many = Array.from({ length: PEN_CONVERT_LIMITS.maxNodes + 1 }, () => ({ type: "rectangle", width: 1, height: 1 }));
  assert.throws(() => runPenPasteJob({ html: penHtml(many), at: { x: 0, y: 0 } }), (e) => penReasonOf(e) === PEN_CONVERT_ERRORS.tooMany);
  assert.equal(penReasonOf(new TypeError("Cannot read x of undefined")), PEN_PASTE_ERRORS.unreadable);
  assert.equal(penReasonOf(new Error("detalle interno /Users/x")), PEN_PASTE_ERRORS.unreadable);
  assert.equal(penReasonOf("cadena"), PEN_PASTE_ERRORS.unreadable);
});

test("más de 4.000 capas conservan la última imagen, variables locales, temas e importes", () => {
  const nodes = [{ type: "frame", theme: { mode: "dark" }, fill: "$paper", children: [
    ...Array.from({ length: 4000 }, () => ({ type: "rectangle", width: 2, height: 2 })),
    { type: "text", content: "$25k" }, { type: "text", content: "$" }, { type: "text", content: "$label" },
    { type: "rectangle", width: 20, height: 20, fill: imageFill("foto.png") },
  ] }];
  const variables = { paper: { type: "color", value: [{ value: "#fff" }, { value: "#111", theme: { mode: "dark" } }] },
    label: { type: "string", value: "Ventas" } };
  const html = `<span data-pen-node-clipboard="${Buffer.from(JSON.stringify({ remoteData: { nodes, variables } })).toString("base64")}">`;
  const { node, imageUrls } = runPenPasteJob({ html, at: { x: 0, y: 0 } });
  assert.equal(node.fill, "#111");
  assert.deepEqual(node.children?.slice(-4, -1).map(c => c.text), ["$25k", "$", "Ventas"]);
  assert.deepEqual(imageUrls, ["foto.png"]);
});

test("los PNG opcionales de script y shader conservan los hijos, nunca las instrucciones", () => {
  const html = penHtml([{ type: "frame", id: "header", fill: { type: "shader", url: "hostil.glsl" }, children: [
    { type: "script", width: 200, height: 100, id: "plot", scriptUri: "hostil.js" },
    { type: "text", content: "Título" },
  ] }]);
  const at = { x: 1, y: 2 };
  const empty = runPenPasteJob({ html, at });
  assert.deepEqual(empty.imageUrls, ["header.background.png", "plot.png"]);
  const image = { src: "data:image/png;base64,AAAA", width: 200, height: 100 };
  const { node } = runPenPasteJob({ html, at, images: empty.imageUrls.map(name => [name, image]) });
  assert.equal(node.children?.length, 2);
  assert.equal(node.children?.[1]?.text, "Título");
  assert.deepEqual(node.fill, node.children?.[0]?.fill);
  assert.match(JSON.stringify(node.fill), /image\/png/);
  assert.doesNotMatch(JSON.stringify(node), /hostil/);
  parseNodeInput(node);
});

class FakeWorker implements WorkerLike {
  static all: FakeWorker[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  terminated = 0;
  posted: FigWorkerRequest[] = [];
  constructor(private readonly behave: (w: FakeWorker, msg: FigWorkerRequest) => void) {
    FakeWorker.all.push(this);
  }
  postMessage(msg: FigWorkerRequest) {
    this.posted.push(msg);
    queueMicrotask(() => this.behave(this, msg));
  }
  terminate() {
    this.terminated++;
  }
}

test("worker pen-paste: el hilo principal solo envía el HTML; error con su motivo; a los N ms se mata", async (t) => {
  t.after(() => setFigWorkerFactory(null));
  assert.equal(FIG_WORKER_TIMEOUT_MS, 60_000);
  setFigWorkerFactory(() => new FakeWorker((w, msg) => void runFigJob(msg).then((res) => w.onmessage?.({ data: res }))));
  const html = penHtml([{ type: "rectangle", width: 10, height: 10, fill: "#ff0000" }]);
  const res = await convertPenPasteInWorker({ html, at: { x: 1, y: 2 } });
  assert.deepEqual([res.node.type, res.node.x, res.node.y, res.node.fill], ["rect", 1, 2, "#ff0000"]);
  const w = FakeWorker.all.at(-1)!;
  assert.equal(w.terminated, 1);
  assert.deepEqual(Object.keys(w.posted[0]!).sort(), ["at", "html", "id", "kind"]);
  assert.equal(w.posted[0]!.kind, "pen-paste");

  await assert.rejects(convertPenPasteInWorker({ html: penHtml([]), at: { x: 0, y: 0 } }), { message: PEN_PASTE_ERRORS.empty });
  assert.equal(FakeWorker.all.at(-1)!.terminated, 1);

  // Una respuesta de otro tipo (un worker antiguo o roto) no se acepta.
  setFigWorkerFactory(() => new FakeWorker((wk, msg) => wk.onmessage?.({ data: { id: msg.id, ok: true, kind: "paste", node: { type: "rect" }, warnings: [], nodes: 1 } })));
  await assert.rejects(convertPenPasteInWorker({ html, at: { x: 0, y: 0 } }), { message: PEN_PASTE_ERRORS.unreadable });

  setFigWorkerFactory(() => new FakeWorker(() => {}));
  await assert.rejects(convertPenPasteInWorker({ html, at: { x: 0, y: 0 } }, 20), { message: REASON_TIMEOUT });
  assert.equal(FakeWorker.all.at(-1)!.terminated, 1);

  setFigWorkerFactory(() => new FakeWorker((wk) => wk.onerror?.(new Error("sin memoria"))));
  await assert.rejects(convertPenPasteInWorker({ html, at: { x: 0, y: 0 } }), { message: PEN_PASTE_ERRORS.unreadable });
});
