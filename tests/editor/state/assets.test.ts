import { AssetError } from "../../../src/core/assets/assets.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AssetProvidersStatus } from "../../../src/core/assets/assets.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { assetWireMessage, connect, parseAssetRun, setAssetRunnerForTests } from "../../../src/editor/services/net.ts";
import {
  CANCELED_ANNOUNCE,
  busySlots,
  cancelAssetJob,
  closeAssetDialog,
  effectiveProvider,
  failureText,
  firstAvailableProvider,
  getAssets,
  insertStockPhoto,
  openGenerateImage,
  openProviderSettings,
  openStockPhotos,
  openVectorize,
  parseAssetJobs,
  parseAssetStatus,
  parseStockPhoto,
  reasonTail,
  resetAssetsForTests,
  searchStock,
  selectedImageId,
  setIconField,
  setImageField,
  setStockOrientation,
  setStockQuery,
  setVectorizeField,
  shouldSelectResult,
  startRemoveBackground,
  submitGenerateImage,
  submitIcon,
  submitVectorize,
  targetParentId,
} from "../../../src/editor/state/assets.ts";
import { clearProviderSetting, getAssetSettings, saveProviderSetting, setSettingsDraft } from "../../../src/editor/state/assetSettings.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { useToasts } from "../../../src/editor/state/toasts.ts";

const PS = (available: boolean, extra: Record<string, string> = {}) => ({ available, label: "x", ...extra });
const STATUS: AssetProvidersStatus = {
  enabled: true,
  local: { available: true, label: "Local", origin: "http://127.0.0.1:1234" },
  openai: PS(false),
  unsplash: PS(true),
  backgroundModel: PS(false),
};

const DOC = {
  format: "jav",
  version: 2,
  pages: [
    {
      id: "p1",
      name: "Página 1",
      children: [
        { id: "f1", type: "frame", name: "Frame", x: 0, y: 0, width: 390, height: 800, children: [{ id: "img", type: "image", name: "Foto", x: 0, y: 0, width: 10, height: 10, src: "attachment:abc" }] },
        { id: "r1", type: "rect", name: "Rect", x: 0, y: 0, width: 10, height: 10 },
      ],
    },
  ],
} as unknown as JavDocument;

const JOB = { id: "a0123456789ab", kind: "image", docId: "d", pageId: "p1", parentId: null, targetId: null, box: { x: 0, y: 0, width: 480, height: 480 }, step: "running", progress: 0.4, by: "Tú", startedAt: 1 };

test("parseAssetJobs: solo trabajos con id, tipo y caja válidos; progreso acotado; firma de una línea", () => {
  const jobs = parseAssetJobs([
    JOB,
    { ...JOB, id: "nope" },
    { ...JOB, id: "a0123456789ac", kind: "html" },
    { ...JOB, id: "a0123456789ad", box: null, targetId: null },
    { ...JOB, id: "a0123456789ae", progress: 7, by: "Nova‮ · Diseñador\n" },
    "basura",
  ]);
  assert.deepEqual(jobs.map((j) => j.id), ["a0123456789ab", "a0123456789ae"]);
  assert.equal(jobs[1]!.progress, 1);
  assert.equal(jobs[1]!.by, "Nova  · Diseñador");
  assert.deepEqual(parseAssetJobs("x"), []);
});

test("parseStockPhoto: el enlace de perfil lo construye Jav y la miniatura solo puede ser data: raster", () => {
  const p = parseStockPhoto({ photoId: "abc_1", description: "Un\u0007 café\n", photographer: "Ana", username: "ana_g", profileUrl: "https://evil.example/", width: 100, height: 50, color: "#112233", thumb: "data:image/png;base64,AAAA" });
  assert.equal(p?.profileUrl, "https://unsplash.com/@ana_g?utm_source=jav_design&utm_medium=referral");
  assert.equal(p?.description, "Un café");
  assert.equal(p?.thumb, "data:image/png;base64,AAAA");
  const hostile = parseStockPhoto({ photoId: "abc", photographer: "", username: "../x", thumb: "https://images.unsplash.com/x", color: "url(x)" });
  assert.equal(hostile?.profileUrl, "https://unsplash.com/?utm_source=jav_design&utm_medium=referral");
  assert.equal(hostile?.thumb, null);
  assert.equal(hostile?.color, null);
  assert.equal(hostile?.photographer, "Fotógrafo de Unsplash");
  assert.equal(parseStockPhoto({ photoId: "a b" }), null);
  assert.equal(parseStockPhoto({ ...{ photoId: "x" }, thumb: "data:image/svg+xml;base64,AAAA" })?.thumb, null);
});

