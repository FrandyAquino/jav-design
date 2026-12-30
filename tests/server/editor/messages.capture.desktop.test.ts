// Vista integrada por el WS del editor (spec 066 · F4-T4, C9) con sesiones FALSAS: la fuente se elige por socket
// (solo el renderer nativo y con puente usa la vista integrada; el resto, Chrome con ventana), mensajes nuevos campo
// a campo y solo para el dueño, «Elemento» solo con algo elegido, `capture:picked` sin texto de la página y la fase 2
// sin cambios cuando no hay puente. Sin Electron, Chrome ni red.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import type { WebSocket } from "ws";
import { CAPTURE_EMBED_UNAVAILABLE } from "../../../src/core/editorProtocol.ts";
import { CapturePagePartial, type CaptureResult, type CaptureTakeRequest } from "../../../src/server/api/captureRpc.ts";
import {
  captureDisabledReply,
  createCaptureMessageHandler,
  DESKTOP_CAPTURE_MESSAGE_TYPES,
  type CaptureMessageDeps,
  type DesktopCaptureDeps,
} from "../../../src/server/editor/captureMessages.ts";
import { CaptureError, type CaptureView } from "../../../src/server/web/captureSource.ts";

type Sent = Record<string, unknown>;
const CANARY = "CANARIO-066-F4T4-WS";

function socket() {
  const sent: Sent[] = [];
  const emitter = new EventEmitter();
  const ws = Object.assign(emitter, { readyState: 1, OPEN: 1, send: (s: string) => sent.push(JSON.parse(s) as Sent) }) as unknown as WebSocket;
  return { ws, sent, close: () => emitter.emit("close"), of: (type: string) => sent.filter((m) => m.type === type) };
}
const tick = () => new Promise((r) => setImmediate(r));

/** Sesión falsa común (Chrome con ventana o vista integrada). */
function fakeSession(kind: "headed" | "desktop", emitOpening = false) {
  let owner: symbol | null = null;
  let view: CaptureView = { state: "closed", url: null };
  const listeners = new Set<(v: CaptureView) => void>();
  const calls: Record<string, unknown[]> = { open: [], release: [], navigate: [], nav: [], viewRect: [], pick: [], device: [], openFolder: [] };
  let available = true;
  const emit = (v: CaptureView) => {
    view = v;
    for (const fn of listeners) fn(v);
  };
  let escape: (() => void) | undefined;
  const session = {
    onTakeEscape(_who: symbol, callback: () => void) {
      escape = callback;
      return () => { if (escape === callback) escape = undefined; };
    },
    view: () => view,
    owner: () => owner,
    async open(who: symbol) {
      calls.open!.push(who);
      if (owner !== null && owner !== who) throw new CaptureError("otherOwner");
      owner = who;
      if (emitOpening) emit({ state: "opening", url: null });
      emit(kind === "desktop" ? { state: "open", url: "example.com/a", canBack: true, canForward: false, picked: false, devtools: false } : { state: "open", url: "example.com/a" });
    },
    async close(who: symbol) {
      if (owner === who) owner = null;
    },
    async release(who: symbol) {
      calls.release!.push(who);
      if (owner === who) owner = null;
    },
    async clearData() {},
    onView(fn: (v: CaptureView) => void) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    available: () => available,
    async navigate(who: symbol, url: string) {
      calls.navigate!.push({ who, url });
      return url.includes("4573") ? ({ ok: false, blocked: "jav" } as const) : ({ ok: true } as const);
    },
    nav(who: symbol, op: string) {
      calls.nav!.push(op);
    },
    viewRect(who: symbol, rect: unknown) {
      calls.viewRect!.push(rect);
    },
    async pick(who: symbol, signal: AbortSignal) {
      calls.pick!.push(who);
      if (pickHang) {
        await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
      }
      emit({ ...view, picked: true });
      // La sesión real solo deja «{etiqueta} · {w}×{h}».
      return "form · 120×31";
    },
    async pickParent(who: symbol) {
      calls.parent = calls.parent ?? [];
      calls.parent.push(who);
      return "section · 640×480";
    },
    pickedPath: () => (view.picked ? ["body", "form"] : []),
    async device(who: symbol, d: string) {
      calls.device!.push(d);
    },
    async openFolder() {
      calls.openFolder!.push(1);
      return { ok: true, label: "proyecto" };
    },
  };
  let pickHang = false;
  return { session, calls, emit, getEscape: () => escape, setAvailable: (v: boolean) => (available = v), hangPick: () => (pickHang = true) };
}

