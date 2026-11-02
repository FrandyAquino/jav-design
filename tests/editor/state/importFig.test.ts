import assert from "node:assert/strict";
import { test } from "node:test";
import { FIG_ERRORS } from "../../../src/core/figma/figArchive.ts";
import { FIG_PASTE_ERRORS } from "../../../src/core/figma/figClipboard.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { parseNodeInput, repairDocument, validateDocument, type NodeInput } from "../../../src/core/model/schema.ts";
import { collectIds } from "../../../src/core/model/tree.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";
import {
  FIG_WORKER_TIMEOUT_MS, REASON_TIMEOUT, convertFigFile, convertFigPaste, setFigWorkerFactory, type WorkerLike,
} from "../../../src/editor/services/figClient.ts";
import { FIG_IMAGE_LIMITS, prepareFigImages, prepareImage, type Recompress } from "../../../src/editor/services/figImages.ts";
import { REASON_DOC_TOO_BIG, REASON_PASTE_TOO_BIG, figDocName, pasteTooBig, runFigJob, type FigWorkerRequest } from "../../../src/editor/services/figWorker.ts";
import type { ImportedDocument } from "../../../src/editor/services/net.ts";
import {
  MAX_FIG_FILE_BYTES, PASTE_INTENT, convertingMessage, countInputNodes, documentsSummary, ignoredDocumentsMessage,
  REASON_PASTE_MOVED, importFigFile, pasteErrorMessage, pasteFigma, pasteToast, pastedFigmaHtml, planFigPaste, splitFigFiles,
  type DocumentDone, type FigFileLike,
} from "../../../src/editor/state/importFig.ts";
import { REASON_OFFLINE } from "../../../src/editor/state/importJav.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { useToasts } from "../../../src/editor/state/toasts.ts";
import { FigBuilder, figCanvas, figFile, imagePaint, matrix, pasteHtml, pngBytes, sampleMessage, sha1Hex, solid } from "../../helpers/figFixtures.ts";

const buf = (b: Uint8Array): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

/** Archivo de bytes (sin `File`). `onRead` cuenta lecturas completas. */
function bin(name: string, bytes: Uint8Array, opts: { size?: number; onRead?: () => void; readFails?: boolean } = {}): FigFileLike {
  return {
    name,
    size: opts.size ?? bytes.length,
    slice: (s = 0, e = bytes.length) => ({ arrayBuffer: async () => buf(bytes.slice(s, e)) }),
    arrayBuffer: async () => {
      opts.onRead?.();
      if (opts.readFails) throw new Error("falla");
      return buf(bytes);
    },
  };
}
const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const PNG = pngBytes(2, 2, [0, 0, 0, 255]);
const doc = (name: string, droppedCount = 0): ImportedDocument => ({ id: name.toLowerCase(), name, dropped: Array.from({ length: droppedCount }, (_, i) => `v${i}`), droppedCount });
const fig = (name: string, pages: number, warnings: string[] = [], dropped = 0): DocumentDone => ({ kind: "fig", doc: doc(name, dropped), pages, warnings });

// --- Detección y topes ---------------------------------------------------------------------------------

test("splitFigFiles: por contenido; un .fig llamado .png va a Figma, un PNG llamado .fig no, todo ZIP sí", async () => {
  const realFig = bin("foto.png", figCanvas(sampleMessage()));
  const fakeFig = bin("diseño.fig", PNG);
  const zip = bin("cosas.zip", Uint8Array.of(0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0));
  const jam = bin("pizarra.jam", ascii("fig-jam.0000"));
  const broken: FigFileLike = { name: "roto", size: 1, slice: () => ({ arrayBuffer: async () => Promise.reject(new Error("x")) }), arrayBuffer: async () => assert.fail() };
  const { figs, others } = await splitFigFiles([realFig, fakeFig, zip, jam, broken]);
  assert.deepEqual(figs.map((f) => f.name), ["foto.png", "cosas.zip", "pizarra.jam"]);
  assert.deepEqual(others.map((f) => f.name), ["diseño.fig", "roto"]);
});