test("parseAssetStatus, proveedor efectivo y huecos de concurrencia", () => {
  const s = parseAssetStatus({ enabled: true, local: { available: false, reason: "r" }, openai: { available: true, key: "sk-secreto" } })!;
  assert.equal(s.local.reason, "r");
  assert.equal("key" in s.openai, false);
  assert.equal(s.unsplash.available, false);
  assert.equal(parseAssetStatus(null), null);
  assert.equal(firstAvailableProvider(s), "openai");
  assert.equal(effectiveProvider(s, "local"), "openai");
  assert.equal(effectiveProvider(STATUS, "openai"), "local");
  assert.equal(firstAvailableProvider({ ...STATUS, enabled: false }), null);
  const busy = busySlots(parseAssetJobs([{ ...JOB, kind: "vectorize" }]), [{ kind: "stock" }]);
  assert.deepEqual([...busy].sort(), ["process", "stock"]);
});

test("copy de fallos y selección del resultado", () => {
  assert.equal(failureText("image", "El proveedor tardó demasiado.", "timeout"), "No se pudo generar la imagen: el proveedor tardó demasiado");
  assert.equal(failureText("icon", null, "agentQuit"), "El agente terminó sin entregar el icono");
  assert.equal(failureText("vectorize", null, "editor"), "No se pudo vectorizar la imagen: abre el editor para procesar imágenes");
  assert.equal(reasonTail("JAV_ASSETS=0."), "JAV_ASSETS=0");
  assert.equal(shouldSelectResult(["a"], ["a"]), true);
  assert.equal(shouldSelectResult(["a"], ["b"]), false);
  assert.equal(targetParentId(DOC, ["f1"]), "f1");
  assert.equal(targetParentId(DOC, ["r1"]), undefined);
  assert.equal(targetParentId(DOC, ["f1", "r1"]), undefined);
  assert.equal(selectedImageId(DOC, ["img"]), "img");
});

test("assetWireMessage: campo a campo, sin opcionales vacíos", () => {
  const raw = { type: "assets:generate", ref: "r", prompt: "p", provider: "local", size: "square", agent: "Nova", docId: "x" } as const;
  assert.deepEqual(assetWireMessage(raw as never), { type: "assets:generate", ref: "r", prompt: "p", provider: "local", size: "square" });
  assert.deepEqual(assetWireMessage({ type: "assets:cancel", jobId: "a0123456789ab" }), { type: "assets:cancel", jobId: "a0123456789ab" });
  assert.deepEqual(assetWireMessage({ type: "assets:stockSearch", ref: "r", query: "q", page: 2 }), { type: "assets:stockSearch", ref: "r", query: "q", page: 2 });
});

test("parseAssetRun: base64 estricto y parámetros del vectorizado acotados", () => {
  assert.equal(parseAssetRun({ kind: "removeBackground", image: "no es base64!" }), "la imagen no es válida");
  assert.equal(parseAssetRun({ kind: "html", image: "AAAA" }), "tipo de proceso desconocido");
  const ok = parseAssetRun({ kind: "removeBackground", image: "AAEC" });
  assert.ok(typeof ok !== "string" && ok.kind === "removeBackground");
  assert.deepEqual(typeof ok !== "string" ? [...ok.image] : null, [0, 1, 2]);
  const v = parseAssetRun({ kind: "vectorize", image: "AAAA", colors: 99, detail: "ultra", smooth: "sí", name: "Logo\u0000 grande" });
  assert.ok(typeof v !== "string" && v.kind === "vectorize");
  if (typeof v !== "string" && v.kind === "vectorize") {
    assert.equal(v.colors, 6);
    assert.equal(v.detail, "medium");
    assert.equal(v.smooth, true);
    assert.equal(v.name, "Logo  grande");
  }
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
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  reply(msg: unknown) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));

