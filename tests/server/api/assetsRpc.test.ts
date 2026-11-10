import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import {
  ASSET_CHAT_MESSAGE,
  ASSET_GROUP_MESSAGE,
  ASSET_MESSAGES,
  AssetError,
  UNSPLASH_HOME,
  type AssetJobView,
  type AssetProviderId,
  type AssetProvidersStatus,
  type StockPhoto,
} from "../../../src/core/assets/assets.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import {
  ASSET_ICON_CHAT_MESSAGE,
  ASSET_LIBRARY_MESSAGE,
  ASSET_PARENT_GONE_WARNING,
  ASSET_RESULT_KEYS,
  ASSET_TRIMMED_WARNING,
  ASSET_ZONE_MESSAGE,
  createAssetsRpc,
  type AssetsRpcDeps,
} from "../../../src/server/api/assetsRpc.ts";
import { createRpc, type EditorBridge, type Rpc } from "../../../src/server/api/rpc.ts";
import { READ_ONLY_MESSAGE } from "../../../src/server/api/guards.ts";
import { createAssetJobs, type AssetJobs } from "../../../src/server/assets/jobs.ts";
import type { AssetProviders, GenerateInput, ImageProvider, StockProvider } from "../../../src/server/assets/providers.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

// ── Dobles ────────────────────────────────────────────────────────────────────────────────────

/** PNG con solo la cabecera (sniffImage y los adjuntos leen IHDR): medidas sin megas de píxeles. */
export function fakePng(w: number, h: number, salt = 0): Uint8Array {
  const b = new Uint8Array(33 + 4);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const dv = new DataView(b.buffer);
  dv.setUint32(8, 13);
  b.set([0x49, 0x48, 0x44, 0x52], 12);
  dv.setUint32(16, w);
  dv.setUint32(20, h);
  b.set([8, 6, 0, 0, 0], 24);
  dv.setUint32(33, salt);
  return b;
}

const CANARY = "CANARIO-034";
const PROMPT = `Un escritorio de madera ${CANARY}`;