test("importFigFile: 100 MB + 1 no se lee; sin conexión no se lee; lectura fallida", async () => {
  assert.equal(MAX_FIG_FILE_BYTES, 100 * 1024 * 1024);
  let reads = 0;
  const neverConvert = async () => assert.fail("no debe convertirse");
  useEditor.setState({ connected: true });
  assert.deepEqual(await importFigFile(bin("g.fig", ascii("fig-kiwi"), { size: MAX_FIG_FILE_BYTES + 1, onRead: () => reads++ }), undefined, neverConvert), { reason: "pesa más de 100 MB" });
  useEditor.setState({ connected: false });
  assert.deepEqual(await importFigFile(bin("p.fig", ascii("fig-kiwi"), { onRead: () => reads++ }), undefined, neverConvert), { reason: REASON_OFFLINE });
  assert.equal(reads, 0);
  useEditor.setState({ connected: true });
  assert.deepEqual(await importFigFile(bin("p.fig", ascii("fig-kiwi"), { readFails: true }), undefined, neverConvert), { reason: "no se pudo leer el archivo" });
  // El motivo de la conversión pasa tal cual y no se envía nada.
  let sent = 0;
  const res = await importFigFile(bin("p.fig", ascii("fig-kiwi")), () => sent++, async () => Promise.reject(new Error(FIG_ERRORS.figjam)));
  assert.deepEqual(res, { reason: FIG_ERRORS.figjam });
  assert.equal(sent, 0);
  useEditor.setState({ connected: false });
});

// --- Copy ----------------------------------------------------------------------------------------------

test("copy exacto: progreso, ignorados y resúmenes (uno, varios, avisos, descartes, .jav solo)", () => {
  assert.equal(convertingMessage(0, 1, "diseño.fig"), "Convirtiendo «diseño.fig»…");
  assert.equal(convertingMessage(1, 3, "diseño.fig"), "Convirtiendo 2 de 3: «diseño.fig»…");
  assert.equal(ignoredDocumentsMessage(1), "Se ignoró 1 archivo que no es un documento (.fig o .jav). Suéltalo por separado.");
  assert.equal(ignoredDocumentsMessage(2), "Se ignoraron 2 archivos que no son documentos (.fig o .jav). Suéltalos por separado.");

  assert.equal(documentsSummary([]), null);
  assert.deepEqual(documentsSummary([fig("Design System", 4)]), { message: "Figma importado: «Design System» · 4 páginas", duration: 4000 });
  assert.equal(documentsSummary([fig("Uno", 1)])!.message, "Figma importado: «Uno» · 1 página");
  const warned = documentsSummary([fig("DS", 4, ["a", "b", "c", "d", "e", "f"])])!;
  assert.equal(warned.message, "Figma importado: «DS» · 4 páginas · 6 avisos");
  assert.equal(warned.tip, "Avisos:\na\nb\nc\nd\ne\nf");
  assert.equal(warned.duration, 8000);
  assert.equal(documentsSummary([fig("DS", 2, ["a"], 1)])!.message, "Figma importado: «DS» · 2 páginas · 1 aviso · 1 valor no válido descartado");
  assert.ok(documentsSummary([fig("DS", 2, [], 3)])!.tip!.startsWith("Valores descartados:"));

  const many = documentsSummary([fig("A", 2, ["x"]), { kind: "jav", doc: doc("B", 2), warnings: [] }, fig("C", 1, ["y", "z"])])!;
  assert.equal(many.message, "3 documentos importados · abierto «C» · 3 avisos · 2 valores no válidos descartados");
  assert.ok(many.tip!.startsWith("Avisos:\nA:\nx\nC:\ny\nz\n\nValores descartados:"));

  // Tope de 20 líneas de avisos en total.
  const lots = documentsSummary([fig("L", 1, Array.from({ length: 25 }, (_, i) => `w${i}`))])!.tip!.split("\n");
  assert.equal(lots.length, 1 + 20 + 1);
  assert.equal(lots.at(-1), "y 5 más");

  // Un solo .jav: el aviso de la 024 sin cambios.
  assert.deepEqual(documentsSummary([{ kind: "jav", doc: doc("Proyecto"), warnings: [] }]), { message: "Documento importado: «Proyecto»", duration: 4000 });
});