function setup(t: { after(fn: () => void): void }) {
  const g = globalThis as unknown as { WebSocket: unknown; location: unknown };
  const saved = { ws: g.WebSocket, location: g.location };
  g.WebSocket = FakeSocket;
  g.location = { protocol: "http:", host: "127.0.0.1:4573", port: "4573" };
  const dispose = connect();
  const ws = FakeSocket.last!;
  ws.open();
  resetAssetsForTests();
  useToasts.setState({ toasts: [] });
  useEditor.setState({ doc: DOC, docId: "d", pageId: "p1", selection: [], connected: true });
  t.after(() => {
    dispose();
    g.WebSocket = saved.ws;
    g.location = saved.location;
    resetAssetsForTests();
    setAssetRunnerForTests(null);
    useEditor.setState({ doc: null, selection: [] });
  });
  const out = () => ws.sent.map((s) => JSON.parse(s) as Record<string, unknown>).filter((m) => typeof m.type === "string" && (m.type as string).startsWith("assets:"));
  return { ws, out };
}

test("generar: estado al abrir (caché 30 s), envío exacto, cierre en el acto y selección solo si no cambió", async (t) => {
  const { ws, out } = setup(t);
  openGenerateImage();
  const statusMsg = out()[0]!;
  assert.equal(statusMsg.type, "assets:status");
  ws.reply({ type: "assets:status", ref: statusMsg.ref, status: STATUS });
  assert.equal(getAssets().status?.local.origin, "http://127.0.0.1:1234");
  closeAssetDialog();
  openGenerateImage();
  assert.equal(out().filter((m) => m.type === "assets:status").length, 1, "la caché evita pedirlo otra vez");

  // Vacío: no se envía nada.
  assert.equal(submitGenerateImage(), false);
  useEditor.setState({ selection: ["f1"] });
  setImageField({ prompt: "  un gato  ", size: "landscape" });
  assert.equal(submitGenerateImage(), true);
  const gen = out().find((m) => m.type === "assets:generate")!;
  assert.deepEqual({ ...gen, ref: undefined }, { type: "assets:generate", ref: undefined, prompt: "un gato", provider: "local", size: "landscape", parentId: "f1" });
  assert.equal(getAssets().dialog, null);
  // Otra a la vez: no (el hueco de imagen está ocupado por la pendiente).
  setImageField({ prompt: "otra" });
  assert.equal(submitGenerateImage(), false);

  ws.reply({ type: "assets:started", ref: gen.ref, jobId: "a0123456789ab" });
  assert.equal(getAssets().reveal?.jobId, "a0123456789ab");
  ws.reply({ type: "assets:jobs", jobs: [JOB] });
  assert.equal(getAssets().jobs.length, 1);
  ws.reply({ type: "assets:jobs", jobs: [] });
  ws.reply({ type: "assets:done", ref: gen.ref, jobId: "a0123456789ab", ok: true, id: "img" });
  assert.deepEqual(useEditor.getState().selection, ["img"]);
  assert.equal(getAssets().announce?.text, "Imagen generada");
  assert.equal(getAssets().pending.length, 0);
  assert.equal(getAssets().image.prompt, "otra", "se conserva el siguiente borrador");

  // La persona seleccionó otra cosa mientras: el resultado no le quita la selección.
  setImageField({ prompt: "segunda" });
  submitGenerateImage();
  const second = out().filter((m) => m.type === "assets:generate")[1]!;
  useEditor.setState({ selection: ["r1"] });
  ws.reply({ type: "assets:done", ref: second.ref, ok: true, id: "img" });
  assert.deepEqual(useEditor.getState().selection, ["r1"]);
});