function fakeCapture() {
  const reqs: CaptureTakeRequest[] = [];
  const capture: CaptureMessageDeps["capture"] = {
    async take(_owner, req) {
      reqs.push(req);
      return { id: "c1", name: "x", components: 0 } as unknown as CaptureResult;
    },
  };
  return { capture, reqs };
}

function make(opts: { desktop?: boolean; holdTimers?: boolean; emitOpening?: boolean } = {}) {
  const headed = fakeSession("headed");
  const desk = fakeSession("desktop", opts.emitOpening);
  const headedCapture = fakeCapture();
  const deskCapture = fakeCapture();
  const natives = new Set<WebSocket>();
  const desktop: DesktopCaptureDeps | undefined =
    opts.desktop === false ? undefined : { session: desk.session, capture: deskCapture.capture, isNative: (ws) => natives.has(ws) };
  const handler = createCaptureMessageHandler({
    capture: headedCapture.capture,
    session: headed.session,
    settings: { get: () => ({ remember: false }) as never, update: async () => ({ remember: false }) as never },
    targetOf: () => ({ docId: "d", pageId: "p" }),
    setTimer: (fn) => {
      if (!opts.holdTimers) fn();
      return 0;
    },
    clearTimer: () => {},
    ...(desktop ? { desktop } : {}),
  });
  return { handler, headed, desk, headedCapture, deskCapture, natives };
}

test("la fuente se elige por socket: renderer nativo con puente → vista integrada; una pestaña del navegador → Chrome con ventana", async () => {
  const h = make();
  const native = socket();
  const tab = socket();
  h.natives.add(native.ws);
  await h.handler(native.ws, { type: "capture:open", ref: "o1" });
  assert.equal(h.desk.calls.open!.length, 1);
  assert.equal(h.headed.calls.open!.length, 0);
  assert.deepEqual(native.of("capture:opened")[0], { type: "capture:opened", ref: "o1", ok: true });
  assert.deepEqual(native.of("capture:state").at(-1), { type: "capture:state", state: "open", url: "example.com/a", source: "desktop", embedded: true, canBack: true, canForward: false, picked: false, devtools: false, loading: false, loadError: null });

  await h.handler(tab.ws, { type: "capture:open", ref: "o2" });
  assert.equal(h.headed.calls.open!.length, 1, "la pestaña de localhost:4573 nunca controla la vista integrada");
  assert.equal(h.desk.calls.open!.length, 1);
  assert.deepEqual(tab.of("capture:state").at(-1), { type: "capture:state", state: "open", url: "example.com/a", source: "headed", embedded: false, canBack: false, canForward: false, picked: false, devtools: false, loading: false, loadError: null });
  // El estado de una fuente solo va a su dueño.
  assert.ok(native.of("capture:state").every((m) => m.source === "desktop"));

  await h.handler(native.ws, { type: "capture:take", ref: "t1", expectedDocId: "d", expectedPageId: "p", region: "viewport", delayMs: 0 });
  await h.handler(tab.ws, { type: "capture:take", ref: "t2", expectedDocId: "d", expectedPageId: "p", region: "viewport", delayMs: 0 });
  assert.equal(h.deskCapture.reqs.length, 1);
  assert.equal(h.headedCapture.reqs.length, 1);
});

test("el primer estado integrado llega antes del recibo aunque el temporizador de estado no avance", async () => {
  const h = make({ holdTimers: true, emitOpening: true });
  const native = socket();
  h.natives.add(native.ws);
  for (const ref of ["primera", "segunda"]) {
    const from = native.sent.length;
    await h.handler(native.ws, { type: "capture:open", ref });
    const messages = native.sent.slice(from);
    const opened = messages.findIndex(m => m.type === "capture:opened" && m.ref === ref && m.ok);
    const docked = messages.findIndex(m => m.type === "capture:state" && m.state === "open" && m.embedded);
    assert.ok(docked >= 0 && docked < opened);
    assert.equal(messages.filter(m => m.type === "capture:state" && m.state === "open").length, 1);
    await h.handler(native.ws, { type: "capture:close", ref: "cerrar" });
  }
});