test("pastedFigmaHtml, pasteToast y pasteErrorMessage", () => {
  const clip = (data: Record<string, string>) => ({ getData: (t: string) => data[t] ?? "" });
  const html = pasteHtml(sampleMessage());
  assert.equal(pastedFigmaHtml(clip({ "text/html": html })), html);
  assert.equal(pastedFigmaHtml(clip({ "text/html": "<b>hola</b>", "text/plain": "(figma)x(/figma)" })), null);
  assert.equal(pastedFigmaHtml(clip({})), null);
  assert.equal(pasteToast([]), null);
  assert.deepEqual(pasteToast(["a", "b"]), { message: "Pegado desde Figma · 2 avisos", tip: "a\nb" });
  assert.equal(pasteToast(["a"])!.message, "Pegado desde Figma · 1 aviso");
  assert.equal(pasteErrorMessage(FIG_PASTE_ERRORS.tooBig), "No se pudo pegar desde Figma: el contenido copiado pesa más de 24 MB");
});

test("planFigPaste: ids nuevos en todo el subárbol, sin repetir con el documento; más de 2000 capas, error", () => {
  const current = blankDocument("Actual");
  const taken = collectIds(current);
  const before = new Set(taken);
  const node: NodeInput = { type: "group", name: "Pegado de Figma", children: [{ type: "rect", id: [...before][0], width: 10, height: 10 }, { type: "frame", width: 20, height: 20, children: [{ type: "rect", width: 1, height: 1 }] }] } as NodeInput;
  const { op, id } = planFigPaste(node, taken);
  assert.equal(op.op, "insert");
  assert.equal(id, node.id);
  const ids: string[] = [];
  const visit = (n: NodeInput) => {
    ids.push(n.id!);
    n.children?.forEach(visit);
  };
  visit(node);
  assert.equal(ids.length, 4);
  assert.equal(new Set(ids).size, 4);
  assert.ok(ids.every((x) => x && !before.has(x)));
  parseNodeInput(node);

  const wide = (k: number): NodeInput => ({ type: "group", children: Array.from({ length: k }, () => ({ type: "rect", width: 1, height: 1 })) }) as NodeInput;
  assert.equal(countInputNodes(wide(1999)), 2000);
  planFigPaste(wide(1999), new Set());
  assert.throws(() => planFigPaste(wide(2000), new Set()), { message: "tiene más de 2000 capas; copia menos a la vez o importa el archivo .fig" });
});

// --- Worker (lógica pura) e imágenes ------------------------------------------------------------------

test("runFigJob archivo: ZIP con imagen → JSON válido con su nombre y estadísticas", async () => {
  const png = pngBytes(4, 4, [255, 0, 0, 255]);
  const bytes = figFile(sampleMessage({ imageHash: sha1Hex(png) }), { images: [png], fileName: "Muestra\nde prueba" });
  const res = await runFigJob({ id: 7, kind: "file", bytes: buf(bytes), fileName: "x.fig" });
  assert.ok(res.ok && res.kind === "file", JSON.stringify(res));
  assert.equal(res.id, 7);
  assert.equal(res.name, "Muestra de prueba");
  const parsed = JSON.parse(res.json) as JavDocument;
  validateDocument(JSON.parse(res.json));
  assert.deepEqual(repairDocument(JSON.parse(res.json)), []);
  assert.equal(res.stats.pages, 2);
  assert.equal(res.stats.images, 1);
  assert.ok(res.json.includes(`data:image/png;base64,${Buffer.from(png).toString("base64")}`));
  assert.equal(parsed.name, "Muestra de prueba");
});