test("generar: error con «Reintentar» que reabre con lo escrito; cancelado sin aviso; sustituir la seleccionada", (t) => {
  const { ws, out } = setup(t);
  openGenerateImage();
  ws.reply({ type: "assets:status", ref: out()[0]!.ref, status: STATUS });
  useEditor.setState({ selection: ["img"] });
  setImageField({ prompt: "playa", replace: true });
  submitGenerateImage();
  const gen = out().find((m) => m.type === "assets:generate")!;
  assert.equal(gen.replaceId, "img");
  assert.equal("parentId" in gen, false);
  ws.reply({ type: "assets:done", ref: gen.ref, ok: false, code: "timeout", error: "El proveedor tardó demasiado." });
  const toast = useToasts.getState().toasts.at(-1)!;
  assert.equal(toast.message, "No se pudo generar la imagen: el proveedor tardó demasiado");
  assert.equal(toast.actions[0]?.label, "Reintentar");
  toast.actions[0]!.run();
  assert.equal(getAssets().dialog?.kind, "image");
  assert.equal(getAssets().image.prompt, "playa");

  submitGenerateImage();
  const again = out().filter((m) => m.type === "assets:generate")[1]!;
  const before = useToasts.getState().toasts.length;
  ws.reply({ type: "assets:done", ref: again.ref, ok: false, code: "canceled", error: "Generación cancelada." });
  assert.equal(useToasts.getState().toasts.length, before);
  assert.equal(getAssets().announce?.text, CANCELED_ANNOUNCE);
  // Respuesta de un `ref` ajeno: se ignora.
  ws.reply({ type: "assets:done", ref: "otro", ok: true, id: "img" });
  assert.equal(cancelAssetJob("a0123456789ab"), true);
  assert.equal(cancelAssetJob("../x"), false);
  assert.deepEqual(out().at(-1), { type: "assets:cancel", jobId: "a0123456789ab" });
});

test("Unsplash: inicial, buscando, resultados, más, vacío, límite, sin clave, error e insertar", (t) => {
  const { ws, out } = setup(t);
  openStockPhotos();
  assert.equal(getAssets().stock.phase, "idle");
  assert.equal(searchStock(), false, "sin búsqueda no se envía");
  setStockQuery("  café   con leche ");
  assert.equal(searchStock(), true);
  const q = out().find((m) => m.type === "assets:stockSearch")!;
  assert.deepEqual({ ...q, ref: undefined }, { type: "assets:stockSearch", ref: undefined, query: "café con leche", page: 1 });
  assert.equal(getAssets().stock.phase, "loading");
  const photo = (id: string) => ({ photoId: id, description: "", photographer: "Ana", username: "ana", width: 10, height: 10, color: null, thumb: "data:image/jpeg;base64,AAAA" });
  ws.reply({ type: "assets:stockResults", ref: q.ref, ok: true, results: [photo("a"), photo("b")], total: 30, page: 1, pages: 3 });
  assert.equal(getAssets().stock.results.length, 2);
  assert.equal(searchStock(true), true);
  const more = out().filter((m) => m.type === "assets:stockSearch")[1]!;
  assert.equal(more.page, 2);
  assert.equal(getAssets().stock.loadingMore, true);
  // Respuesta de una búsqueda vieja: se ignora.
  ws.reply({ type: "assets:stockResults", ref: q.ref, ok: true, results: [], total: 0, page: 1, pages: 0 });
  ws.reply({ type: "assets:stockResults", ref: more.ref, ok: true, results: [photo("b"), photo("c")], total: 30, page: 2, pages: 3 });
  assert.deepEqual(getAssets().stock.results.map((p) => p.photoId), ["a", "b", "c"]);

  setStockOrientation("squarish");
  const oriented = out().filter((m) => m.type === "assets:stockSearch").at(-1)!;
  assert.equal(oriented.orientation, "squarish");
  ws.reply({ type: "assets:stockResults", ref: oriented.ref, ok: true, results: [], total: 0, page: 1, pages: 0 });
  assert.equal(getAssets().stock.phase, "done");
  assert.equal(getAssets().stock.results.length, 0);

  searchStock();
  ws.reply({ type: "assets:stockResults", ref: out().at(-1)!.ref, ok: false, code: "rate", error: "x" });
  assert.equal(getAssets().stock.phase, "rate");
  searchStock();
  ws.reply({ type: "assets:stockResults", ref: out().at(-1)!.ref, ok: false, code: "notConfigured" });
  assert.equal(getAssets().stock.phase, "nokey");
  searchStock();
  ws.reply({ type: "assets:stockResults", ref: out().at(-1)!.ref, ok: false, code: "network", error: "No se pudo conectar con el proveedor." });
  assert.equal(getAssets().stock.error, "No se pudo buscar en Unsplash: no se pudo conectar con el proveedor");

  useEditor.setState({ selection: ["f1"] });
  assert.equal(insertStockPhoto("../evil"), false);
  assert.equal(insertStockPhoto("abc"), true);
  assert.deepEqual({ ...out().at(-1)!, ref: undefined }, { type: "assets:stockInsert", ref: undefined, photoId: "abc", parentId: "f1" });
  assert.equal(getAssets().dialog, null);
});

