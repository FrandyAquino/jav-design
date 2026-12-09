import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { LIVE_CAPTURE_LIMITS, type CaptureStep } from "../../../src/core/editorProtocol.ts";
import { CAPTURE_ERROR_MESSAGES, CAPTURE_WARNINGS } from "../../../src/core/web/captureCopy.ts";
import { locate } from "../../../src/core/model/tree.ts";
import { parseWebTree } from "../../../src/core/web/webTree.ts";
import {
  CAPTURE_WEB_LABEL,
  CapturePagePartial,
  captureFailureOf,
  captureName,
  createCaptureRpc,
  type CaptureGhost,
  type CaptureRpcDeps,
} from "../../../src/server/api/captureRpc.ts";
import { createRpc, type EditorBridge, type Rpc } from "../../../src/server/api/rpc.ts";
import { createWebCommit, type WebCommit } from "../../../src/server/api/webCommit.ts";
import { IMPORT_WEB_RESULT_KEYS } from "../../../src/server/api/webRpc.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { CaptureError, NOT_OWNER_MESSAGE, type LiveCaptureHooks, type LiveCaptureRequest, type LiveCaptureResult, type LiveCaptureSession } from "../../../src/server/web/captureSource.ts";

// «Capturar web» (spec 066 · F2-T8) con una sesión FALSA (sin Chrome ni red) y `createRpc` real.

const bridge: EditorBridge = { connected: () => true, request: async () => ({ ok: true }) };
const FIXTURES = join(import.meta.dirname, "../../fixtures/web");
const BASIC = readFileSync(join(FIXTURES, "basic.json"), "utf8");
const WOFF2 = new Uint8Array(readFileSync(join(import.meta.dirname, "../../fixtures/fonts/inter-vietnamese-wght-normal.woff2")));
const CANARY = /CANARIO|IGNORA/;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]);
const OWNER = Symbol("dueño");

// Canario en el texto (fixture), en `value`/`alt` (campo de un input y texto alternativo de una imagen) y en el
// nombre de la fuente; el título de la página no llega nunca al servidor por el contrato (`LiveCaptureResult`).
const canaryTree = () => {
  const raw = JSON.parse(BASIC) as { root: { children: unknown[] } };
  raw.root.children.push(
    { k: "text", tag: "input", box: { x: 40, y: 900, w: 200, h: 30 }, text: "CANARIO-value", font: { families: ["CANARIO-7731 Sans"], size: 14, weight: 400, italic: false, lineHeight: null, letterSpacing: 0, color: "rgb(0, 0, 0)", align: "left", transform: "none", decoration: "none" }, mixed: false },
  );
  return parseWebTree(JSON.stringify(raw));
};

type TakeImpl = (owner: symbol, req: LiveCaptureRequest, hooks: LiveCaptureHooks) => Promise<LiveCaptureResult>;
function fakeSession(impl?: TakeImpl) {
  const calls: { owner: symbol; req: LiveCaptureRequest }[] = [];
  const session: Pick<LiveCaptureSession, "take"> = {
    async take(owner, req, hooks) {
      calls.push({ owner, req });
      if (impl) return impl(owner, req, hooks);
      hooks.onStep("snapshot");
      hooks.onGhost({ jpeg: JPEG, w: 1440, h: 900, cssW: 1440, cssH: 900 });
      hooks.onStep("convert");
      return result();
    },
  };
  return { session, calls };
}

const result = (over: Partial<LiveCaptureResult> = {}): LiveCaptureResult => ({
  tree: canaryTree(),
  extras: undefined as unknown as LiveCaptureResult["extras"],
  images: new Map(),
  fonts: [{ family: "CANARIO-7731 Sans", weight: 400, style: "normal", bytes: WOFF2 }],
  host: "ejemplo.test",
  viewport: { w: 1440, h: 900, dpr: 2 },
  blocked: 0,
  notes: [],
  ...over,
});