test("renderer nativo sin puente → Chrome con ventana con el aviso fijo", async () => {
  const h = make();
  const native = socket();
  h.natives.add(native.ws);
  h.desk.setAvailable(false);
  await h.handler(native.ws, { type: "capture:open", ref: "o1" });
  assert.equal(h.headed.calls.open!.length, 1);
  assert.deepEqual(native.of("capture:opened")[0], { type: "capture:opened", ref: "o1", ok: true, notice: CAPTURE_EMBED_UNAVAILABLE });
  assert.equal(CAPTURE_EMBED_UNAVAILABLE, "La vista integrada no está disponible; se usará una ventana de Chrome.");
});

test("cerrar y reabrir invalida el recibo tardío sin volver a publicar la vista anterior", async () => {
  const h = make({ holdTimers: true, emitOpening: true });
  const native = socket();
  h.natives.add(native.ws);
  const open = h.desk.session.open;
  let finish!: () => void;
  const first = new Promise<void>(resolve => { finish = resolve; });
  h.desk.session.open = async who => {
    await open(who);
    await first;
  };
  const old = h.handler(native.ws, { type: "capture:open", ref: "A" });
  await tick();
  await h.handler(native.ws, { type: "capture:close", ref: "X" });
  h.desk.session.open = open;
  await h.handler(native.ws, { type: "capture:open", ref: "B" });
  const count = native.of("capture:state").length;
  finish();
  await old;
  assert.equal(native.of("capture:state").length, count);
  assert.deepEqual(native.of("capture:opened").map(({ ref, ok }) => [ref, ok]), [["B", true], ["A", false]]);
  assert.equal(h.desk.session.view().state, "open");
});

test("sin vista integrada (sin puente en el servidor), capture:state y capture:opened son los de la fase 2", async () => {
  const h = make({ desktop: false });
  const a = socket();
  h.natives.add(a.ws);
  await h.handler(a.ws, { type: "capture:open", ref: "o1" });
  assert.deepEqual(a.of("capture:opened")[0], { type: "capture:opened", ref: "o1", ok: true });
  assert.deepEqual(a.of("capture:state").at(-1), { type: "capture:state", state: "open", url: "example.com/a" });
  await h.handler(a.ws, { type: "capture:navigate", ref: "n1", url: "https://x.es/" });
  assert.equal(a.of("capture:navigated")[0]!.ok, false);
  assert.equal(a.of("capture:navigated")[0]!.code, "notOwner");
});

test("mensajes de la vista integrada: solo el dueño; campo a campo (url, op, device), sin campos del cliente", async () => {
  const h = make();
  const native = socket();
  const tab = socket();
  h.natives.add(native.ws);
  await h.handler(tab.ws, { type: "capture:open", ref: "o0" });
  for (const msg of [{ type: "capture:navigate", ref: "n", url: "https://x.es/" }, { type: "capture:pick", ref: "p" }, { type: "capture:device", ref: "d", device: "mobile" }, { type: "capture:openFolder", ref: "f" }, { type: "capture:nav", ref: "b", op: "back" }]) {
    await h.handler(tab.ws, msg);
  }
  await h.handler(tab.ws, { type: "capture:viewRect", x: 1, y: 1, w: 1, h: 1 });
  for (const t of ["capture:navigated", "capture:picked", "capture:deviceChanged", "capture:folder"]) assert.ok(tab.of(t).every((m) => m.ok === false && m.code === "notOwner"), t);
  assert.deepEqual(Object.values(h.desk.calls).map((c) => c.length), [0, 0, 0, 0, 0, 0, 0, 0], "la pestaña no toca la vista integrada");

  await h.handler(native.ws, { type: "capture:open", ref: "o1" });
  await h.handler(native.ws, { type: "capture:navigate", ref: "n1", url: "https://x.es/", agent: "Nova", docId: "otro" });
  await h.handler(native.ws, { type: "capture:navigate", ref: "n2", url: "http://127.0.0.1:4573/" });
  await h.handler(native.ws, { type: "capture:navigate", ref: "n3", url: 42 });
  assert.deepEqual(native.of("capture:navigated").map((m) => [m.ref, m.ok, m.blocked ?? m.code ?? null]), [["n1", true, null], ["n2", false, "jav"], ["n3", false, "convert"]]);
  assert.equal(h.desk.calls.navigate!.length, 2);
  await h.handler(native.ws, { type: "capture:nav", ref: "b1", op: "back" });
  await h.handler(native.ws, { type: "capture:nav", ref: "b2", op: "eval" });
  assert.deepEqual(h.desk.calls.nav, ["back"]);
  await h.handler(native.ws, { type: "capture:device", ref: "d1", device: "tablet" });
  await h.handler(native.ws, { type: "capture:device", ref: "d2", device: "tv" });
  assert.deepEqual(h.desk.calls.device, ["tablet"]);
  assert.deepEqual(native.of("capture:deviceChanged").map((m) => m.ok), [true, false]);
  await h.handler(native.ws, { type: "capture:viewRect", ref: "r", x: 1, y: 2, w: 3, h: 4, extra: CANARY });
  assert.deepEqual(h.desk.calls.viewRect, [{ x: 1, y: 2, w: 3, h: 4 }]);
  assert.equal(native.sent.filter((m) => m.ref === "r").length, 0, "viewRect no responde");
  await h.handler(native.ws, { type: "capture:openFolder", ref: "f1" });
  assert.deepEqual(native.of("capture:folder").at(-1), { type: "capture:folder", ref: "f1", ok: true, label: "proyecto" });
});