test("icono, quitar fondo y vectorizar: mensajes exactos y un proceso a la vez", (t) => {
  const { ws, out } = setup(t);
  useEditor.setState({ threads: { t1: { id: "t1" } as never } });
  // Sin descripción no sale nada.
  assert.equal(submitIcon({ threadId: "t1" }), false);
  setIconField({ prompt: "Cohete", style: "filled" });
  assert.equal(submitIcon({ threadId: "t1" }), true);
  const icon = out().find((m) => m.type === "assets:icon")!;
  assert.deepEqual({ ...icon, ref: undefined }, { type: "assets:icon", ref: undefined, prompt: "Cohete", style: "filled", threadId: "t1" });
  ws.reply({ type: "assets:started", ref: icon.ref, jobId: "a0000000000aa", threadId: "t1" });
  assert.equal(useEditor.getState().activeThread, "t1");
  ws.reply({ type: "assets:done", ref: icon.ref, ok: false, code: "agentQuit", error: "El agente terminó sin entregar el icono." });
  assert.equal(useToasts.getState().toasts.at(-1)?.message, "El agente terminó sin entregar el icono");

  assert.equal(startRemoveBackground("img"), true);
  const bg = out().at(-1)!;
  assert.deepEqual({ ...bg, ref: undefined }, { type: "assets:process", ref: undefined, kind: "removeBackground", targetId: "img" });
  openVectorize("img", { x: 10, y: 20 });
  setVectorizeField({ colors: 40 });
  assert.equal(getAssets().vectorize.colors, 16);
  assert.equal(submitVectorize(), false, "el hueco de proceso está ocupado");
  ws.reply({ type: "assets:done", ref: bg.ref, ok: true, id: "img" });
  assert.equal(getAssets().announce?.text, "Fondo quitado");
  assert.equal(submitVectorize(), true);
  assert.deepEqual({ ...out().at(-1)!, ref: undefined }, { type: "assets:process", ref: undefined, kind: "vectorize", targetId: "img", colors: 16, detail: "medium", smooth: true });
  ws.reply({ type: "assets:done", ref: out().at(-1)!.ref, ok: true, id: "img", warnings: ["Se simplificó el vector para no pasar de 40 000 puntos"] });
  assert.equal(useToasts.getState().toasts.at(-1)?.message, "Se simplificó el vector para no pasar de 40 000 puntos");
});