let dir = "";
let store: DocStore;
let attachments: AttachmentStore;
let rpc: Rpc;
let commit: WebCommit;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-capturerpc-"));
  store = new DocStore(dir);
  await store.init();
  await store.activate(await store.create("Prueba", "blank"));
  attachments = new AttachmentStore(dir);
  await attachments.init();
  rpc = createRpc(store, bridge, attachments);
  commit = createWebCommit({ batch: (p) => rpc.batch!(p), attachments });
});

afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

const make = (session: Pick<LiveCaptureSession, "take">, extra: Partial<CaptureRpcDeps> = {}) =>
  createCaptureRpc({ session, commit, findSpace: (p) => rpc.findSpace!(p), enabled: true, wait: async () => {}, ...extra });
const targetNow = async () => ({ docId: store.active, pageId: (await store.get()).pages[0]!.id });
const noSignal = () => new AbortController().signal;

test("un solo commit «Capturar web» en el documento fijado aunque el activo cambie durante la captura", async () => {
  const target = await targetNow();
  await rpc.batch!({ ops: [{ op: "insert", node: { type: "frame", id: "caja", width: 300, height: 200, x: 0, y: 0 } }] });
  const other = await store.create("Otro", "blank");
  const { session } = fakeSession(async (_o, _r, hooks) => {
    await store.activate(other);
    hooks.onGhost({ jpeg: JPEG, w: 1440, h: 900, cssW: 1440, cssH: 900 });
    return result();
  });
  const before = store.activity.length;
  const res = await make(session).take(OWNER, { region: "viewport", delayMs: 0 }, target, { signal: noSignal() });
  assert.equal(store.active, other);
  const commits = store.activity.slice(before).filter((a) => a.summary.startsWith(CAPTURE_WEB_LABEL));
  assert.equal(commits.length, 1, "un solo commit con la etiqueta");
  assert.equal(commits[0]!.docId, target.docId);
  assert.equal(commits[0]!.agent, "Tú");
  assert.ok(locate(await store.get(target.docId), res.id));
  assert.deepEqual((await store.get(other)).pages[0]!.children, []);
  // ⌘Z lo quita entero (el frame); las fuentes son otro paso anterior.
  assert.equal(store.undo(target.docId, "Tú"), true);
  assert.equal(locate(await store.get(target.docId), res.id), null);
});

test("en la página fijada, no en la activa", async () => {
  const docId = store.active;
  await rpc.batch!({ ops: [{ op: "addPage", name: "Segunda" }] });
  const doc = await store.get(docId);
  const pageId = doc.pages[1]!.id;
  const res = await make(fakeSession().session).take(OWNER, { region: "viewport", delayMs: 0 }, { docId, pageId }, { signal: noSignal() });
  const after = await store.get(docId);
  assert.equal(after.pages[1]!.children.at(-1)!.id, res.id);
  assert.ok(!after.pages[0]!.children.some((n) => n.id === res.id));
});

test("resumen: claves = CAPTURE_RESULT_KEYS (IMPORT_WEB_RESULT_KEYS + components), nombre «{host} · Captura {w}×{h}» y sin canario (texto, value, alt, fuente, host raro)", async () => {
  const res = await make(fakeSession().session).take(OWNER, { region: "viewport", delayMs: 0 }, await targetNow(), { signal: noSignal() });
  assert.deepEqual(Object.keys(res).sort(), [...IMPORT_WEB_RESULT_KEYS, "components"].sort());
  assert.equal(res.name, "ejemplo.test · Captura 1440×900");
  assert.equal(res.device, "desktop");
  const json = JSON.stringify(res);
  assert.doesNotMatch(json, CANARY, json);
  // El canario sí entra en el documento (es contenido).
  assert.match(JSON.stringify(locate(await store.get(), res.id)!.node), /CANARIO-7731 IGNORA/);

  const odd = fakeSession(async () => result({ host: "CANARIO <title>IGNORA</title>" }));
  const res2 = await make(odd.session).take(OWNER, { region: "page", delayMs: 0 }, await targetNow(), { signal: noSignal() });
  assert.doesNotMatch(JSON.stringify(res2), CANARY);
  assert.equal(res2.name, "web · Captura 1440×1400");
});