test("runFigJob: errores con su motivo exacto; excepción desconocida → datos ilegibles", async () => {
  const file = (bytes: Uint8Array, id = 1): FigWorkerRequest => ({ id, kind: "file", bytes: buf(bytes), fileName: "a.fig" });
  assert.deepEqual(await runFigJob(file(ascii("fig-jam.xxxxxx"))), { id: 1, ok: false, error: FIG_ERRORS.figjam });
  assert.deepEqual(await runFigJob(file(ascii("fig-deck"))), { id: 1, ok: false, error: FIG_ERRORS.figdeck });
  assert.deepEqual(await runFigJob(file(PNG)), { id: 1, ok: false, error: FIG_ERRORS.notFig });
  const truncated = figCanvas(sampleMessage()).slice(0, 40);
  const bad = await runFigJob(file(truncated));
  assert.equal(bad.ok, false);
  assert.match((bad as { error: string }).error, /^el archivo de Figma está dañado/);
  // Una recompresión que revienta deja un marcador; el archivo entra igual.
  const big = pngBytes(9000, 1, [0, 0, 0, 255]);
  const withBig = figFile(sampleMessage({ imageHash: sha1Hex(big) }), { images: [big] });
  const boom: Recompress = async () => {
    throw new Error("detalle interno");
  };
  const marked = await runFigJob(file(withBig, 2), boom);
  assert.ok(marked.ok && marked.kind === "file");
  assert.equal(marked.stats.placeholders, 1);
  assert.ok(!marked.json.includes("detalle interno"));
  assert.equal(REASON_DOC_TOO_BIG, "el documento convertido es demasiado grande (más de 24 MB)");
});

test("runFigJob pegar: NodeInput sin ids; HTML sin Figma o roto → motivo de pegado", async () => {
  const ok = await runFigJob({ id: 3, kind: "paste", html: pasteHtml(sampleMessage()), at: { x: 10, y: 20 } });
  assert.ok(ok.ok && ok.kind === "paste");
  parseNodeInput(ok.node);
  assert.deepEqual({ x: ok.node.x, y: ok.node.y }, { x: 10, y: 20 });
  assert.equal(ok.node.id, undefined);
  assert.deepEqual(await runFigJob({ id: 4, kind: "paste", html: "<b>x</b>", at: { x: 0, y: 0 } }), { id: 4, ok: false, error: FIG_PASTE_ERRORS.unreadable });
  assert.deepEqual(await runFigJob({ id: 5, kind: "paste", html: "(figma)@@@(/figma)", at: { x: 0, y: 0 } }), { id: 5, ok: false, error: FIG_PASTE_ERRORS.unreadable });
});

test("figDocName: meta.json primero, si no el archivo sin extensión; una línea, ≤ 120", () => {
  assert.equal(figDocName("diseño.fig", "Design System"), "Design System");
  assert.equal(figDocName("diseño.fig"), "diseño");
  assert.equal(figDocName(".fig", "  "), "Figma");
  assert.equal(figDocName("x".repeat(200) + ".fig").length, 120);
});

