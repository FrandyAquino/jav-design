import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import type { WebSocket } from "ws";
import { LIVE_CAPTURE_LIMITS } from "../../../src/core/editorProtocol.ts";
import { PAGE_COMMIT_MS, PAGE_DECISION_MS, PAGE_PROCESS_MS, type PageCoverage, type PageProposal } from "../../../src/core/web/pageCoverage.ts";
import { CAPTURE_ERROR_MESSAGES } from "../../../src/core/web/captureCopy.ts";
import type { AgentRunner } from "../../../src/server/agents/runner.ts";
import { CAPTURE_RESULT_KEYS, CapturePagePartial, type CaptureResult, type CaptureTakeHooks, type CaptureTakeRequest, type CaptureTarget } from "../../../src/server/api/captureRpc.ts";
import type { Rpc } from "../../../src/server/api/rpc.ts";
import { createCaptureMessageHandler, type CaptureMessageDeps } from "../../../src/server/editor/captureMessages.ts";
import type { EditorHub } from "../../../src/server/editor/hub.ts";
import { createEditorMessageHandler, type EditorMessage } from "../../../src/server/editor/messages.ts";
import type { DocStore } from "../../../src/server/storage/documents.ts";
import { CAPTURE_SETTINGS_INVALID } from "../../../src/server/web/captureSettings.ts";
import { CaptureError, NOT_OWNER_MESSAGE, type CaptureView } from "../../../src/server/web/captureSource.ts";

// «Capturar web» por el WS (spec 066 · F2-T9, C8) con sesión y `captureRpc` FALSOS: sin Chrome ni red.

type Sent = Record<string, unknown>;
const CANARY = "CANARIO-7731";

function socket() {
  const sent: Sent[] = [];
  const emitter = new EventEmitter();
  const ws = Object.assign(emitter, { readyState: 1, OPEN: 1, send: (s: string) => sent.push(JSON.parse(s) as Sent) }) as unknown as WebSocket;
  return { ws, sent, close: () => emitter.emit("close"), of: (type: string) => sent.filter((m) => m.type === type) };
}

const tick = () => new Promise((r) => setImmediate(r));
const ticks = async (n = 5) => {
  for (let i = 0; i < n; i++) await tick();
};

const RESULT = {
  id: "c1",
  name: "example.com · Captura 1440×900",
  origin: "https://example.com",
  device: "desktop",
  width: 1440,
  height: 900,
  nodes: 4,
  texts: 1,
  images: 0,
  svgs: 0,
  placeholders: 0,
  blocked: 0,
  warnings: [],
  components: 0,
} as unknown as CaptureResult;