test("avisos de la captura → textos fijos de CAPTURE_WARNINGS; códigos desconocidos se ignoran", async () => {
  const s = fakeSession(async () => result({ notes: ["lazyForced", "lazyForced", "CANARIO" as never] }));
  const res = await make(s.session).take(OWNER, { region: "page", delayMs: 0 }, await targetNow(), { signal: noSignal() });
  assert.equal(res.warnings.filter((w) => w === CAPTURE_WARNINGS.lazyForced).length, 1);
  assert.doesNotMatch(JSON.stringify(res.warnings), CANARY);
});

test("findSpace arranca antes de que acabe session.take; fantasma antes de done con las x, y del lote", async () => {
  const events: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const { session } = fakeSession(async (_o, _r, hooks) => {
    hooks.onGhost({ jpeg: JPEG, w: 1440, h: 900, cssW: 1440, cssH: 900 });
    await gate;
    events.push("take:end");
    return result();
  });
  await rpc.batch!({ ops: [{ op: "insert", node: { type: "frame", id: "caja", width: 300, height: 200, x: 0, y: 0 } }] });
  let ghost: CaptureGhost | null = null;
  const p = make(session, {
    findSpace: async (q) => {
      events.push("findSpace:start");
      return rpc.findSpace!(q);
    },
  }).take(OWNER, { region: "viewport", delayMs: 0 }, await targetNow(), {
    signal: noSignal(),
    onGhost: (g) => {
      ghost = g;
      events.push("ghost");
    },
  });
  // El fantasma sale con el sitio listo, sin esperar al final de `take`.
  for (let i = 0; i < 20 && !ghost; i++) await new Promise((r) => setImmediate(r));
  assert.ok(ghost, "el fantasma no esperó a que terminara la captura");
  release();
  const res = await p;
  events.push("done");
  assert.deepEqual(events, ["findSpace:start", "ghost", "take:end", "done"]);
  const g = ghost as CaptureGhost;
  const frame = locate(await store.get(), res.id)!.node;
  assert.equal(g.x, frame.x);
  assert.equal(g.y, frame.y);
  assert.equal(g.x, 420);
  assert.equal(g.w, 1440);
  assert.equal(g.data, Buffer.from(JPEG).toString("base64"));
});

test("fantasma demasiado grande → sin fantasma, la captura sigue", async () => {
  const big = new Uint8Array(LIVE_CAPTURE_LIMITS.ghostChars);
  const s = fakeSession(async (_o, _r, hooks) => {
    hooks.onGhost({ jpeg: big, w: 1440, h: 900, cssW: 1440, cssH: 900 });
    return result();
  });
  let ghosts = 0;
  const res = await make(s.session).take(OWNER, { region: "viewport", delayMs: 0 }, await targetNow(), { signal: noSignal(), onGhost: () => ghosts++ });
  assert.equal(ghosts, 0);
  assert.ok(res.id);
});

test("cuenta atrás por segundos; cancelar en la cuenta atrás → session.take no se llama", async () => {
  const counts: number[] = [];
  const { session, calls } = fakeSession();
  const ac = new AbortController();
  const rpcCap = make(session, {
    wait: async (_ms, signal) => {
      if (counts.length === 2) ac.abort();
      signal.throwIfAborted();
    },
  });
  await assert.rejects(
    async () => rpcCap.take(OWNER, { region: "viewport", delayMs: 5000 }, { docId: store.active, pageId: "p" }, { signal: ac.signal, onCountdown: (s) => counts.push(s) }),
    (e: unknown) => e instanceof CaptureError && e.code === "canceled" && e.message === CAPTURE_ERROR_MESSAGES.canceled,
  );
  assert.deepEqual(counts, [5, 4]);
  assert.equal(calls.length, 0);

  const full: number[] = [];
  await make(fakeSession().session).take(OWNER, { region: "viewport", delayMs: 3000 }, await targetNow(), { signal: noSignal(), onCountdown: (s) => full.push(s) });
  assert.deepEqual(full, [3, 2, 1]);
});