test("prepareImage/prepareFigImages: tal cual, recomprimida, marcador; solo las usadas y como mucho 500", async () => {
  const small = pngBytes(3, 3, [1, 2, 3, 255]);
  const asIs = await prepareImage(small, async () => assert.fail("no hace falta recomprimir"));
  assert.deepEqual(asIs, { src: `data:image/png;base64,${Buffer.from(small).toString("base64")}`, width: 3, height: 3 });

  // Lado > 8000: se recomprime; lo devuelto se vuelve a detectar y medir.
  const wide = pngBytes(8001, 1, [0, 0, 0, 255]);
  const steps: number[] = [];
  const shrunk = pngBytes(4096, 1, [0, 0, 0, 255]);
  const out = await prepareImage(wide, async (_b, _i, side) => (steps.push(side), shrunk));
  assert.deepEqual(steps, [4096]);
  assert.equal(out?.width, 4096);
  // Si el primer paso no cabe, el segundo; si tampoco, marcador.
  const tooBig = new Uint8Array(FIG_IMAGE_LIMITS.maxBytes + 1);
  tooBig.set(shrunk.subarray(0, 33));
  const tried: number[] = [];
  assert.equal(await prepareImage(wide, async (_b, _i, side) => (tried.push(side), tooBig)), null);
  assert.deepEqual(tried, [4096, 2048]);
  // Sin OffscreenCanvas (Node), marcador.
  assert.equal(await prepareImage(wide), null);
  // No es imagen, o pesa más de 32 MB: marcador sin intentar nada.
  assert.equal(await prepareImage(ascii("<svg></svg>"), async () => assert.fail()), null);
  const huge = new Uint8Array(FIG_IMAGE_LIMITS.maxFileBytes + 1);
  huge.set(small);
  assert.equal(await prepareImage(huge, async () => assert.fail()), null);

  const a = pngBytes(1, 1, [1, 1, 1, 255]);
  const b = pngBytes(1, 1, [2, 2, 2, 255]);
  const imgs = new Map([[sha1Hex(a), a], [sha1Hex(b), b]]);
  const prepared = await prepareFigImages(imgs, new Map([[sha1Hex(a), 3], ["f".repeat(40), 1]]));
  assert.equal(prepared.size, 1);
  assert.ok(prepared.get(sha1Hex(a)));
  assert.equal(prepared.get(sha1Hex(b)), null, "sin usos no se prepara");
  assert.equal(prepared.get("f".repeat(40)), null, "hash sin archivo");
  assert.equal(FIG_IMAGE_LIMITS.maxImages, 500);
});

// --- Cliente del worker --------------------------------------------------------------------------------