/** Sesión falsa: un dueño, oyentes de vista y llamadas registradas. */
function fakeSession(opts: { openError?: unknown } = {}) {
  let owner: symbol | null = null;
  let view: CaptureView = { state: "closed", url: null };
  const listeners = new Set<(v: CaptureView) => void>();
  const calls = { open: [] as symbol[], close: [] as symbol[], release: [] as symbol[], clearData: [] as (symbol | null)[] };
  const emit = (v: CaptureView) => {
    view = v;
    for (const fn of listeners) fn(v);
  };
  const session: CaptureMessageDeps["session"] = {
    view: () => view,
    owner: () => owner,
    async open(who) {
      calls.open.push(who);
      if (opts.openError) throw opts.openError;
      if (owner !== null && owner !== who) throw new CaptureError("otherOwner");
      owner = who;
      emit({ state: "open", url: "https://example.com/inicio?token=secreto#x" });
    },
    async close(who) {
      calls.close.push(who);
      if (owner === who) {
        owner = null;
        emit({ state: "closed", url: null });
      }
    },
    async release(who) {
      calls.release.push(who);
      if (owner === who) owner = null;
    },
    async clearData(who) {
      calls.clearData.push(who);
    },
    onView(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return { session, calls, emit, owner: () => owner };
}

interface TakeCall {
  owner: symbol;
  req: CaptureTakeRequest;
  target: CaptureTarget;
  hooks: CaptureTakeHooks;
  release: (v?: unknown) => void;
  fail: (e: unknown) => void;
}

/** `captureRpc` falso: cada `take` espera a que la prueba lo suelte o a que se aborte (entonces rechaza tras un tick). */
function fakeCapture() {
  const calls: TakeCall[] = [];
  let active = 0;
  let maxActive = 0;
  const capture: CaptureMessageDeps["capture"] = {
    take(owner, req, target, hooks) {
      active++;
      maxActive = Math.max(maxActive, active);
      return new Promise<CaptureResult>((resolve, reject) => {
        const call: TakeCall = {
          owner,
          req,
          target,
          hooks,
          release: (v) => resolve((v ?? RESULT) as CaptureResult),
          fail: reject,
        };
        calls.push(call);
        // La sesión real tarda en soltar Chrome tras abortar: la promesa rechaza un poco después.
        hooks.signal.addEventListener("abort", () => setImmediate(() => reject(hooks.signal.reason)), { once: true });
      }).finally(() => {
        active--;
      });
    },
  };
  return { capture, calls, maxActive: () => maxActive };
}

const SETTINGS = () => {
  let remember = false;
  const settings: CaptureMessageDeps["settings"] = {
    get: () => ({ remember }) as ReturnType<CaptureMessageDeps["settings"]["get"]>,
    update: async (p) => {
      remember = (p as { remember?: unknown }).remember === true;
      return { remember } as ReturnType<CaptureMessageDeps["settings"]["get"]>;
    },
  };
  return settings;
};

function make(opts: { session?: ReturnType<typeof fakeSession>; now?: () => number; target?: CaptureTarget } = {}) {
  const s = opts.session ?? fakeSession();
  const c = fakeCapture();
  const timers: { fn: () => void; ms: number }[] = [];
  const targets: WebSocket[] = [];
  const handler = createCaptureMessageHandler({
    capture: c.capture,
    session: s.session,
    settings: SETTINGS(),
    targetOf: (ws) => {
      targets.push(ws);
      return { ...(opts.target ?? { docId: "doc-activo", pageId: "pagina-1" }) };
    },
    now: opts.now ?? (() => 0),
    setTimer: (fn, ms) => {
      const t = { fn, ms };
      timers.push(t);
      return t;
    },
    clearTimer: (t) => {
      const i = timers.indexOf(t as (typeof timers)[number]);
      if (i >= 0) timers.splice(i, 1);
    },
  });
  const send = (ws: WebSocket, msg: Record<string, unknown>) => handler(ws, msg);
  return { handler, send, session: s, capture: c, timers, targets };
}

// La ventana manda el documento y la página que muestra (#15); el servidor solo los compara con `targetOf`.
const take = (extra: Record<string, unknown> = {}) => ({ type: "capture:take", ref: "t1", region: "viewport", delayMs: 0, expectedDocId: "doc-activo", expectedPageId: "pagina-1", ...extra });

async function openAs(h: ReturnType<typeof make>, ws: WebSocket) {
  await h.send(ws, { type: "capture:open", ref: "o1" });
}

test("capture:take: agent/chat/docId/group/parentId/x/y/selector/url del cliente no llegan a captureRpc", async () => {
  const h = make();
  const a = socket();
  await openAs(h, a.ws);
  const done = h.send(a.ws, take({ agent: "Nova · Diseñador", chat: true, docId: "otro", group: { id: "g1" }, parentId: "p", x: 99, y: 98, selector: "#x", url: "http://127.0.0.1:4573/", pageId: "otra" }));
  await ticks();
  assert.equal(h.capture.calls.length, 1);
  const call = h.capture.calls[0]!;
  assert.deepEqual(call.req, { region: "viewport", delayMs: 0, componentize: true });
  assert.deepEqual(call.target, { docId: "doc-activo", pageId: "pagina-1" });
  assert.deepEqual(Object.keys(call.hooks).sort(), ["assertCurrent", "onCountdown", "onGhost", "onStep", "signal"]);
  assert.equal(h.targets[0], a.ws);
  call.release();
  await done;
  const [reply] = a.of("capture:done");
  assert.equal(reply!.ok, true);
});

test("capture:done: exactamente CAPTURE_RESULT_KEYS, sin campos extra ni canario", async () => {
  const h = make();
  const a = socket();
  await openAs(h, a.ws);
  const done = h.send(a.ws, take());
  await ticks();
  h.capture.calls[0]!.release({ ...RESULT, title: `Título ${CANARY}`, text: CANARY, html: `<p>${CANARY}</p>` });
  await done;
  const reply = a.of("capture:done")[0]!;
  assert.deepEqual(Object.keys(reply).sort(), ["ok", "ref", "type", ...CAPTURE_RESULT_KEYS].sort());
  assert.equal(JSON.stringify(a.sent).includes(CANARY), false);
});

test("capture:take: componentize booleano llega tal cual; ausente = true; otro tipo → convert sin tocar la captura", async () => {
  for (const [value, expected] of [[false, false], [true, true]] as const) {
    const h = make();
    const a = socket();
    await openAs(h, a.ws);
    const done = h.send(a.ws, take({ componentize: value }));
    await ticks();
    assert.equal(h.capture.calls[0]!.req.componentize, expected);
    h.capture.calls[0]!.release({ ...RESULT, components: 600 });
    await done;
    assert.equal(a.of("capture:done")[0]!.components, 600);
  }
  for (const bad of ["true", 1, null, { v: true }]) {
    const h = make();
    const a = socket();
    await openAs(h, a.ws);
    await h.send(a.ws, take({ componentize: bad }));
    assert.equal(h.capture.calls.length, 0, String(bad));
    const [reply] = a.of("capture:done");
    assert.equal(reply!.ok, false);
    assert.equal(reply!.code, "convert");
  }
});

test("countdown, ghost y progress solo al socket dueño y con su ref", async () => {
  const h = make();
  const a = socket();
  const b = socket();
  await openAs(h, a.ws);
  await h.send(b.ws, { type: "capture:settings", ref: "s" });
  const done = h.send(a.ws, take());
  await ticks();
  const { hooks } = h.capture.calls[0]!;
  hooks.onCountdown?.(3);
  hooks.onGhost?.({ x: 1, y: 2, w: 3, h: 4, data: "AAAA" });
  hooks.onStep?.("snapshot");
  h.capture.calls[0]!.release();
  await done;
  assert.deepEqual(a.of("capture:countdown"), [{ type: "capture:countdown", ref: "t1", seconds: 3 }]);
  assert.deepEqual(a.of("capture:ghost"), [{ type: "capture:ghost", ref: "t1", x: 1, y: 2, w: 3, h: 4, data: "AAAA" }]);
  assert.deepEqual(a.of("capture:progress"), [{ type: "capture:progress", ref: "t1", step: "snapshot" }]);
  assert.deepEqual(b.sent.map((m) => m.type), ["capture:settings"]);
});

test("region/delayMs fuera de lista: rechazo sin llamar a captureRpc", async () => {
  const h = make();
  const a = socket();
  await openAs(h, a.ws);
  await h.send(a.ws, take({ region: "element" }));
  await h.send(a.ws, take({ ref: "t2", delayMs: 1000 }));
  await h.send(a.ws, take({ ref: "t3", region: "__proto__" }));
  assert.equal(h.capture.calls.length, 0);
  const replies = a.of("capture:done");
  assert.equal(replies.length, 3);
  for (const r of replies) assert.deepEqual([r.ok, r.code, r.error], [false, "convert", CAPTURE_ERROR_MESSAGES.convert]);
});

test("take/cancel/close desde otro socket no hacen nada (close responde notOwner según la tabla, sin tocar la sesión)", async () => {
  const h = make();
  const a = socket();
  const b = socket();
  await openAs(h, a.ws);
  const done = h.send(a.ws, take());
  await ticks();
  await h.send(b.ws, take({ ref: "t1" }));
  await h.send(b.ws, { type: "capture:cancel", ref: "t1" });
  await h.send(b.ws, { type: "capture:close", ref: "c1" });
  await ticks();
  // `take` y `cancel` se ignoran en silencio; `close` responde `notOwner` (tabla de mensajes) y no toca la sesión.
  assert.deepEqual(b.sent, [{ type: "capture:closed", ref: "c1", ok: false, code: "notOwner", error: NOT_OWNER_MESSAGE }]);
  assert.equal(h.capture.calls.length, 1);
  assert.equal(h.capture.calls[0]!.hooks.signal.aborted, false);
  assert.deepEqual(h.session.calls.close, []);
  assert.equal(h.session.owner() !== null, true);
  h.capture.calls[0]!.release();
  await done;
  assert.equal(a.of("capture:done")[0]!.ok, true);
});

test("cancel con otro ref no aborta; con el suyo, done con canceled y texto fijo", async () => {
  const h = make();
  const a = socket();
  await openAs(h, a.ws);
  const done = h.send(a.ws, take());
  await ticks();
  await h.send(a.ws, { type: "capture:cancel", ref: "otro" });
  assert.equal(h.capture.calls[0]!.hooks.signal.aborted, false);
  await h.send(a.ws, { type: "capture:cancel", ref: "t1" });
  await done;
  const r = a.of("capture:done")[0]!;
  assert.deepEqual([r.ref, r.ok, r.code, r.error], ["t1", false, "canceled", CAPTURE_ERROR_MESSAGES.canceled]);
});

test("cancelar y capturar enseguida: sin busy falso ni dos take a la vez", async () => {
  const h = make();
  const a = socket();
  await openAs(h, a.ws);
  const first = h.send(a.ws, take());
  await ticks();
  await h.send(a.ws, { type: "capture:cancel", ref: "t1" });
  // Antes de que la sesión suelte la primera, llega la segunda.
  const second = h.send(a.ws, take({ ref: "t2" }));
  await first;
  await ticks();
  assert.equal(h.capture.calls.length, 2);
  assert.equal(h.capture.maxActive(), 1, "nunca dos take a la vez");
  h.capture.calls[1]!.release();
  await second;
  const replies = a.of("capture:done");
  assert.deepEqual(replies.map((r) => [r.ref, r.ok, r.code]), [["t1", false, "canceled"], ["t2", true, undefined]]);
  assert.equal(replies.some((r) => r.code === "busy"), false);
});

test("cancelar la segunda mientras espera a que termine la primera cancelada: done canceled sin llegar a captureRpc", async () => {
  const h = make();
  const a = socket();
  await openAs(h, a.ws);
  // La primera no rechaza al abortar: queda colgada hasta que la prueba la suelte.
  let finishFirst: (e: unknown) => void = () => {};
  let calls = 0;
  h.capture.capture.take = () => {
    calls++;
    return new Promise<CaptureResult>((_res, rej) => {
      finishFirst = rej;
    });
  };
  const first = h.send(a.ws, take());
  await ticks();
  await h.send(a.ws, { type: "capture:cancel", ref: "t1" });
  const second = h.send(a.ws, take({ ref: "t2" }));
  await ticks();
  // Una tercera mientras la segunda espera: busy (la segunda ya está registrada).
  await h.send(a.ws, take({ ref: "t3" }));
  await h.send(a.ws, { type: "capture:cancel", ref: "t2" });
  finishFirst(new CaptureError("canceled"));
  await first;
  await second;
  await ticks();
  const replies = a.of("capture:done");
  assert.deepEqual(replies.map((r) => [r.ref, r.ok, r.code]), [["t3", false, "busy"], ["t1", false, "canceled"], ["t2", false, "canceled"]]);
  assert.equal(replies.find((r) => r.ref === "t2")!.error, CAPTURE_ERROR_MESSAGES.canceled);
  assert.equal(calls, 1, "la segunda cancelada nunca llega a captureRpc");
  // Tras ambas, una nueva captura no responde busy.
  const fourth = h.send(a.ws, take({ ref: "t4" }));
  await ticks();
  finishFirst(new CaptureError("convert"));
  await fourth;
  assert.equal(a.of("capture:done").at(-1)!.ref, "t4");
  assert.notEqual(a.of("capture:done").at(-1)!.code, "busy");
});

test("dos take seguidos sin cancelar: el segundo responde busy", async () => {
  const h = make();
  const a = socket();
  await openAs(h, a.ws);
  const first = h.send(a.ws, take());
  await ticks();
  await h.send(a.ws, take({ ref: "t2" }));
  const busy = a.of("capture:done")[0]!;
  assert.deepEqual([busy.ref, busy.ok, busy.code, busy.error], ["t2", false, "busy", CAPTURE_ERROR_MESSAGES.busy]);
  h.capture.calls[0]!.release();
  await first;
  assert.equal(h.capture.calls.length, 1);
});

test("cerrar el socket dueño: cancela su captura y llama a release", async () => {
  const h = make();
  const a = socket();
  await openAs(h, a.ws);
  const done = h.send(a.ws, take());
  await ticks();
  const owner = h.session.owner();
  a.close();
  await done;
  await ticks();
  assert.equal(h.capture.calls[0]!.hooks.signal.aborted, true);
  assert.equal((h.capture.calls[0]!.hooks.signal.reason as CaptureError).code, "disconnected");
  assert.deepEqual(h.session.calls.release, [owner]);
  assert.equal(h.session.owner(), null);
});

test("errores con canario en su message llegan con el texto fijo", async () => {
  const s = fakeSession({ openError: new Error(`Chrome dijo ${CANARY}`) });
  const h = make({ session: s });
  const a = socket();
  await h.send(a.ws, { type: "capture:open", ref: "o1" });
  const opened = a.of("capture:opened")[0]!;
  assert.deepEqual([opened.ok, opened.code, opened.error], [false, "convert", CAPTURE_ERROR_MESSAGES.convert]);

  const h2 = make();
  const b = socket();
  await openAs(h2, b.ws);
  const done = h2.send(b.ws, take());
  await ticks();
  const err = new Error(`fallo del worker ${CANARY}`);
  h2.capture.calls[0]!.fail(err);
  await done;
  const r = b.of("capture:done")[0]!;
  assert.deepEqual([r.ok, r.code, r.error], [false, "convert", CAPTURE_ERROR_MESSAGES.convert]);

  // Un CaptureError con el message cambiado se reconstruye desde su código.
  const h3 = make();
  const c = socket();
  await openAs(h3, c.ws);
  const done3 = h3.send(c.ws, take());
  await ticks();
  const tampered = new CaptureError("batch");
  tampered.message = CANARY;
  h3.capture.calls[0]!.fail(tampered);
  await done3;
  const r3 = c.of("capture:done")[0]!;
  assert.deepEqual([r3.code, r3.error], ["batch", CAPTURE_ERROR_MESSAGES.batch]);

  for (const sock of [a, b, c]) assert.equal(JSON.stringify(sock.sent).includes(CANARY), false);
});

test("capture:open desde otro socket con dueño vivo: otherOwner con su texto", async () => {
  const h = make();
  const a = socket();
  const b = socket();
  await openAs(h, a.ws);
  await h.send(b.ws, { type: "capture:open", ref: "o2" });
  const r = b.of("capture:opened")[0]!;
  assert.deepEqual([r.ok, r.code, r.error], [false, "otherOwner", CAPTURE_ERROR_MESSAGES.otherOwner]);
});

test("capture:state (con la URL) solo al socket dueño, sin query ni fragmento", async () => {
  const h = make();
  const a = socket();
  const b = socket();
  await h.send(b.ws, { type: "capture:settings", ref: "s" });
  await openAs(h, a.ws);
  await ticks();
  const states = a.of("capture:state");
  assert.ok(states.length >= 1);
  assert.deepEqual(states.at(-1), { type: "capture:state", state: "open", url: "https://example.com/inicio" });
  h.session.emit({ state: "open", url: "https://example.com/otra" });
  for (const t of [...h.timers]) t.fn();
  assert.equal(b.of("capture:state").length, 0);
  assert.equal(JSON.stringify(a.sent).includes("secreto"), false);
});

test("capture:state agrupado a ≤ 4/s: un cambio dentro de la ventana espera al temporizador", async () => {
  let clock = 0;
  const h = make({ now: () => clock });
  const a = socket();
  await openAs(h, a.ws);
  const before = a.of("capture:state").length;
  h.session.emit({ state: "open", url: "https://example.com/a" });
  h.session.emit({ state: "open", url: "https://example.com/b" });
  assert.equal(a.of("capture:state").length, before, "nada hasta que vence la ventana");
  assert.equal(h.timers.length, 1);
  assert.equal(h.timers[0]!.ms, LIVE_CAPTURE_LIMITS.stateMinMs);
  clock = LIVE_CAPTURE_LIMITS.stateMinMs;
  h.timers.shift()!.fn();
  assert.deepEqual(a.of("capture:state").at(-1), { type: "capture:state", state: "open", url: "https://example.com/b" });
  assert.equal(a.of("capture:state").length, before + 1);
});

test("capture:clearData: otro socket con dueño vivo → otherOwner; el dueño borra", async () => {
  const h = make();
  const a = socket();
  const b = socket();
  await openAs(h, a.ws);
  await h.send(b.ws, { type: "capture:clearData", ref: "x" });
  const r = b.of("capture:cleared")[0]!;
  assert.deepEqual([r.ok, r.code, r.error], [false, "otherOwner", CAPTURE_ERROR_MESSAGES.otherOwner]);
  assert.deepEqual(h.session.calls.clearData, []);
  await h.send(a.ws, { type: "capture:clearData", ref: "y" });
  assert.equal(a.of("capture:cleared")[0]!.ok, true);
  assert.equal(h.session.calls.clearData.length, 1);
});

test("capture:saveSettings: remember no booleano → rechazo; booleano → guardado", async () => {
  const h = make();
  const a = socket();
  await h.send(a.ws, { type: "capture:saveSettings", ref: "s1", remember: "true" });
  const bad = a.of("capture:settings")[0]!;
  assert.deepEqual([bad.ok, bad.error, bad.settings], [false, CAPTURE_SETTINGS_INVALID, { remember: false, engine: "duckduckgo" }]);
  await h.send(a.ws, { type: "capture:saveSettings", ref: "s2", remember: true });
  const good = a.of("capture:settings")[1]!;
  assert.deepEqual([good.ok, good.settings], [true, { remember: true, engine: "duckduckgo" }]);
});

test("messages.ts: sin captura, cada capture:* con respuesta responde disabled; con ella, delega", async () => {
  const base = {
    hub: {} as EditorHub,
    rpc: {} as Rpc,
    store: {} as DocStore,
    agents: {} as AgentRunner,
    launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"],
  };
  const off = createEditorMessageHandler(base);
  const a = socket();
  for (const type of ["capture:open", "capture:close", "capture:take", "capture:cancel", "capture:settings", "capture:saveSettings", "capture:clearData"]) {
    await off(a.ws, { type, ref: type } as unknown as EditorMessage);
  }
  assert.deepEqual(a.sent.map((m) => m.type), ["capture:opened", "capture:closed", "capture:done", "capture:settings", "capture:settings", "capture:cleared"]);
  for (const m of a.sent) assert.deepEqual([m.ok, m.code, m.error], [false, "disabled", CAPTURE_ERROR_MESSAGES.disabled]);

  const h = make();
  const on = createEditorMessageHandler({ ...base, capture: h.handler });
  const b = socket();
  await on(b.ws, { type: "capture:open", ref: "o" } as unknown as EditorMessage);
  assert.equal(b.of("capture:opened")[0]!.ok, true);
  assert.equal(h.session.calls.open.length, 1);
});

test("reenvío durante y después de la toma, y recuperación tras perder el ACK", async () => {
  let now = 0;
  const target = { docId: "doc-activo", pageId: "pagina-1" };
  const h = make({ now: () => now, target });
  const a = socket(), b = socket();
  await openAs(h, a.ws);
  const operationId = "738fb8af-f813-491c-b01f-87adc7cf094e";
  const once = h.send(a.ws, take({ operationId, operationSeq: 1 }));
  const duplicate = h.send(a.ws, take({ operationId, ref: "t2" }));
  const receipt = a.of("capture:receipt")[0]!.receipt;
  assert.match(String(receipt), /^[a-f0-9]{32}$/);
  assert.equal(h.capture.calls.length, 1);
  h.capture.calls[0]!.release();
  await Promise.all([once, duplicate]);
  await h.send(a.ws, take({ operationId, ref: "t3" }));
  assert.deepEqual(a.of("capture:done").map(m => m.id), ["c1", "c1", "c1"]);
  await h.send(b.ws, { type: "capture:recover", ref: "r", operationId, receipt });
  assert.equal(b.of("capture:done").at(-1)?.unknown, true);
  a.close();
  await ticks();
  const recover = (token: unknown) => h.send(b.ws, { type: "capture:recover", ref: "r", receipt: token, operationId });
  await recover("incorrecto");
  assert.equal(b.of("capture:done").at(-1)?.unknown, true);
  target.pageId = "p2";
  await recover(receipt);
  assert.equal(b.of("capture:done").at(-1)?.unknown, true);
  target.pageId = "pagina-1";
  await recover(receipt);
  assert.equal(b.of("capture:done").at(-1)?.id, "c1");
  now += 5 * 60_000;
  await recover(receipt);
  assert.equal(b.of("capture:done").at(-1)?.unknown, true);
  assert.equal(h.capture.calls.length, 1);
});

test("el destino esperado se valida al admitir y al confirmar", async () => {
  const target = { docId: "d", pageId: "p" };
  const h = make({ target }), a = socket();
  await openAs(h, a.ws);
  await h.send(a.ws, take({ expectedDocId: "otro" }));
  assert.equal(h.capture.calls.length, 0);
  const pending = h.send(a.ws, take({ expectedDocId: "d", expectedPageId: "p" }));
  target.pageId = "otra";
  const call = h.capture.calls[0]!;
  assert.throws(() => call.hooks.assertCurrent!(), CaptureError);
  call.fail(new CaptureError("canceled"));
  await pending;
});

test("un reenvío tardío tras caducar el recibo nunca vuelve a insertar", async () => {
  let now = 0;
  const h = make({ now: () => now }), a = socket();
  await openAs(h, a.ws);
  const msg = take({ operationId: "5d6cc13b-a603-44bc-818d-25c14560b280", operationSeq: 1 });
  const once = h.send(a.ws, msg);
  h.capture.calls[0]!.release();
  await once;
  now += 5 * 60_000;
  await h.send(a.ws, msg);
  assert.equal(a.of("capture:done").at(-1)?.unknown, true);
  assert.equal(h.capture.calls.length, 1);
});

const PARTIAL_COVERAGE = {
  reasons: ["panes"], start: 0, end: 800, extent: 800, steps: 0, pendingImages: 0, missingImages: 0,
  panes: [{ w: 400, h: 800, extent: 2400 }],
} satisfies PageCoverage;

async function proposePage(h: ReturnType<typeof make>, a: ReturnType<typeof socket>, accept: CapturePagePartial["accept"]) {
  const sending = h.send(a.ws, take({ region: "page", prepareOffscreen: true }));
  assert.equal(h.timers.some(t => t.ms === PAGE_PROCESS_MS), true);
  const call = h.capture.calls.at(-1)!;
  assert.equal(call.req.prepareOffscreen, true);
  call.fail(new CapturePagePartial(PARTIAL_COVERAGE, [42], accept));
  await sending;
  const done = a.of("capture:done").at(-1)!;
  assert.equal(done.ok, true);
  assert.equal(done.id, undefined);
  const p = done.proposal as PageProposal;
  assert.match(p.id, /^[0-9a-f]{32}$/);
  assert.equal(p.decisionMs, PAGE_DECISION_MS);
  assert.deepEqual(p.coverage, PARTIAL_COVERAGE);
  assert.equal(h.timers.some(t => t.ms === PAGE_PROCESS_MS), false);
  return p;
}

test("propuesta parcial: el plazo de decisión es independiente, solo el dueño confirma y se consume una vez", async () => {
  let now = 0, committed = 0;
  const h = make({ now: () => now }), a = socket(), b = socket();
  await openAs(h, a.ws);
  const p = await proposePage(h, a, async hooks => {
    assert.equal(h.timers.some(t => t.ms === PAGE_COMMIT_MS), true);
    hooks.assertCurrent!();
    committed++;
    return RESULT;
  });
  const msg = { type: "capture:decide", id: p.id, accept: true, ref: "decide" };
  now = PAGE_PROCESS_MS + 1000;
  await h.send(b.ws, msg);
  assert.equal(b.of("capture:done").at(-1)?.ok, false);
  assert.equal(committed, 0);
  await h.send(a.ws, msg);
  assert.equal(a.of("capture:done").at(-1)?.id, RESULT.id);
  await h.send(a.ws, msg);
  assert.equal(a.of("capture:done").at(-1)?.code, "stale");
  assert.equal(committed, 1);
  assert.equal(h.capture.calls.length, 1, "aceptar no vuelve a abrir la página");
});

test("propuesta parcial: expiración, cambio de destino y desconexión descartan la escritura", async () => {
  for (const action of ["expire", "target", "close"] as const) {
    let now = 0;
    const target = { docId: "doc-activo", pageId: "pagina-1" };
    const h = make({ now: () => now, target }), a = socket();
    await openAs(h, a.ws);
    const p = await proposePage(h, a, async () => assert.fail("se ejecutó una decisión obsoleta"));
    if (action === "expire") {
      now = PAGE_DECISION_MS;
      h.timers.find(t => t.ms === PAGE_DECISION_MS)!.fn();
    } else if (action === "target") target.pageId = "otra";
    else a.close();
    await h.send(a.ws, { type: "capture:decide", id: p.id, accept: true, ref: "dead" });
    // La propuesta ya no existe (el editor recibió proposalClosed): la decisión tardía es «stale», nunca «canceled».
    assert.equal(a.of("capture:done").at(-1)?.code, "stale");
    assert.equal(a.of("capture:proposalClosed").at(-1)?.id, p.id);
    assert.equal(a.of("capture:proposalClosed").at(-1)?.reason, action === "expire" ? "expired" : "stale");
    assert.equal(h.timers.some(t => t.ms === PAGE_DECISION_MS), false);
  }
});

test("elegir un panel usa solo el identificador registrado y consume la propuesta anterior", async () => {
  const h = make(), a = socket();
  await openAs(h, a.ws);
  const p = await proposePage(h, a, async () => assert.fail("cambiar de panel no acepta la propuesta"));
  const chosen = h.send(a.ws, take({ region: "page", proposalId: p.id, pane: 0, paneId: 999 }));
  assert.equal(h.capture.calls.at(-1)?.req.paneId, 42);
  h.capture.calls.at(-1)!.release();
  await chosen;
  assert.equal(a.of("capture:done").at(-1)?.ok, true);
  await h.send(a.ws, { type: "capture:decide", id: p.id, accept: true, ref: "stale" });
  assert.equal(a.of("capture:done").at(-1)?.code, "stale");
});

test("aceptar con el plazo vencido y la propuesta aún registrada responde «timeout» y la cierra como «expired»", async () => {
  let now = 0;
  const h = make({ now: () => now }), a = socket();
  await openAs(h, a.ws);
  const p = await proposePage(h, a, async () => assert.fail("se ejecutó una decisión caducada"));
  now = PAGE_DECISION_MS + 1;
  await h.send(a.ws, { type: "capture:decide", id: p.id, accept: true, ref: "late" });
  const done = a.of("capture:done").at(-1)!;
  assert.deepEqual([done.ok, done.code], [false, "timeout"]);
  assert.equal(a.of("capture:proposalClosed").at(-1)?.reason, "expired");
});

test("rechazar la propuesta es «canceled» (la pide la persona) y no se empuja proposalClosed", async () => {
  const h = make(), a = socket();
  await openAs(h, a.ws);
  const p = await proposePage(h, a, async () => assert.fail("rechazar no importa"));
  await h.send(a.ws, { type: "capture:decide", id: p.id, accept: false, ref: "no" });
  assert.equal(a.of("capture:done").at(-1)?.code, "canceled");
  assert.equal(a.of("capture:proposalClosed").length, 0);
});

test("el plazo de procesamiento de página entera responde «timeout», no «canceled»", async () => {
  const h = make(), a = socket();
  await openAs(h, a.ws);
  const sending = h.send(a.ws, take({ region: "page" }));
  h.timers.find(t => t.ms === PAGE_PROCESS_MS)!.fn();
  // La capa de abajo solo ve el abort y responde canceled: el mensaje decide por la razón del aborto.
  h.capture.calls.at(-1)!.fail(new CaptureError("canceled"));
  await sending;
  const done = a.of("capture:done").at(-1)!;
  assert.deepEqual([done.ok, done.code, done.error], [false, "timeout", CAPTURE_ERROR_MESSAGES.timeout]);
});

test("una cancelación que no pidió la persona (vista, destino) responde «stale»", async () => {
  const h = make(), a = socket();
  await openAs(h, a.ws);
  const sending = h.send(a.ws, take({ region: "page" }));
  h.capture.calls.at(-1)!.fail(new CaptureError("canceled"));
  await sending;
  assert.equal(a.of("capture:done").at(-1)?.code, "stale");
});

test("#15: una toma sin documento o página esperados se rechaza; nunca se toma el activo por defecto", async () => {
  const h = make(), a = socket();
  await openAs(h, a.ws);
  for (const [i, extra] of [{ expectedDocId: undefined, expectedPageId: undefined }, { expectedPageId: undefined }, { expectedDocId: undefined }, { expectedPageId: 3 }].entries()) {
    await h.send(a.ws, take({ ref: `s${i}`, ...extra }));
    assert.equal(a.of("capture:done").at(-1)?.ok, false, JSON.stringify(extra));
  }
  assert.equal(h.capture.calls.length, 0);
});