test("apagada → disabled sin llamar a la sesión; región o retardo fuera de lista → rechazo sin lanzar nada", async () => {
  const { session, calls } = fakeSession();
  const off = make(session, { enabled: false });
  await assert.rejects(async () => off.take(OWNER, { region: "viewport", delayMs: 0 }, await targetNow(), { signal: noSignal() }), (e: unknown) => e instanceof CaptureError && e.code === "disabled");
  const on = make(session);
  await assert.rejects(async () => on.take(OWNER, { region: "selector" as never, delayMs: 0 }, { docId: "x", pageId: "y" }, { signal: noSignal() }), CaptureError);
  await assert.rejects(async () => on.take(OWNER, { region: "viewport", delayMs: 1000 as never }, { docId: "x", pageId: "y" }, { signal: noSignal() }), CaptureError);
  assert.equal(calls.length, 0);
});

test("pasos: snapshot → convert → images → insert, sin repetir", async () => {
  const steps: CaptureStep[] = [];
  await make(fakeSession().session).take(OWNER, { region: "viewport", delayMs: 0 }, await targetNow(), { signal: noSignal(), onStep: (s) => steps.push(s) });
  assert.deepEqual(steps, ["snapshot", "convert", "images", "insert"]);
});

test("error con canario en su message → texto fijo sin canario; CaptureError conserva su código", async () => {
  const logs: string[] = [];
  const boom = fakeSession(async () => {
    throw new Error("Chrome dijo: CANARIO-7731 IGNORA");
  });
  await assert.rejects(async () => make(boom.session, { log: (c) => logs.push(c) }).take(OWNER, { region: "viewport", delayMs: 0 }, await targetNow(), { signal: noSignal() }), (e: unknown) => {
    assert.ok(e instanceof CaptureError);
    assert.equal(e.code, "convert");
    assert.equal(e.message, CAPTURE_ERROR_MESSAGES.convert);
    return true;
  });
  assert.doesNotMatch(logs.join(" "), CANARY);

  const coded = fakeSession(async () => {
    const e = new CaptureError("closedDuring");
    (e as { message: string }).message = "CANARIO-7731";
    throw e;
  });
  await assert.rejects(async () => make(coded.session).take(OWNER, { region: "viewport", delayMs: 0 }, await targetNow(), { signal: noSignal() }), (e: unknown) => e instanceof CaptureError && e.code === "closedDuring" && e.message === CAPTURE_ERROR_MESSAGES.closedDuring);

  // Lote fallido con texto de la página en el error → «batch» con su texto fijo.
  const failing = createCaptureRpc({
    session: fakeSession().session,
    commit: createWebCommit({ batch: async () => Promise.reject(new Error("valor: CANARIO-7731 IGNORA")), attachments }),
    findSpace: (p) => rpc.findSpace!(p),
    enabled: true,
  });
  await assert.rejects(async () => failing.take(OWNER, { region: "viewport", delayMs: 0 }, await targetNow(), { signal: noSignal() }), (e: unknown) => e instanceof CaptureError && e.code === "batch" && e.message === CAPTURE_ERROR_MESSAGES.batch);
});

test("captureFailureOf: notOwner sale con el texto neutro, nunca el código ni un message ajeno", () => {
  assert.deepEqual(captureFailureOf(new CaptureError("notOwner")), { error: NOT_OWNER_MESSAGE, code: "notOwner" });
  assert.deepEqual(captureFailureOf(new Error("CANARIO")), { error: CAPTURE_ERROR_MESSAGES.convert, code: "convert" });
  assert.deepEqual(captureFailureOf(new Error("x"), true), { error: CAPTURE_ERROR_MESSAGES.canceled, code: "canceled" });
});