class FakeWorker implements WorkerLike {
  static all: FakeWorker[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  terminated = 0;
  transfers: unknown[] = [];
  constructor(private readonly behave: (w: FakeWorker, msg: FigWorkerRequest) => void) {
    FakeWorker.all.push(this);
  }
  postMessage(msg: FigWorkerRequest, transfer?: Transferable[]) {
    this.transfers.push(transfer);
    queueMicrotask(() => this.behave(this, msg));
  }
  terminate() {
    this.terminated++;
  }
}

test("figClient: transfiere, termina siempre, 60 s → «tardó demasiado», fallo del worker → motivo genérico", async (t) => {
  t.after(() => setFigWorkerFactory(null));
  assert.equal(FIG_WORKER_TIMEOUT_MS, 60_000);
  // Usa el worker de verdad (en lógica): runFigJob.
  setFigWorkerFactory(() => new FakeWorker((w, msg) => void runFigJob(msg).then((res) => w.onmessage?.({ data: res }))));
  const bytes = buf(figCanvas(sampleMessage(), { messageCompression: "deflate" }));
  const converted = await convertFigFile(bytes, "antiguo.fig");
  assert.equal(converted.name, "antiguo");
  assert.equal(converted.stats.pages, 2);
  const w1 = FakeWorker.all.at(-1)!;
  assert.equal(w1.terminated, 1);
  assert.deepEqual(w1.transfers[0], [bytes]);

  const pasted = await convertFigPaste(pasteHtml(sampleMessage()), { x: 0, y: 0 });
  parseNodeInput(pasted.node);
  assert.equal(FakeWorker.all.at(-1)!.terminated, 1);

  // Un error del worker sale con su motivo.
  await assert.rejects(convertFigFile(buf(ascii("fig-deck")), "s.fig"), { message: FIG_ERRORS.figdeck });

  // No contesta: a los N ms se mata.
  setFigWorkerFactory(() => new FakeWorker(() => {}));
  await assert.rejects(convertFigFile(new ArrayBuffer(8), "lento.fig", 20), { message: REASON_TIMEOUT });
  assert.equal(FakeWorker.all.at(-1)!.terminated, 1);
  assert.equal(REASON_TIMEOUT, "la conversión tardó demasiado (más de 60 s)");
  await assert.rejects(convertFigPaste("x", { x: 0, y: 0 }, 20), { message: REASON_TIMEOUT });

  // Se cae (sin memoria, no arranca): sin detalles.
  setFigWorkerFactory(() => new FakeWorker((w) => w.onerror?.(new Error("detalle"))));
  await assert.rejects(convertFigFile(new ArrayBuffer(8), "a.fig"), { message: FIG_ERRORS.data });
  await assert.rejects(convertFigPaste("x", { x: 0, y: 0 }), { message: FIG_PASTE_ERRORS.unreadable });
  setFigWorkerFactory(() => {
    throw new Error("sin Worker");
  });
  await assert.rejects(convertFigFile(new ArrayBuffer(8), "a.fig"), { message: FIG_ERRORS.data });

  // Respuestas de otro trabajo se ignoran (id distinto).
  setFigWorkerFactory(() => new FakeWorker((w, msg) => {
    w.onmessage?.({ data: { id: msg.id + 100, ok: false, error: "otro" } });
    w.onmessage?.({ data: { id: msg.id, ok: false, error: "el mío" } });
  }));
  await assert.rejects(convertFigFile(new ArrayBuffer(8), "a.fig"), { message: "el mío" });
});

// --- Pegar (flujo) -------------------------------------------------------------------------------------

test("pasteFigma: error → aviso rojo y nada se envía; sin documento no hace nada", async () => {
  useEditor.setState({ doc: null, error: null });
  await pasteFigma("html", { x: 0, y: 0 }, async () => assert.fail("sin documento no convierte"));
  useEditor.setState({ doc: blankDocument("Actual"), error: null });
  useToasts.setState({ toasts: [] });
  await pasteFigma("html", { x: 0, y: 0 }, async () => Promise.reject(new Error(FIG_PASTE_ERRORS.unreadable)));
  assert.equal(useEditor.getState().error, `No se pudo pegar desde Figma: ${FIG_PASTE_ERRORS.unreadable}`);
  assert.deepEqual(useToasts.getState().toasts, []);
});

test("pasteFigma: si cambian el documento o la página mientras se convierte, no inserta y lo dice", async () => {
  const node = (): NodeInput => ({ type: "rect", name: "Caja", x: 0, y: 0, width: 10, height: 10 }) as NodeInput;
  for (const change of [{ docId: "otro" }, { pageId: "otra" }]) {
    useEditor.setState({ doc: blankDocument("Actual"), docId: "doc-a", pageId: "page-a", error: null, selection: [], tool: "rect" });
    useToasts.setState({ toasts: [] });
    await pasteFigma("html", { x: 0, y: 0 }, async () => {
      useEditor.setState(change);
      return { node: node(), warnings: [], nodes: 1 };
    });
    assert.equal(useEditor.getState().error, pasteErrorMessage(REASON_PASTE_MOVED));
    assert.equal(useEditor.getState().error, "No se pudo pegar desde Figma: cambiaste de documento o de página mientras se convertía; vuelve a pegar");
    assert.deepEqual(useEditor.getState().selection, [], "no se seleccionó nada pegado");
    assert.equal(useEditor.getState().tool, "rect");
    assert.deepEqual(useToasts.getState().toasts, []);
  }
});

test("pasteFigma: el punto se redondea a enteros antes de convertir", async () => {
  useEditor.setState({ doc: blankDocument("Actual"), error: null });
  let seen: { x: number; y: number } | null = null;
  await pasteFigma("html", { x: 1004.65, y: -20.5 }, async (_html, at) => {
    seen = at;
    throw new Error("parar");
  });
  assert.deepEqual(seen, { x: 1005, y: -20 });
});

test("oneLine quita también los C1 (\\u0080-\\u009f), como el worker", () => {
  assert.equal(pasteErrorMessage("a\u0085b\u009bc\u0080d"), "No se pudo pegar desde Figma: a b c d");
});

test("pasteTooBig / worker: el insert pegado de más de 24 MB serializado se rechaza con motivo exacto", async () => {
  assert.equal(REASON_PASTE_TOO_BIG, "lo copiado es demasiado grande para pegarlo (más de 24 MB); copia menos capas o importa el archivo .fig");
  const n = { type: "text", name: "ñññ", text: "ñ".repeat(100) } as NodeInput;
  const chars = JSON.stringify({ op: "insert", parent: null, node: n }).length;
  const bytes = new TextEncoder().encode(JSON.stringify({ op: "insert", parent: null, node: n })).byteLength;
  assert.equal(pasteTooBig(n, bytes), false);
  assert.equal(pasteTooBig(n, chars - 1), true, "en caracteres");
  assert.equal(pasteTooBig(n, bytes - 1), true, "en bytes UTF-8 aunque quepa en caracteres");
  assert.equal(pasteTooBig(n), false);
  // Pasa por el worker: 1300 textos de 20 000 caracteres (bajo el tope de capas, ~26 MB de JSON).
  const b = new FigBuilder();
  const page = b.page("P");
  const text = "a".repeat(20_000);
  for (let i = 0; i < 1300; i++) b.add(page, "TEXT", { name: "T", size: { x: 40, y: 40 }, transform: matrix(0, 0), fillPaints: [solid(0, 0, 0)], textData: { characters: text } });
  const res = await runFigJob({ id: 9, kind: "paste", html: pasteHtml(b.message()), at: { x: 0, y: 0 } });
  assert.deepEqual(res, { id: 9, ok: false, error: REASON_PASTE_TOO_BIG });
});

/** WebSocket falso para `connect()`: guarda lo enviado. */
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

test("pasteFigma: un lote «Pegar de Figma» con UNA op insert, ids nuevos, selección y aviso de imágenes", async (t) => {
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

  const current = blankDocument("Actual");
  useEditor.setState({ doc: current, error: null, tool: "rect" });
  useToasts.setState({ toasts: [] });
  const b = new FigBuilder();
  const page = b.page("P");
  b.add(page, "RECTANGLE", { name: "Foto", size: { x: 40, y: 40 }, transform: matrix(0, 0), fillPaints: [imagePaint("a".repeat(40))] });
  b.add(page, "RECTANGLE", { name: "Caja", size: { x: 40, y: 40 }, transform: matrix(50, 0), fillPaints: [solid(1, 0, 0)] });
  b.add(page, "ELLIPSE", { name: "Punto", size: { x: 10, y: 10 }, transform: matrix(100, 0), fillPaints: [solid(0, 1, 0)] });
  // La conversión de verdad, sin worker.
  await pasteFigma(pasteHtml(b.message()), { x: 300, y: 200 }, async (html, at) => {
    const res = await runFigJob({ id: 1, kind: "paste", html, at });
    if (!res.ok || res.kind !== "paste") throw new Error(res.ok ? "?" : res.error);
    return res;
  });
  const batches = ws.sent.map((s) => JSON.parse(s) as { type: string; ops?: { op: string; node: NodeInput; parent: null }[]; intent?: string }).filter((m) => m.type === "ops");
  assert.equal(batches.length, 1);
  assert.equal(batches[0]!.intent, PASTE_INTENT);
  assert.equal(batches[0]!.ops!.length, 1);
  const op = batches[0]!.ops![0]!;
  assert.equal(op.op, "insert");
  assert.equal(op.parent, null);
  assert.equal(op.node.type, "group");
  assert.equal(op.node.children!.length, 3);
  assert.deepEqual({ x: op.node.x, y: op.node.y }, { x: 300, y: 200 });
  const taken = collectIds(current);
  const visit = (n: NodeInput) => {
    assert.ok(n.id && !taken.has(n.id));
    n.children?.forEach(visit);
  };
  visit(op.node);
  assert.deepEqual(useEditor.getState().selection, [op.node.id]);
  assert.equal(useEditor.getState().tool, "select");
  const toast = useToasts.getState().toasts.find((x) => x.group === "figma-paste")!;
  assert.equal(toast.message, "Pegado desde Figma · 1 aviso");
  assert.match(toast.tip!, /^Las imágenes no vienen en el portapapeles de Figma: se puso 1 marcador gris/);
});