test("«Elegir elemento»: capture:picked solo con la etiqueta; «Elemento» solo con algo elegido; cancelar con su ref", async () => {
  const h = make();
  const native = socket();
  h.natives.add(native.ws);
  await h.handler(native.ws, { type: "capture:open", ref: "o1" });
  await h.handler(native.ws, { type: "capture:take", ref: "t0", expectedDocId: "d", expectedPageId: "p", region: "element", delayMs: 0 });
  assert.equal(native.of("capture:done")[0]!.code, "convert", "sin elegir nada");
  assert.equal(h.deskCapture.reqs.length, 0);
  await h.handler(native.ws, { type: "capture:pick", ref: "p1" });
  const picked = native.of("capture:picked")[0]!;
  assert.deepEqual(picked, { type: "capture:picked", ref: "p1", ok: true, label: "form · 120×31", path: ["body", "form"] });
  assert.ok(!JSON.stringify(native.sent).includes(CANARY));
  assert.equal(native.of("capture:state").at(-1)!.picked, true);
  await h.handler(native.ws, { type: "capture:take", ref: "t1", expectedDocId: "d", expectedPageId: "p", region: "element", delayMs: 0, backendNodeId: 999 });
  assert.deepEqual(h.deskCapture.reqs, [{ region: "element", delayMs: 0, componentize: true }], "el id lo pone la sesión, no el cliente");

  // «Elemento» nunca con Chrome con ventana.
  const tab = socket();
  const h2 = make();
  await h2.handler(tab.ws, { type: "capture:open", ref: "o" });
  await h2.handler(tab.ws, { type: "capture:take", ref: "t", expectedDocId: "d", expectedPageId: "p", region: "element", delayMs: 0 });
  assert.equal(tab.of("capture:done")[0]!.code, "convert");
  assert.equal(h2.headedCapture.reqs.length, 0);

  // Cancelar una elección en curso con `capture:cancel` del mismo ref.
  h.desk.hangPick();
  const pending = h.handler(native.ws, { type: "capture:pick", ref: "p2" });
  await tick();
  await h.handler(native.ws, { type: "capture:pick", ref: "p3" });
  assert.equal(native.of("capture:picked").find((m) => m.ref === "p3")!.code, "busy");
  await h.handler(native.ws, { type: "capture:cancel", ref: "p2" });
  await pending;
  assert.deepEqual(native.of("capture:picked").find((m) => m.ref === "p2"), { type: "capture:picked", ref: "p2", ok: false, error: "Se canceló la captura.", code: "canceled" });
});

test("cerrar el socket suelta las dos fuentes; los mensajes nuevos sin captura responden `disabled`", async () => {
  const h = make();
  const native = socket();
  h.natives.add(native.ws);
  await h.handler(native.ws, { type: "capture:open", ref: "o1" });
  native.close();
  await tick();
  await tick();
  assert.equal(h.desk.calls.release!.length, 1);
  assert.equal(h.headed.calls.release!.length, 1);
  assert.equal(h.desk.session.owner(), null);

  const a = socket();
  for (const type of DESKTOP_CAPTURE_MESSAGE_TYPES) captureDisabledReply(a.ws, { type, ref: "x" });
  assert.deepEqual(a.sent.map((m) => [m.type, m.code]), [
    ["capture:navigated", "disabled"],
    ["capture:navigated", "disabled"],
    ["capture:picked", "disabled"],
    ["capture:zoomChanged", "disabled"],
    ["capture:deviceChanged", "disabled"],
    ["capture:folder", "disabled"],
  ]);
});