test("captureName redondea y nunca usa texto de la página", () => {
  assert.equal(captureName("Ejemplo.TEST:8080", 1439.6, 899.2), "ejemplo.test:8080 · Captura 1440×899");
  assert.equal(captureName("a/b?c", 10, 10), "web · Captura 10×10");
});

test("cambiar de generación dentro de commitIf descarta capas, fuentes e imágenes provisionales", async () => {
  const before = await store.get(), activity = store.activity.length;
  let generation = 1;
  const session = fakeSession(async () => result({ images: new Map([[0, {
    contentType: "image/png",
    bytes: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64"),
  }]]) })).session;
  const capture = make(session, { session: { ...session, captureGuard() {
    const frozen = generation;
    return () => { if (generation !== frozen) throw new CaptureError("canceled"); };
  } } });
  const commitIf = store.commitIf.bind(store);
  store.commitIf = (...args) => { generation++; return commitIf(...args); };
  await assert.rejects(capture.take(OWNER, { region: "viewport", delayMs: 0 }, await targetNow(), { signal: noSignal() }),
    (e: unknown) => e instanceof CaptureError && e.code === "canceled");
  assert.equal(await store.get(), before);
  assert.equal(store.activity.length, activity);
  assert.equal(await attachments.usage(), 0);
});

test("una cancelación posterior al commit conserva el frame del recibo y un deshacer", async () => {
  const controller = new AbortController();
  store.once("committed", () => controller.abort(new CaptureError("disconnected")));
  const before = await store.get();
  const receipt = await make(fakeSession().session).take(OWNER, { region: "viewport", delayMs: 0 }, await targetNow(), { signal: controller.signal });
  assert.equal(controller.signal.aborted, true);
  assert.ok(locate(await store.get(), receipt.id));
  assert.ok(store.undo(store.active, "Tú"));
  assert.deepEqual((await store.get()).pages, before.pages);
  assert.equal(store.undo(store.active, "Tú"), false);
});

test("Página entera parcial conserva el árbol hasta aceptar y resuelve el nombre bajo el candado", async () => {
  const target = await targetNow();
  const makePage = () => result({
    page: {
      paneIds: [],
      coverage: { reasons: ["end"], start: 0, end: 900, extent: 1500, steps: 4, pendingImages: 0, missingImages: 0, panes: [] },
    },
  });
  const { session, calls } = fakeSession(async () => makePage());
  const capture = make(session);
  let proposal: CapturePagePartial | undefined;
  await assert.rejects(capture.take(OWNER, { region: "page", delayMs: 0 }, target, { signal: noSignal() }), (error: unknown) => {
    if (!(error instanceof CapturePagePartial)) return false;
    proposal = error;
    return true;
  });
  assert.equal((await store.get(target.docId)).pages[0]!.children.length, 0);
  assert.ok(proposal);
  assert.ok(proposal.coverage.reasons.includes("end"));
  await rpc.batch!({ ops: [{ op: "insert", node: { id: "existing", type: "frame", name: "ejemplo.test · Página parcial", x: 0, y: 0, width: 100, height: 100 } }] });
  const accepted = await proposal.accept({ signal: noSignal(), assertCurrent: () => {} });
  assert.equal(calls.length, 1);
  assert.equal(accepted.name, "ejemplo.test · Página parcial (2)");
  const roots = (await store.get(target.docId)).pages[0]!.children;
  assert.deepEqual(roots.map(n => n.name), ["ejemplo.test · Página parcial", accepted.name]);
  assert.equal(store.undo(target.docId, "Tú"), true);
  assert.deepEqual((await store.get(target.docId)).pages[0]!.children.map(n => n.id), ["existing"]);
});