interface Deferred<T> {
  promise: Promise<T>;
  resolve(v: T): void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function fakeImage(id: AssetProviderId, calls: GenerateInput[], gate?: Promise<void>): ImageProvider {
  return {
    id,
    async generate(i) {
      calls.push(i);
      i.onProgress(0.4);
      if (gate) await gate;
      i.signal.throwIfAborted();
      return { bytes: fakePng(1024, 1024, calls.length), width: 1024, height: 1024 };
    },
  };
}

const PHOTO: StockPhoto = {
  photoId: "abc_123",
  description: "Una montaña",
  photographer: "Ana Pérez",
  username: "anaperez",
  profileUrl: "https://unsplash.com/@anaperez?utm_source=jav_design&utm_medium=referral",
  width: 3000,
  height: 2000,
  color: "#aabbcc",
};

function fakeStock(): StockProvider & { searches: number } {
  const s = {
    searches: 0,
    async search() {
      s.searches++;
      return { results: [{ ...PHOTO, thumb: fakePng(400, 266) }, { ...PHOTO, photoId: "zz", thumb: new TextEncoder().encode("<svg/>") }], total: 2, pages: 1 };
    },
    async fetchPhoto(photoId: string) {
      return { photo: { ...PHOTO, photoId }, bytes: fakePng(1080, 720), width: 1080, height: 720 };
    },
  };
  return s;
}

function fakeProviders(o: { local?: ImageProvider | null; openai?: ImageProvider | null; stock?: StockProvider | null } = {}) {
  const counter = { image: 0, status: 0 };
  const providers: AssetProviders = {
    async status(): Promise<AssetProvidersStatus> {
      counter.status++;
      const on = { available: true, label: "ok" };
      return { enabled: true, local: on, openai: on, unsplash: on, backgroundModel: on };
    },
    image(id) {
      counter.image++;
      return (id === "local" ? o.local : o.openai) ?? null;
    },
    stock: o.stock ?? null,
  };
  return { providers, counter };
}

interface RunnerState {
  chat: Set<string>;
  readOnly: Set<string>;
  groupDoc: Map<string, string>;
  zone: Map<string, string>;
  assets: Set<string>;
  thread: Map<string, string>;
}

function runnerOf(s: Partial<RunnerState> = {}) {
  const st: RunnerState = { chat: new Set(), readOnly: new Set(), groupDoc: new Map(), zone: new Map(), assets: new Set(), thread: new Map(), ...s };
  return {
    isChatAgent: (a: string) => st.chat.has(a),
    readOnlyOf: (a: string) => st.readOnly.has(a),
    groupDocOf: (a: string) => st.groupDoc.get(a) ?? null,
    zoneOf: (a: string) => (st.zone.has(a) ? { zoneId: st.zone.get(a)!, name: `${a.split(" · ")[0]} · Zona` } : null),
    assetsAllowedOf: (a: string) => st.assets.has(a),
    threadIdOf: (a: string) => st.thread.get(a) ?? null,
  };
}

// ── Montaje ───────────────────────────────────────────────────────────────────────────────────

let dir = "";
let store: DocStore;
let attachments: AttachmentStore;
let rpc: Rpc;
let jobs: AssetJobs;
let broadcasts: AssetJobView[][];
let bridgeCalls: { type: string; payload: Record<string, unknown> }[];
let bridgeReply: (payload: Record<string, unknown>) => Promise<unknown>;
let connected: boolean;

const bridge: EditorBridge = {
  connected: () => connected,
  request: async (type, payload) => {
    bridgeCalls.push({ type, payload });
    return bridgeReply(payload);
  },
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-assetsrpc-"));
  store = new DocStore(dir);
  await store.init();
  const id = await store.create("Prueba", "blank");
  await store.activate(id);
  attachments = new AttachmentStore(dir);
  await attachments.init();
  rpc = createRpc(store, bridge, attachments);
  broadcasts = [];
  jobs = createAssetJobs({ onChange: (v) => broadcasts.push(v) });
  bridgeCalls = [];
  connected = true;
  bridgeReply = async () => ({ image: Buffer.from(fakePng(200, 100, 9)).toString("base64"), width: 200, height: 100 });
});