test("puente assets:run: llama al runner, responde `result` y rechaza una segunda a la vez", async (t) => {
  const { ws } = setup(t);
  let release: () => void = () => {};
  const calls: string[] = [];
  setAssetRunnerForTests((req) => {
    calls.push(req.kind);
    return new Promise((resolve) => {
      release = () => resolve({ kind: "removeBackground", image: new Uint8Array([1, 2, 3]), width: 4, height: 5 });
    });
  });
  const results = () => ws.sent.map((s) => JSON.parse(s) as Record<string, unknown>).filter((m) => m.type === "result");
  ws.reply({ type: "assets:run", reqId: 7, kind: "removeBackground", image: "AAAA" });
  await tick();
  ws.reply({ type: "assets:run", reqId: 8, kind: "vectorize", image: "AAAA" });
  assert.deepEqual(results(), [{ type: "result", reqId: 8, ok: false, error: "busy" }]);
  release();
  await tick();
  await tick();
  assert.deepEqual(results()[1], { type: "result", reqId: 7, ok: true, data: { image: "AQID", width: 4, height: 5 } });
  assert.deepEqual(calls, ["removeBackground"]);
  // Libre otra vez; una entrada mala se rechaza sin llamar al runner.
  ws.reply({ type: "assets:run", reqId: 9, kind: "removeBackground", image: "%%%%" });
  assert.deepEqual(results()[2], { type: "result", reqId: 9, ok: false, error: "la imagen no es válida" });
  assert.deepEqual(calls, ["removeBackground"]);
});

test("conexión perdida: se olvida lo pendiente y la búsqueda en curso enseña el motivo", (t) => {
  const { ws, out } = setup(t);
  openStockPhotos();
  setStockQuery("mar");
  searchStock();
  setImageField({ prompt: "x" });
  ws.reply({ type: "assets:status", ref: out()[0]!.ref, status: STATUS });
  submitGenerateImage();
  assert.equal(getAssets().pending.length, 1);
  ws.onclose?.();
  assert.equal(getAssets().pending.length, 0);
  assert.equal(getAssets().status, null);
  assert.equal(getAssets().stock.error, "No se pudo buscar en Unsplash: se perdió la conexión con el servidor");
});

for (const context of [{ docId: "otro" }, { pageId: "otra" }]) {
  test(`respuesta tardía respeta contexto ${JSON.stringify(context)}`, (t) => {
    const { ws, out } = setup(t);
    openGenerateImage();
    ws.reply({ type: "assets:status", ref: out()[0]!.ref, status: STATUS });
    setImageField({ prompt: "gato" });
    useEditor.setState({ selection: ["f1"] });
    assert.equal(submitGenerateImage(), true);
    const gen = out().find((m) => m.type === "assets:generate")!;
    useEditor.setState(context);
    ws.reply({ type: "assets:done", ref: gen.ref, ok: true, id: "img" });
    assert.deepEqual(useEditor.getState().selection, ["f1"]);
  });
}

test("puente envía código de modelo ausente sin filtrar mensajes internos", async (t) => {
  const { ws } = setup(t);
  setAssetRunnerForTests(async () => { throw new AssetError("model"); });
  ws.reply({ type: "assets:run", reqId: 101, kind: "removeBackground", image: "AAAA" });
  await tick();
  const result = ws.sent.map((s) => JSON.parse(s)).find((m) => m.reqId === 101);
  assert.equal(result.error, "model");
});