// ── Revisión de seguridad de la parte 1 (F4-T5) ──

test("capture:clearData borra LAS DOS fuentes (vista integrada y Chrome con ventana); si una falla, ok:false", async () => {
  const h = make();
  const log: unknown[][] = [];
  let failDesk = false;
  let failHeaded = false;
  h.headed.session.clearData = async (...args: unknown[]) => {
    log.push(["headed", ...args]);
    if (failHeaded) throw new CaptureError("convert");
  };
  h.desk.session.clearData = async (...args: unknown[]) => {
    log.push(["desktop", ...args]);
    if (failDesk) throw new Error(`fallo interno ${CANARY}`);
  };
  const native = socket();
  h.natives.add(native.ws);
  await h.handler(native.ws, { type: "capture:open", ref: "o" });
  // El dueño de la vista integrada borra: la suya con su identidad, la de Chrome sin dueño.
  await h.handler(native.ws, { type: "capture:clearData", ref: "c1" });
  assert.deepEqual(native.of("capture:cleared").at(-1), { type: "capture:cleared", ref: "c1", ok: true });
  assert.deepEqual(log.map((l) => l[0]).sort(), ["desktop", "headed"]);
  assert.equal(log.find((l) => l[0] === "headed")![1], null);
  assert.equal(typeof log.find((l) => l[0] === "desktop")![1], "symbol");

  // Falla la vista integrada: ok:false con texto fijo (nunca el mensaje interno) y aun así se intentó Chrome.
  log.length = 0;
  failDesk = true;
  await h.handler(native.ws, { type: "capture:clearData", ref: "c2" });
  const fail = native.of("capture:cleared").at(-1)!;
  assert.equal(fail.ok, false);
  assert.equal(typeof fail.error, "string");
  assert.ok(!JSON.stringify(fail).includes(CANARY));
  assert.deepEqual(log.map((l) => l[0]).sort(), ["desktop", "headed"]);

  // Falla Chrome con ventana (perfil o capture-last.json): también ok:false, y se intentó la vista integrada.
  log.length = 0;
  failDesk = false;
  failHeaded = true;
  await h.handler(native.ws, { type: "capture:clearData", ref: "c3" });
  assert.equal(native.of("capture:cleared").at(-1)!.ok, false);
  assert.deepEqual(log.map((l) => l[0]).sort(), ["desktop", "headed"]);
});

test("capture:clearData desde otro socket con un dueño vivo en cualquiera de las dos fuentes → otherOwner sin borrar nada", async () => {
  const h = make();
  const calls: string[] = [];
  h.headed.session.clearData = async () => void calls.push("headed");
  h.desk.session.clearData = async () => void calls.push("desktop");
  const native = socket();
  const tab = socket();
  h.natives.add(native.ws);
  await h.handler(native.ws, { type: "capture:open", ref: "o" });
  // La pestaña no es dueña de ninguna, pero la vista integrada tiene dueño vivo.
  await h.handler(tab.ws, { type: "capture:clearData", ref: "x" });
  assert.equal(tab.of("capture:cleared").at(-1)!.ok, false);
  assert.equal(tab.of("capture:cleared").at(-1)!.code, "otherOwner");
  assert.deepEqual(calls, []);
});

test("Escape nativo descarta la propuesta vigente y avisa al editor dueño", async () => {
  const h = make({holdTimers:true});
  const a = socket();
  h.natives.add(a.ws);
  await h.handler(a.ws, {type:"capture:open",ref:"open"});
  h.desk.emit({...h.desk.session.view(), picked:true});
  h.deskCapture.capture.take = async () => {
    throw new CapturePagePartial({reasons:["end"],start:0,end:600,extent:1000,steps:0,missingImages:0,pendingImages:0,panes:[]}, [], async () => assert.fail("se insertó una propuesta descartada"));
  };
  await h.handler(a.ws, {type:"capture:take",ref:"take", expectedDocId: "d", expectedPageId: "p",region:"page",delayMs:0});
  const proposal = a.of("capture:done").at(-1)?.proposal as {id:string};
  assert.ok(proposal?.id);
  const escape = h.desk.getEscape();
  assert.ok(escape);
  escape();
  escape();
  assert.deepEqual(a.of("capture:proposalClosed"), [{type:"capture:proposalClosed",id:proposal.id,reason:"canceled"}]);
  await h.handler(a.ws, {type:"capture:decide",ref:"late",id:proposal.id,accept:true});
  assert.equal(a.of("capture:done").at(-1)?.ok,false);
});