afterEach(async () => {
  jobs.cancelAll();
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

function make(extra: Partial<AssetsRpcDeps> = {}, runner = runnerOf()) {
  const calls: GenerateInput[] = [];
  const { providers, counter } = fakeProviders({ local: fakeImage("local", calls), openai: fakeImage("openai", calls), stock: fakeStock() });
  const commissions: unknown[] = [];
  const assets = createAssetsRpc({
    providers,
    jobs,
    enabled: true,
    batch: (p) => rpc.batch!(p),
    findSpace: (p) => rpc.findSpace!(p),
    getDocument: async (docId) => {
      const id = docId ?? store.active;
      return { id, doc: await store.get(id) };
    },
    attachments: {
      save: (b) => attachments.save(b),
      read: async () => null,
    },
    bridge,
    runner,
    commissionIcon: async (i) => {
      commissions.push(i);
      return { threadId: "t-icon" };
    },
    ...extra,
  });
  return { assets, calls, counter, commissions };
}

const roots = async () => (await store.get()).pages[0]!.children;
const rejects = (p: Promise<unknown>, message: string) => assert.rejects(p, (e: unknown) => e instanceof Error && e.message === message);
const code = (p: Promise<unknown>, c: string) => assert.rejects(p, (e: unknown) => e instanceof AssetError && e.code === c);

async function addImage(id: string, src: string, extra: Record<string, unknown> = {}) {
  await rpc.batch!({ ops: [{ op: "insert", node: { type: "image", id, name: "Foto", src, x: 10, y: 20, width: 200, height: 100, rotation: 15, opacity: 0.5, ...extra } }] });
}
const dataPng = (w: number, h: number) => `data:image/png;base64,${Buffer.from(fakePng(w, h, 77)).toString("base64")}`;

// ── S1/S2: guardas ────────────────────────────────────────────────────────────────────────────

test("S2: la guarda va antes de validar: Crítico/juez con prompt inválido reciben el mensaje de solo lectura", async () => {
  const { assets, counter } = make({}, runnerOf({ readOnly: new Set(["Juez · Crítico"]), chat: new Set(["Juez · Crítico"]) }));
  await rejects(assets.generateImage({ agent: "Juez · Crítico", prompt: 42 }), READ_ONLY_MESSAGE);
  await rejects(assets.stockSearch({ agent: "Juez · Crítico", query: null, thumbs: false }), READ_ONLY_MESSAGE);
  await rejects(assets.removeBackground({ agent: "Juez · Crítico", id: "../x" }), READ_ONLY_MESSAGE);
  await rejects(assets.vectorize({ agent: "Juez · Crítico", id: "x", colors: 99 }), READ_ONLY_MESSAGE);
  await rejects(assets.http.stockPhoto({ agent: "Juez · Crítico", action: "nada" }), READ_ONLY_MESSAGE);
  assert.equal(counter.image, 0, "ni siquiera mira la configuración");
  assert.deepEqual(jobs.views(), []);
});

test("S2: matriz de quién en red (grupo, chat sin y con permiso, plan, chat:true, externo, «Tú», apagado)", async () => {
  const runner = runnerOf({
    chat: new Set(["Nova · Diseñador", "Zoe · Diseñador", "Plan · Diseñador"]),
    groupDoc: new Map([["Zoe · Diseñador", "otro"]]),
    assets: new Set(["Nova · Diseñador"]),
  });
  const { assets } = make({}, runner);
  await rejects(assets.generateImage({ agent: "Zoe · Diseñador", prompt: 1 }), ASSET_GROUP_MESSAGE);
  await rejects(assets.http.stockPhoto({ agent: "Zoe · Diseñador", action: "search", query: "x" }), ASSET_GROUP_MESSAGE);
  // Plan en curso o sin permiso: assetsAllowedOf = false.
  await rejects(assets.generateImage({ agent: "Plan · Diseñador", prompt: "x" }), ASSET_CHAT_MESSAGE);
  await rejects(assets.generateImage({ agent: "Claude", chat: true, prompt: "x" }), ASSET_CHAT_MESSAGE);
  // Caracteres de formato no esquivan isChatAgent.
  await rejects(assets.generateImage({ agent: "Plan​ · Diseñador", prompt: "x" }), ASSET_CHAT_MESSAGE);
  // Con permiso, externo y «Tú»: pasan (genera de verdad).
  for (const agent of ["Nova · Diseñador", "Claude", "Tú"]) {
    const r = await assets.generateImage({ agent, chat: agent.includes("·") ? true : undefined, prompt: "Un gato" });
    assert.equal(typeof r.id, "string");
  }
  const off = make({ enabled: false }).assets;
  await rejects(off.generateImage({ agent: "Tú", prompt: 7 }), ASSET_MESSAGES.disabled);
  await rejects(off.removeBackground({ agent: "Tú", id: "x" }), ASSET_MESSAGES.disabled);
});

test("S2: procesos locales sí en grupo y chat; icono nunca desde el chat ni en grupo", async () => {
  const runner = runnerOf({ chat: new Set(["Nova · Diseñador"]), groupDoc: new Map([["Zoe · Diseñador", "d"]]) });
  const { assets } = make({}, runner);
  connected = false;
  await code(assets.removeBackground({ agent: "Nova · Diseñador", id: "img" }), "editor");
  await rejects(assets.icon({ agent: "Nova · Diseñador", prompt: "x" }), ASSET_ICON_CHAT_MESSAGE);
  await rejects(assets.icon({ agent: "Zoe · Diseñador", prompt: "x" }), ASSET_GROUP_MESSAGE);
});

// ── D14: colocación e inserción ───────────────────────────────────────────────────────────────

test("generar: un lote «Generar imagen» en findSpace, 480×480, sin prompt en lote ni respuesta, ⌘Z lo quita", async () => {
  await rpc.batch!({ ops: [{ op: "insert", node: { type: "frame", id: "f", name: "F", x: 0, y: 0, width: 300, height: 300 } }] });
  const { assets, calls } = make();
  const docId = store.active;
  const activity = store.activity.length;
  const r = await assets.generateImage({ agent: "Claude", prompt: PROMPT, size: "square" });
  assert.equal(calls[0]!.prompt, PROMPT);
  for (const k of Object.keys(r)) assert.ok((ASSET_RESULT_KEYS as readonly string[]).includes(k), k);
  assert.deepEqual(Object.keys(r).sort(), ["height", "id", "jobId", "name", "pixels", "provider", "warnings", "width"]);
  assert.equal(r.provider, "local");
  assert.deepEqual(r.pixels, { width: 1024, height: 1024 });
  assert.equal(r.width, 480);
  assert.ok(!JSON.stringify(r).includes(CANARY));
  assert.equal(store.activity.length, activity + 1, "un solo commit");
  const entry = store.activity.at(-1)!;
  assert.ok(entry.summary.startsWith("Generar imagen · "), entry.summary);
  assert.ok(!entry.summary.includes(CANARY));
  const node = locate(await store.get(), r.id)!.node;
  assert.equal(node.type, "image");
  assert.equal(node.x, 300 + 120, "a la derecha de lo que hay");
  assert.ok(String(node.src).startsWith("data:image/png;base64,"));
  assert.deepEqual(jobs.views(), [], "el trabajo se quitó");
  assert.ok(broadcasts.some((v) => v.length === 1 && v[0]!.progress === 0.4 || v.length === 1));
  assert.ok(!JSON.stringify(broadcasts).includes(CANARY), "assets:jobs sin prompt");
  assert.equal(store.undo(docId, "Tú"), true);
  assert.equal(locate(await store.get(), r.id), null);
});

test("generar: dentro de un frame libre centrado; en auto layout al final del flujo; proveedor elegido", async () => {
  await rpc.batch!({
    ops: [
      { op: "insert", node: { type: "frame", id: "libre", name: "L", width: 800, height: 600 } },
      { op: "insert", node: { type: "frame", id: "flujo", name: "A", layout: "vertical", width: 800, height: 600, children: [{ type: "rect", id: "r1", width: 10, height: 10 }] } },
    ],
  });
  const { assets } = make();
  const a = await assets.generateImage({ agent: "Tú", prompt: "x", size: "landscape", parentId: "libre", provider: "openai" });
  const na = locate(await store.get(), a.id)!;
  assert.equal(na.parent?.id, "libre");
  assert.equal(a.provider, "openai");
  assert.deepEqual([na.node.width, na.node.height], [480, 320]);
  assert.deepEqual([na.node.x, na.node.y], [160, 140]);
  const b = await assets.generateImage({ agent: "Tú", prompt: "x", parentId: "flujo" });
  const nb = locate(await store.get(), b.id)!;
  assert.equal(nb.parent?.id, "flujo");
  assert.equal(nb.index, 1, "al final");
});

test("generar: padre borrado a mitad → raíz de su página con aviso; cancelar no deja nada", async () => {
  await rpc.batch!({ ops: [{ op: "insert", node: { type: "frame", id: "caja", name: "Caja", width: 600, height: 600 } }] });
  const gate = deferred<void>();
  const calls: GenerateInput[] = [];
  const { assets } = make({ providers: fakeProviders({ local: fakeImage("local", calls, gate.promise) }).providers });
  const running = assets.generateImage({ agent: "Tú", prompt: "x", parentId: "caja" });
  await new Promise((r) => setImmediate(r));
  assert.equal(jobs.views().length, 1);
  assert.equal(jobs.views()[0]!.parentId, "caja");
  await rpc.batch!({ ops: [{ op: "delete", id: "caja" }] });
  gate.resolve();
  const r = await running;
  assert.ok(r.warnings.includes(ASSET_PARENT_GONE_WARNING));
  assert.equal(locate(await store.get(), r.id)?.parent, null);

  const gate2 = deferred<void>();
  const second = make({ providers: fakeProviders({ local: fakeImage("local", [], gate2.promise) }).providers }).assets;
  const before = (await roots()).length;
  const p = second.generateImage({ agent: "Tú", prompt: "x" });
  await new Promise((r2) => setImmediate(r2));
  const jobId = jobs.views()[0]!.id;
  assert.equal(second.cancel(jobId), true);
  await code(p, "canceled");
  gate2.resolve();
  assert.equal((await roots()).length, before, "nada entra al documento");
  assert.equal(second.cancel("../x"), false);
});

test("generar: sustituir la imagen seleccionada = update de src, mismo id", async () => {
  await addImage("img", dataPng(10, 10));
  const { assets } = make();
  const r = await assets.generateImage({ agent: "Tú", prompt: "x", replaceId: "img" });
  assert.equal(r.id, "img");
  const node = locate(await store.get(), "img")!.node;
  assert.notEqual(node.src, dataPng(10, 10));
  assert.equal(node.x, 10);
});

test("generar: sin proveedor → notConfigured; tope de 6/h por agente del chat en la nube", async () => {
  const none = make({ providers: fakeProviders().providers }).assets;
  await code(none.generateImage({ agent: "Tú", prompt: "x" }), "notConfigured");
  let t = 0;
  const runner = runnerOf({ chat: new Set(["Nova · Diseñador"]), assets: new Set(["Nova · Diseñador"]) });
  const { assets } = make({ now: () => t }, runner);
  for (let i = 0; i < 6; i++) await assets.generateImage({ agent: "Nova · Diseñador", chat: true, prompt: "x", provider: "openai" });
  await code(assets.generateImage({ agent: "Nova · Diseñador", chat: true, prompt: "x", provider: "openai" }), "rate");
  // El local no cuenta y el externo no tiene ese tope.
  await assets.generateImage({ agent: "Nova · Diseñador", chat: true, prompt: "x", provider: "local" });
  t = 60 * 60_000 + 1;
  await assets.generateImage({ agent: "Nova · Diseñador", chat: true, prompt: "x", provider: "openai" });
});

test("generar: un PNG falso del proveedor (SVG) se rechaza con badImage y libera el hueco", async () => {
  const bad: ImageProvider = { id: "local", generate: async () => ({ bytes: new TextEncoder().encode(`<svg>${CANARY}</svg>`), width: 1, height: 1 }) };
  const { assets } = make({ providers: fakeProviders({ local: bad }).providers });
  const before = (await roots()).length;
  await code(assets.generateImage({ agent: "Tú", prompt: "x" }), "badImage");
  assert.equal((await roots()).length, before);
  assert.deepEqual(jobs.views(), []);
  const huge: ImageProvider = { id: "local", generate: async () => ({ bytes: fakePng(100_000, 100_000), width: 1, height: 1 }) };
  await code(make({ providers: fakeProviders({ local: huge }).providers }).assets.generateImage({ agent: "Tú", prompt: "x" }), "tooBig");
});

// ── Unsplash ──────────────────────────────────────────────────────────────────────────────────

test("Unsplash: búsqueda con miniaturas data: solo raster; MCP sin miniaturas", async () => {
  const { assets } = make();
  const r = await assets.stockSearch({ agent: "Tú", query: "montaña", orientation: "landscape", page: 1, thumbs: true });
  assert.equal(r.results.length, 2);
  assert.ok(r.results[0]!.thumb?.startsWith("data:image/png;base64,"));
  assert.equal(r.results[1]!.thumb, undefined, "SVG disfrazado fuera");
  assert.deepEqual(Object.keys(r.results[0]!).sort(), ["color", "description", "height", "photoId", "photographer", "profileUrl", "thumb", "username", "width"]);
  const mcp = (await assets.http.stockPhoto({ agent: "Claude", action: "search", query: "montaña" })) as { results: { thumb?: string }[] };
  assert.ok(mcp.results.every((x) => x.thumb === undefined));
  await assert.rejects(assets.stockSearch({ agent: "Tú", query: "x", orientation: "diagonal", thumbs: true }));
});

test("Unsplash: insertar con nombre, medidas reales y atribución construida por Jav", async () => {
  const { assets } = make();
  const r = (await assets.http.stockPhoto({ agent: "Claude", action: "insert", photoId: "abc_123" })) as unknown as Record<string, unknown>;
  assert.deepEqual(Object.keys(r).sort(), ["attribution", "height", "id", "jobId", "name", "pixels", "warnings", "width"]);
  assert.equal(r.name, "Foto de Ana Pérez en Unsplash");
  assert.deepEqual([r.width, r.height], [480, 320]);
  assert.deepEqual(r.attribution, { photographer: "Ana Pérez", profileUrl: PHOTO.profileUrl, unsplashUrl: UNSPLASH_HOME });
  assert.ok(store.activity.at(-1)!.summary.startsWith("Insertar foto de Unsplash · "));
  await assert.rejects(assets.stockInsert({ agent: "Tú", photoId: "../../x" }));
});

// ── D15: procesos ─────────────────────────────────────────────────────────────────────────────

test("quitar fondo: remotas, no imágenes y editor cerrado rechazados antes del puente", async () => {
  await addImage("remota", "https://example.com/a.png");
  await rpc.batch!({ ops: [{ op: "insert", node: { type: "rect", id: "caja", width: 10, height: 10 } }] });
  const { assets } = make();
  await code(assets.removeBackground({ agent: "Tú", id: "remota" }), "target");
  await code(assets.removeBackground({ agent: "Tú", id: "caja" }), "target");
  await code(assets.removeBackground({ agent: "Tú", id: "no-existe" }), "notFound");
  connected = false;
  await code(assets.removeBackground({ agent: "Tú", id: "remota" }), "editor");
  assert.equal(bridgeCalls.length, 0);
});

test("quitar fondo: PNG falso del puente rechazado; uno válido sustituye src en un lote", async () => {
  await addImage("img", dataPng(200, 100));
  const { assets } = make();
  bridgeReply = async () => ({ image: Buffer.from(`<html>${CANARY}</html>`).toString("base64"), width: 1, height: 1 });
  await code(assets.removeBackground({ agent: "Tú", id: "img" }), "badImage");
  assert.equal(locate(await store.get(), "img")!.node.src, dataPng(200, 100));
  assert.equal(bridgeCalls[0]!.type, "assets:run");
  assert.equal(bridgeCalls[0]!.payload.kind, "removeBackground");
  bridgeReply = async () => ({ image: "%%%no-base64", width: 1, height: 1 });
  await code(assets.removeBackground({ agent: "Tú", id: "img" }), "badImage");

  bridgeReply = async () => ({ image: Buffer.from(fakePng(200, 100, 5)).toString("base64"), width: 200, height: 100 });
  const activity = store.activity.length;
  const r = await assets.removeBackground({ agent: "Tú", id: "img" });
  assert.equal(r.id, "img");
  assert.equal(store.activity.length, activity + 1);
  assert.ok(store.activity.at(-1)!.summary.startsWith("Quitar fondo · "));
  assert.notEqual(locate(await store.get(), "img")!.node.src, dataPng(200, 100));
});

test("quitar fondo: imagen de librería y fuera de la zona del agente de grupo, antes del puente", async () => {
  await addImage("img", dataPng(20, 20));
  const base = await store.get();
  const libDoc: JavDocument = { ...base, pages: base.pages.map((p) => ({ ...p, library: "lib-abcdefghij" })) as JavDocument["pages"] };
  const lib = make({ getDocument: async () => ({ id: store.active, doc: libDoc }) }).assets;
  await rejects(lib.removeBackground({ agent: "Tú", id: "img" }), ASSET_LIBRARY_MESSAGE);

  await rpc.batch!({ ops: [{ op: "insert", node: { type: "frame", id: "zona", name: "Zona", width: 100, height: 100 } }] });
  const runner = runnerOf({ chat: new Set(["Zoe · Diseñador"]), groupDoc: new Map([["Zoe · Diseñador", store.active]]), zone: new Map([["Zoe · Diseñador", "zona"]]) });
  const { assets } = make({}, runner);
  await rejects(assets.vectorize({ agent: "Zoe · Diseñador", id: "img" }), ASSET_ZONE_MESSAGE);
  const other = make({}, runnerOf({ groupDoc: new Map([["Zoe · Diseñador", "otro-doc"]]) })).assets;
  await assert.rejects(other.removeBackground({ agent: "Zoe · Diseñador", id: "img" }));
  assert.equal(bridgeCalls.length, 0);
});

const pathKid = (fill: string, points = 4): Record<string, unknown> => ({
  type: "path",
  name: "Color",
  x: 0,
  y: 0,
  width: 100,
  height: 50,
  viewBox: [0, 0, 100, 50],
  fillRule: "evenodd",
  fill,
  paths: [{ closed: true, points: Array.from({ length: points }, (_, i) => ({ x: i % 100, y: (i * 7) % 50 })) }],
});
const vectorReply = (children: unknown[], extra: Record<string, unknown> = {}) => async () => ({
  node: { type: "frame", name: "x", width: 100, height: 50, children },
  paths: children.length,
  points: 1,
  trimmed: false,
  ...extra,
});

test("vectorizar: nodos hostiles del puente rechazados antes del lote", async () => {
  await addImage("img", dataPng(200, 100));
  const { assets } = make();
  const hostile: [string, () => Promise<unknown>][] = [
    ["2000 nodos", vectorReply(Array.from({ length: 2000 }, () => pathKid("#112233")))],
    ["rect", vectorReply([{ type: "rect", width: 10, height: 10, fill: "#000000" }])],
    ["url()", vectorReply([pathKid("url(https://evil.example/x)")])],
    ["variable", vectorReply([pathKid("$color.primary")])],
    ["100 000 puntos", vectorReply([pathKid("#000000", 100_000)])],
    ["no frame", async () => ({ node: { type: "image", src: "https://evil.example" } })],
    ["texto", async () => "<svg/>"],
  ];
  const activity = store.activity.length;
  for (const [what, reply] of hostile) {
    bridgeReply = reply;
    await assert.rejects(assets.vectorize({ agent: "Tú", id: "img" }), (e: unknown) => e instanceof AssetError, what);
  }
  assert.equal(store.activity.length, activity, "ningún lote");
  assert.equal(locate(await store.get(), "img")!.node.type, "image");
});

test("vectorizar: frame «… · vector» en el mismo sitio (id, x, y, rotación, opacidad), puntos contados por el servidor", async () => {
  await addImage("img", dataPng(200, 100));
  const { assets } = make();
  bridgeReply = vectorReply([pathKid("#112233", 10), pathKid("#445566", 5)], { points: 999_999, trimmed: true });
  const r = await assets.vectorize({ agent: "Tú", id: "img", colors: 3, detail: "high", smooth: false });
  const payload = bridgeCalls.at(-1)!.payload;
  assert.deepEqual([payload.colors, payload.detail, payload.smooth, payload.name], [3, "high", false, "Foto · vector"]);
  assert.equal(r.id, "img");
  assert.equal(r.paths, 2);
  assert.equal(r.points, 15, "no el número del editor");
  assert.ok(r.warnings.includes(ASSET_TRIMMED_WARNING));
  const node = locate(await store.get(), "img")!.node as JavNode;
  assert.equal(node.type, "frame");
  assert.equal(node.name, "Foto · vector");
  assert.deepEqual([node.x, node.y, node.width, node.height, node.rotation, node.opacity], [10, 20, 200, 100, 15, 0.5]);
  assert.equal(node.children?.length, 2);
  assert.ok(store.activity.at(-1)!.summary.startsWith("Vectorizar · "));
  await assert.rejects(assets.vectorize({ agent: "Tú", id: "img", colors: 40 }));
});

// ── Icono ─────────────────────────────────────────────────────────────────────────────────────

test("icono: crea el trabajo 24×24, encarga al hilo y lo asigna; si el encargo falla, libera el hueco", async () => {
  const { assets, commissions } = make();
  const r = await assets.icon({ agent: "Tú", prompt: `Cohete ${CANARY}`, style: "filled", threadId: "t-1" });
  assert.equal(r.threadId, "t-icon");
  const job = jobs.get(r.jobId)!;
  assert.equal(job.kind, "icon");
  assert.equal(job.threadId, "t-icon");
  assert.deepEqual([job.box?.width, job.box?.height], [24, 24]);
  assert.deepEqual(commissions[0], { jobId: r.jobId, prompt: `Cohete ${CANARY}`, style: "filled", threadId: "t-1" });
  assert.ok(!JSON.stringify(jobs.views()).includes(CANARY));
  await code(assets.icon({ agent: "Tú", prompt: "otro" }), "busy");
  jobs.cancel(r.jobId);

  const failing = make({ commissionIcon: async () => { throw new Error("no hay agente"); } }).assets;
  await assert.rejects(failing.icon({ agent: "Tú", prompt: "x" }));
  assert.deepEqual(jobs.views(), []);
  await assert.rejects(assets.icon({ agent: "Tú", prompt: "x", threadId: "../x" }));
});

// Regresiones de revisión: las esperas no autorizan a pisar ediciones posteriores.
for (const kind of ["removeBackground", "vectorize"] as const) {
  test(`${kind}: conserva una imagen sustituida durante el proceso`, async () => {
    await addImage("img", dataPng(20, 20));
    const entered = deferred<void>();
    const gate = deferred<void>();
    bridgeReply = async () => { entered.resolve(); await gate.promise; return { image: Buffer.from(fakePng(20, 20)).toString("base64") }; };
    const { assets } = make();
    const pending = assets[kind]({ agent: "Tú", id: "img" });
    await entered.promise;
    await rpc.batch!({ ops: [{ op: "update", id: "img", props: { src: dataPng(30, 30) } }] });
    gate.resolve();
    await code(pending, "notFound");
    assert.equal(locate(await store.get(), "img")!.node.src, dataPng(30, 30));
  });
}

test("generar: no sustituye una imagen editada mientras el lote esperaba", async () => {
  await addImage("img", dataPng(20, 20));
  const { assets } = make({ batch: async (p) => {
    await rpc.batch!({ ops: [{ op: "update", id: "img", props: { src: dataPng(30, 30) } }] });
    return rpc.batch!(p);
  } });
  await code(assets.generateImage({ agent: "Tú", prompt: "gato", replaceId: "img" }), "notFound");
  assert.equal(locate(await store.get(), "img")!.node.src, dataPng(30, 30));
});

test("cancelar antes del candado del lote no inserta el resultado", async () => {
  const { assets } = make({ batch: async (p) => {
    jobs.cancelAll();
    return rpc.batch!(p);
  } });
  await code(assets.generateImage({ agent: "Tú", prompt: "gato" }), "canceled");
  assert.equal((await roots()).length, 0);
});

test("Unsplash conserva la página elegida antes de descargar", async () => {
  const firstPage = (await store.get()).pages[0]!.id;
  const requested: unknown[] = [];
  const { assets } = make({ findSpace: async (p) => {
    requested.push(p.page);
    return { x: 0, y: 0, page: p.page ?? (requested.length === 1 ? firstPage : "pagina-otra") };
  } });
  const result = await assets.stockInsert({ agent: "Tú", photoId: "abc_123" });
  assert.deepEqual(requested, [undefined, firstPage]);
  assert.equal(locate(await store.get(), result.id)!.page.id, firstPage);
});

test("puente conserva códigos de fallo conocidos y oculta errores inesperados", async () => {
  await addImage("img", dataPng(20, 20));
  const { assets } = make();
  for (const message of ["busy", "model", "timeout", "tooBig", "secreto del editor"]) {
    bridgeReply = async () => { throw new Error(message); };
    await code(assets.removeBackground({ agent: "Tú", id: "img" }), message === "secreto del editor" ? "provider" : message);
  }
});

test("vectorizar conserva límites de tamaño y bloqueo", async () => {
  await addImage("img", dataPng(20, 20), { minWidth: 150, maxHeight: 300, locked: true });
  bridgeReply = vectorReply([pathKid("#112233")]);
  await make().assets.vectorize({ agent: "Tú", id: "img" });
  const node = locate(await store.get(), "img")!.node;
  assert.deepEqual([node.minWidth, node.maxHeight, node.locked], [150, 300, true]);
});