test("ajustes de proveedores: pedir estado, guardar un campo, borrar explícito y nunca guardar en el navegador", (t) => {
  const { ws, out } = setup(t);
  const SECRET = "sk-prueba-editor-0123456789abcdef";
  const stored: string[] = [];
  const g = globalThis as unknown as { localStorage?: unknown };
  const savedLs = g.localStorage;
  g.localStorage = { setItem: (k: string, v: string) => stored.push(`${k}=${v}`), getItem: () => null, removeItem: () => {} };
  t.after(() => void (g.localStorage = savedLs));

  openProviderSettings();
  assert.deepEqual(getAssets().dialog, { kind: "settings" });
  const ask = out().find((m) => m.type === "assets:settings")!;
  assert.deepEqual(Object.keys(ask).sort(), ["ref", "type"]);
  assert.equal(getAssetSettings().loading, true);
  const view = { openai: { configured: false, source: null }, unsplash: { configured: false, source: null }, local: { url: null, source: null } };
  ws.reply({ type: "assets:settings", ref: ask.ref, ok: true, settings: view });
  assert.deepEqual(getAssetSettings().view, view);
  assert.equal(getAssetSettings().loading, false);

  // Vacío no envía nada (no borra).
  setSettingsDraft("openaiKey", "   ");
  assert.equal(saveProviderSetting("openaiKey"), false);
  assert.equal(out().filter((m) => m.type === "assets:saveSettings").length, 0);

  setSettingsDraft("openaiKey", ` ${SECRET} `);
  assert.equal(saveProviderSetting("openaiKey"), true);
  const save = out().find((m) => m.type === "assets:saveSettings")!;
  assert.deepEqual({ ...save, ref: undefined }, { type: "assets:saveSettings", ref: undefined, openaiKey: SECRET });
  assert.equal(getAssetSettings().saving, "openaiKey");
  setSettingsDraft("openaiKey", "sk-segunda-clave-0123456789abcdef");
  assert.equal(getAssetSettings().drafts.openaiKey, ` ${SECRET} `, "el campo en guardado no acepta un borrador que la confirmación borraría");
  const statusBefore = out().filter((m) => m.type === "assets:status").length;
  ws.reply({ type: "assets:settings", ref: save.ref, ok: true, saved: true, settings: { ...view, openai: { configured: true, source: "settings" } } });
  assert.equal(getAssetSettings().saving, null);
  assert.equal(getAssetSettings().drafts.openaiKey, "", "el campo se vacía al guardar: la clave no se queda en el editor");
  assert.equal(getAssetSettings().view?.openai.configured, true);
  assert.equal(getAssetSettings().notice, "Clave de OpenAI guardada");
  assert.ok(out().filter((m) => m.type === "assets:status").length > statusBefore, "refresca el estado de proveedores al momento");

  // Error del servidor: se enseña tal cual (texto fijo de Jav) y el borrador sigue para corregirlo.
  setSettingsDraft("unsplashKey", "mala");
  saveProviderSetting("unsplashKey");
  ws.reply({ type: "assets:settings", ref: out().at(-1)!.ref, ok: false, error: "La Access Key de Unsplash no tiene un formato válido." });
  assert.equal(getAssetSettings().error, "La Access Key de Unsplash no tiene un formato válido.");
  assert.equal(getAssetSettings().errorField, "unsplashKey");
  assert.equal(getAssetSettings().drafts.unsplashKey, "mala");

  assert.equal(clearProviderSetting("openaiKey"), true);
  assert.deepEqual({ ...out().filter((m) => m.type === "assets:saveSettings").at(-1)!, ref: undefined }, { type: "assets:saveSettings", ref: undefined, openaiKey: null });
  ws.reply({ type: "assets:settings", ref: out().at(-1)!.ref, ok: true, saved: true, settings: view });
  assert.equal(getAssetSettings().notice, "Clave de OpenAI borrada");

  // Cerrar olvida los borradores.
  setSettingsDraft("openaiKey", SECRET);
  assert.equal(saveProviderSetting("openaiKey"), true);
  const closingSave = out().at(-1)!;
  const beforeClose = out().filter((m) => m.type === "assets:status").length;
  closeAssetDialog();
  assert.equal(getAssetSettings().drafts.openaiKey, "");
  assert.equal(getAssetSettings().notice, null, "el aviso no sobrevive al cierre");
  assert.deepEqual(stored, []);
  assert.ok(!JSON.stringify(getAssets()).includes(SECRET) && !JSON.stringify(getAssetSettings()).includes(SECRET));
  ws.reply({ type: "assets:settings", ref: closingSave.ref, ok: true, saved: true, settings: view });
  assert.ok(out().filter((m) => m.type === "assets:status").length > beforeClose, "cerrar no pierde la actualización del proveedor guardado");

  // Sin conexión: no se envía.
  useEditor.setState({ connected: false });
  setSettingsDraft("localUrl", "http://127.0.0.1:1234");
  assert.equal(saveProviderSetting("localUrl"), false);
});