test("frame web (`embedded: true`): sin vista integrada responde `noEmbed` sin abrir Chrome ni soltar nada", async () => {
  // Escritorio sin puente y una pestaña del navegador: ninguno obtiene la vista integrada.
  for (const bridge of [false, true]) {
    const h = make();
    const peer = socket();
    if (!bridge) { h.natives.add(peer.ws); h.desk.setAvailable(false); }
    await h.handler(peer.ws, { type: "capture:open", ref: "o1", embedded: true });
    const opened = peer.of("capture:opened")[0]!;
    assert.equal(opened.ok, false);
    assert.equal(opened.code, "noEmbed");
    assert.equal(h.headed.calls.open!.length, 0, "no abre Chrome con ventana");
    assert.equal(h.desk.calls.open!.length, 0);
    assert.equal(h.headed.calls.release!.length + h.desk.calls.release!.length, 0);
  }
  // Con puente, la misma marca abre la vista integrada.
  const h = make();
  const native = socket();
  h.natives.add(native.ws);
  await h.handler(native.ws, { type: "capture:open", ref: "o2", embedded: true });
  assert.equal(native.of("capture:opened")[0]!.ok, true);
  assert.equal(h.desk.calls.open!.length, 1);
});

test("navegación de la vista integrada: el acuse y `capture:state` llevan su orden (`navigationId`), nada más", async () => {
  const h = make();
  const native = socket();
  h.natives.add(native.ws);
  await h.handler(native.ws, { type: "capture:open", ref: "o1" });
  (h.desk.session as { navigate: unknown }).navigate = async () => ({ ok: true, navigationId: 7 });
  await h.handler(native.ws, { type: "capture:navigate", ref: "n1", url: "https://x.es/" });
  assert.deepEqual(native.of("capture:navigated").at(-1), { type: "capture:navigated", ref: "n1", ok: true, navigationId: 7 });
  (h.desk.session as { navigate: unknown }).navigate = async () => ({ ok: true, navigationId: -3 });
  await h.handler(native.ws, { type: "capture:navigate", ref: "n2", url: "https://x.es/" });
  assert.deepEqual(native.of("capture:navigated").at(-1), { type: "capture:navigated", ref: "n2", ok: true });
  h.desk.emit({ state: "open", url: "x.es/", href: "https://x.es/", navigationId: 7, canBack: false, canForward: false, picked: false, devtools: false });
  await tick();
  const state = native.of("capture:state").at(-1)!;
  assert.equal(state.navigationId, 7);
  assert.equal(state.frameUrl, "https://x.es/");
});

test("frame web: abrirlo no restaura la última visita ni gasta la restauración del panel", async () => {
  const headed = fakeSession("headed");
  const desk = fakeSession("desktop");
  const open = desk.session.open.bind(desk.session);
  desk.session.open = async (who: symbol) => { await open(who); desk.emit({ state: "open", url: null }); };
  const peer = socket();
  const history = { list: () => [], lastVisit: () => "https://ejemplo.test/ultima", add: () => {}, clear: async () => {}, remove: async () => {} };
  const handler = createCaptureMessageHandler({
    capture: fakeCapture().capture,
    session: headed.session,
    settings: { get: () => ({ remember: true }) as never, update: async () => ({ remember: true }) as never },
    targetOf: () => ({ docId: "d", pageId: "p" }),
    desktop: { session: desk.session, capture: fakeCapture().capture, isNative: () => true, history: history as never },
  } as CaptureMessageDeps);
  await handler(peer.ws, { type: "capture:open", ref: "o1", embedded: true });
  await tick();
  assert.equal(desk.calls.navigate!.length, 0);
  await handler(peer.ws, { type: "capture:close", ref: "c1" });
  await handler(peer.ws, { type: "capture:open", ref: "o2" });
  await tick();
  assert.deepEqual(desk.calls.navigate!.map((n) => (n as { url: string }).url), ["https://ejemplo.test/ultima"]);
});
