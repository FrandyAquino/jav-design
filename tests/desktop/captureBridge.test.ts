// Cliente del puente de captura del proceso principal (spec 066 · F4-T5, D13, C9) con socket, IPC, vista y depurador
// FALSOS: ninguna orden antes de autenticarse, token nuevo por intento (también tras un corte), lista blanca y mundo
// aislado aplicados también aquí, respuesta cruda en binario con su id, `bounds` agrupados por fotograma, eventos de
// la lista blanca, «Cerrar sesión y borrar datos» con confirmación, entorno del hijo sin token y esquema `jav-local`
// con sus privilegios exactos. Sin Electron, Chrome ni red.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  bridgeUrl,
  type BridgeSocketHandlers,
  type BridgeView,
  CAPTURE_BRIDGE_LIMITS,
  CAPTURE_SCHEMES,
  CAPTURE_TOKEN_ENV,
  type CaptureBridgeDeps,
  captureSchemes,
  captureTokenIpc,
  childServerEnv,
  createCaptureBridge,
  folderLabel,
  newCaptureToken,
} from "../../desktop/captureBridge.ts";
import { type CaptureClearSession, type CaptureViewState, clearCaptureData } from "../../desktop/captureView.ts";
import { CAPTURE_PARTITION } from "../../desktop/captureViewPolicy.ts";
import { captureTokenMessage, isCaptureToken } from "../../src/server/desktopIpc.ts";
import { DESKTOP_CAPTURE_TOKEN_HEADER, DESKTOP_MAIN_SESSION } from "../../src/server/web/desktopBridge.ts";

const CANARY = "CANARIO-066-F4T5";
const tick = () => new Promise((r) => setImmediate(r));
const flush = async () => {
  for (let i = 0; i < 5; i++) await tick();
};

type Sent = string | Uint8Array;

/** Socket falso: guarda lo enviado; la prueba decide cuándo se abre, qué llega y cuándo se corta. */
function fakeConnector() {
  const attempts: { url: string; headers: Record<string, string>; handlers: BridgeSocketHandlers; sent: Sent[]; closed: boolean }[] = [];
  const connect: CaptureBridgeDeps["connect"] = (url, headers, handlers) => {
    const a = { url, headers, handlers, sent: [] as Sent[], closed: false };
    attempts.push(a);
    return {
      send: (d) => void a.sent.push(d),
      close: () => {
        a.closed = true;
      },
    };
  };
  const last = () => attempts.at(-1)!;
  const texts = (i = attempts.length - 1) => attempts[i]!.sent.filter((s): s is string => typeof s === "string").map((s) => JSON.parse(s) as Record<string, unknown>);
  const binaries = (i = attempts.length - 1) => attempts[i]!.sent.filter((s): s is Uint8Array => typeof s !== "string");
  const deliver = (msg: unknown, i = attempts.length - 1) => attempts[i]!.handlers.message(Buffer.from(JSON.stringify(msg)), false);
  return { connect, attempts, last, texts, binaries, deliver };
}

/** Vista falsa con un depurador falso detrás (`send`). */
function fakeView(answer: (method: string, params: Record<string, unknown>, sessionId?: string) => unknown = () => ({})) {
  let state: CaptureViewState = { state: "open", url: "https://example.com/", canBack: false, canForward: false, devtools: false, loading: false, loadError: null };
  const cdp: { method: string; params: Record<string, unknown>; sessionId?: string }[] = [];
  const rects: unknown[] = [];
  const folders: string[] = [];
  const traps: boolean[] = [];
  const listeners = new Set<(method: string, params: unknown, sessionId?: string) => void>();
  let onState: (s: CaptureViewState) => void = () => {};
  let closed = 0;
  const view: BridgeView = {
    state: () => state,
    navigate: () => true,
    back() {},
    forward() {},
    reload() {},
    setRect: (r) => void rects.push(r),
    openFolder: async (root) => void folders.push(root),
    async send(method, params = {}, sessionId) {
      cdp.push({ method, params, ...(sessionId !== undefined ? { sessionId } : {}) });
      return answer(method, params, sessionId);
    },
    onCdpEvent(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    setEscapeTrap: (on) => void traps.push(on),
    close: () => {
      closed += 1;
      state = { ...state, state: "closed", url: null };
    },
  };
  return {
    view,
    cdp,
    rects,
    folders,
    traps,
    closed: () => closed,
    event: (method: string, params: unknown, sessionId?: string) => {
      for (const fn of [...listeners]) fn(method, params, sessionId);
    },
    setState: (patch: Partial<CaptureViewState>) => {
      state = { ...state, ...patch };
      onState(state);
    },
    bind: (fn: (s: CaptureViewState) => void) => (onState = fn),
  };
}

/** Temporizadores manuales y reloj controlado. */
function fakeTimers() {
  let t = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let next = 1;
  return {
    setTimer: (fn: () => void, ms: number) => {
      const id = next++;
      timers.set(id, { at: t + ms, fn });
      return id;
    },
    clearTimer: (id: unknown) => void timers.delete(id as number),
    now: () => t,
    advance(ms: number) {
      t += ms;
      for (const [id, x] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
        if (x.at > t) continue;
        timers.delete(id);
        x.fn();
      }
    },
    pending: () => timers.size,
  };
}

function make(opts: { answer?: Parameters<typeof fakeView>[0]; ipc?: () => boolean; clear?: () => Promise<void>; folder?: () => Promise<string | null>; url?: () => string | null } = {}) {
  const net = fakeConnector();
  const v = fakeView(opts.answer);
  const timers = fakeTimers();
  const ipc: string[] = [];
  const logs: string[] = [];
  const created: { remember: boolean }[] = [];
  let escape: () => void = () => {};
  let pointer: (phase: "hover" | "lock" | "leave", x: number, y: number) => void = () => {};
  const bridge = createCaptureBridge({
    url: opts.url ?? (() => bridgeUrl(4910)),
    sendToken: (token) => {
      ipc.push(token);
      return opts.ipc ? opts.ipc() : true;
    },
    connect: net.connect,
    createView: ({ remember, onState, onEscape, onPointer }) => {
      created.push({ remember });
      v.bind(onState);
      escape = onEscape;
      pointer = onPointer;
      return v.view;
    },
    remember: async () => false,
    chooseFolder: opts.folder ?? (async () => "/Users/ana/sitios/proyecto"),
    clearData: opts.clear ?? (async () => {}),
    log: (c) => logs.push(c),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    now: timers.now,
  });
  /** Conecta, autentica (el servidor abre) y abre la vista. */
  const ready = async () => {
    bridge.start();
    net.last().handlers.open();
    net.deliver({ t: "view", op: "open" });
    await flush();
  };
  return { bridge, net, v, timers, ipc, logs, created, ready, pointer: (phase: "hover" | "lock" | "leave") => pointer(phase,5,6), escape: () => escape() };
}

const cmd = (id: number, method: string, params: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ t: "cmd", id, method, params, ...extra });
const resOf = (net: ReturnType<typeof fakeConnector>, id: number) => net.texts().find((m) => m.t === "res" && m.id === id);

// ── Token, conexión y autenticación ─────────────────────────────────────────────────────────────────────────

test("token: nuevo por intento, entregado por IPC antes de conectar y en la cabecera; ninguna orden antes de autenticarse", async () => {
  const { bridge, net, v, ipc } = make();
  bridge.start();
  assert.equal(net.attempts.length, 1);
  assert.equal(ipc.length, 1, "un token por intento, por IPC");
  assert.ok(isCaptureToken(ipc[0]), "32 bytes en base64url");
  assert.equal(net.last().headers[DESKTOP_CAPTURE_TOKEN_HEADER], ipc[0]);
  assert.equal(net.last().url, "ws://127.0.0.1:4910/desktop-capture");
  // Antes de `open` (token aún sin aceptar por el servidor) no se ejecuta nada ni se contesta.
  net.deliver({ t: "view", op: "open" });
  net.deliver(cmd(1, "Page.enable"));
  await flush();
  assert.equal(v.cdp.length, 0);
  assert.equal(net.last().sent.length, 0);
  assert.equal(bridge.connected(), false);
  net.last().handlers.open();
  assert.equal(bridge.connected(), true);
  bridge.stop();
});

test("sin canal IPC o sin servidor propio no hay puente: no se conecta", () => {
  const noIpc = make({ ipc: () => false });
  noIpc.bridge.start();
  assert.equal(noIpc.net.attempts.length, 0, "IPC cerrado: sin conexión");
  noIpc.bridge.stop();
  const foreign = make({ url: () => null });
  foreign.bridge.start();
  assert.equal(foreign.net.attempts.length, 0, "servidor reutilizado: ni token ni puente");
  assert.equal(foreign.ipc.length, 0);
  foreign.bridge.stop();
});

test("reconexión tras un corte con un token NUEVO (nunca el anterior); el corte cierra la vista", async () => {
  const { bridge, net, v, ipc, timers, ready } = make();
  await ready();
  assert.equal(v.closed(), 0);
  net.last().handlers.close();
  assert.equal(v.closed(), 1, "sin puente no hay quien controle la vista (D13)");
  assert.equal(bridge.connected(), false);
  timers.advance(CAPTURE_BRIDGE_LIMITS.retryMinMs);
  assert.equal(net.attempts.length, 2);
  assert.equal(ipc.length, 2);
  assert.notEqual(ipc[1], ipc[0]);
  assert.equal(net.attempts[1]!.headers[DESKTOP_CAPTURE_TOKEN_HEADER], ipc[1]);
  // Un rechazo (401) antes de abrir: otro intento, otro token; la espera crece.
  net.last().handlers.close();
  timers.advance(CAPTURE_BRIDGE_LIMITS.retryMinMs);
  assert.equal(net.attempts.length, 2, "espera exponencial");
  timers.advance(CAPTURE_BRIDGE_LIMITS.retryMinMs);
  assert.equal(net.attempts.length, 3);
  assert.equal(new Set(ipc).size, 3, "todos distintos");
  // Lo que llega por un socket viejo no hace nada.
  net.deliver(cmd(9, "Page.enable"), 0);
  await flush();
  assert.equal(v.cdp.length, 0);
  bridge.stop();
  assert.equal(timers.pending(), 0, "parar no deja reintentos");
});

// ── Lista blanca y mundo aislado (también en el escritorio) ─────────────────────────────────────────────────

test("lista blanca: un método fuera de la lista nunca llega al depurador y el error es un texto fijo", async () => {
  const { bridge, net, v, ready } = make();
  await ready();
  for (const [id, method] of [[1, "Runtime.compileScript"], [2, "Page.navigate"], [3, "Network.getCookies"], [4, "Browser.close"], [5, "Target.createTarget"], [6, "Storage.getCookies"]] as const) {
    net.deliver(cmd(id, method));
  }
  net.deliver(cmd(7, "Page.enable"));
  await flush();
  assert.deepEqual(v.cdp.map((c) => c.method), ["Page.enable"]);
  for (let id = 1; id <= 6; id++) assert.equal(resOf(net, id)!.error, "método no permitido");
  assert.deepEqual(resOf(net, 7), { t: "res", id: 7, result: {} });
  bridge.stop();
});

test("mundo aislado: evaluate/resolveNode/callFunctionOn solo en el mundo que creó el puente o sobre sus objetos", async () => {
  const answer = (method: string) => {
    if (method === "Page.createIsolatedWorld") return { executionContextId: 77 };
    if (method === "DOM.resolveNode") return { object: { objectId: "obj-propio" } };
    if (method === "Runtime.evaluate") return { result: { type: "number", value: 1 } };
    return {};
  };
  const { bridge, net, v, ready } = make({ answer });
  await ready();
  // Mundo principal (contexto 1), sin contexto, `uniqueContextId` u objeto ajeno → rechazo sin llegar al depurador.
  net.deliver(cmd(1, "Runtime.evaluate", { expression: "document.cookie", contextId: 1 }));
  net.deliver(cmd(2, "Runtime.evaluate", { expression: "1" }));
  net.deliver(cmd(3, "Runtime.evaluate", { expression: "1", uniqueContextId: "x" }));
  net.deliver(cmd(4, "DOM.resolveNode", { backendNodeId: 5, executionContextId: 1 }));
  net.deliver(cmd(5, "Runtime.callFunctionOn", { functionDeclaration: "function(){}", objectId: "ajeno" }));
  net.deliver(cmd(6, "Page.createIsolatedWorld", { frameId: "F1", grantUniveralAccess: true }));
  await flush();
  assert.equal(v.cdp.length, 0);
  for (let id = 1; id <= 6; id++) assert.equal(typeof resOf(net, id)!.error, "string", `orden ${id} rechazada`);
  // El puente crea su mundo: entonces sí.
  net.deliver(cmd(10, "Page.createIsolatedWorld", { frameId: "F1", worldName: "jav-capture" }));
  await flush();
  net.deliver(cmd(11, "Runtime.evaluate", { expression: "1", contextId: 77 }));
  net.deliver(cmd(12, "DOM.resolveNode", { backendNodeId: 5, executionContextId: 77, objectGroup: "g" }));
  await flush();
  net.deliver(cmd(13, "Runtime.callFunctionOn", { functionDeclaration: "function(){}", objectId: "obj-propio" }));
  await flush();
  assert.deepEqual(v.cdp.map((c) => c.method), ["Page.createIsolatedWorld", "Runtime.evaluate", "DOM.resolveNode", "Runtime.callFunctionOn"]);
  // Navegar el marco principal invalida el mundo: lo mismo vuelve a rechazarse.
  v.event("Page.frameNavigated", { frame: { id: "F1", url: "https://example.com/otra" } });
  net.deliver(cmd(14, "Runtime.evaluate", { expression: "1", contextId: 77 }));
  await flush();
  assert.equal(resOf(net, 14)!.error, "fuera del mundo aislado");
  assert.equal(v.cdp.length, 4);
  bridge.stop();
});

test("errores de CDP: nunca el texto del depurador (puede llevar texto de la página), siempre uno fijo", async () => {
  const { bridge, net, ready } = make({
    answer: () => {
      throw new Error(`Uncaught ${CANARY}`);
    },
  });
  await ready();
  net.deliver(cmd(1, "Page.getFrameTree"));
  await flush();
  assert.deepEqual(resOf(net, 1), { t: "res", id: 1, error: "comando CDP fallido" });
  assert.ok(!JSON.stringify(net.last().sent.map(String)).includes(CANARY));
  bridge.stop();
});

test("sesiones: el documento principal va sin sessionId; un OOPIF con el suyo; el alias o uno mal formado → error", async () => {
  const { bridge, net, v, ready } = make();
  await ready();
  net.deliver(cmd(1, "Page.enable"));
  net.deliver(cmd(2, "Page.enable", {}, { sessionId: "OOPIF-1" }));
  net.deliver(cmd(3, "Page.enable", {}, { sessionId: DESKTOP_MAIN_SESSION }));
  net.deliver(cmd(4, "Page.enable", {}, { sessionId: "con espacio" }));
  await flush();
  assert.deepEqual(v.cdp, [{ method: "Page.enable", params: {} }, { method: "Page.enable", params: {}, sessionId: "OOPIF-1" }]);
  assert.equal(resOf(net, 3)!.error, "sesión inválida");
  assert.equal(resOf(net, 4)!.error, "sesión inválida");
  bridge.stop();
});

// ── Respuesta cruda ─────────────────────────────────────────────────────────────────────────────────────────

test("raw: marco binario [id u32 BE][JSON del result], serializado aquí; demasiado grande → error de texto", async () => {
  const big = { strings: ["x".repeat(64)], documents: [] };
  const { bridge, net, ready } = make({ answer: (m) => (m === "DOMSnapshot.captureSnapshot" ? big : {}) });
  await ready();
  net.deliver(cmd(0x01020304, "DOMSnapshot.captureSnapshot", { computedStyles: [] }, { raw: true }));
  await flush();
  const [frame] = net.binaries();
  assert.ok(frame, "llega en binario");
  const buf = Buffer.from(frame);
  assert.equal(buf.readUInt32BE(0), 0x01020304);
  assert.deepEqual(JSON.parse(buf.subarray(4).toString("utf8")), big);
  assert.equal(resOf(net, 0x01020304), undefined, "sin respuesta de texto");
  bridge.stop();

  const huge = make({ answer: () => ({ data: "y".repeat(CAPTURE_BRIDGE_LIMITS.rawBytes) }) });
  await huge.ready();
  huge.net.deliver(cmd(5, "Page.captureScreenshot", {}, { raw: true }));
  await flush();
  assert.equal(huge.net.binaries().length, 0);
  assert.equal(resOf(huge.net, 5)!.error, "respuesta demasiado grande");
  huge.bridge.stop();
});

// ── Vista ───────────────────────────────────────────────────────────────────────────────────────────────────

test("bounds: como mucho uno por fotograma y gana el último; con la vista cerrada no se aplica", async () => {
  const { bridge, net, v, timers, ready } = make();
  await ready();
  const rect = (x: number) => ({ t: "view", op: "bounds", rect: { x, y: 0, w: 100, h: 100 } });
  net.deliver(rect(1));
  await flush();
  assert.deepEqual(v.rects, [{ x: 1, y: 0, w: 100, h: 100 }], "el primero, al momento");
  net.deliver(rect(2));
  net.deliver(rect(3));
  net.deliver(rect(4));
  await flush();
  assert.equal(v.rects.length, 1, "agrupados");
  timers.advance(CAPTURE_BRIDGE_LIMITS.frameMs);
  assert.deepEqual(v.rects.at(-1), { x: 4, y: 0, w: 100, h: 100 });
  assert.equal(v.rects.length, 2);
  // Formas inválidas: se descartan.
  timers.advance(CAPTURE_BRIDGE_LIMITS.frameMs);
  net.deliver({ t: "view", op: "bounds", rect: { x: -1, y: 0, w: 1, h: 1 } });
  net.deliver({ t: "view", op: "bounds", rect: { x: "1", y: 0, w: 1, h: 1 } });
  await flush();
  assert.equal(v.rects.length, 2);
  bridge.stop();
});

test("la partición se fija en la apertura y el cierre envía la indicación de silencio", async () => {
  const { bridge, net, v, created } = make();
  bridge.start();
  net.last().handlers.open();
  net.deliver({ t: "view", op: "open", remember: true });
  await flush();
  assert.deepEqual(created, [{ remember: true }]);
  net.deliver({ t: "view", op: "bounds", rect: { x: 0, y: 0, w: 0, h: 0 }, parked: true });
  await flush();
  assert.deepEqual(v.rects.at(-1), { x: 0, y: 0, w: 0, h: 0, parked: true });
  bridge.stop();
});

test("vista: se crea con «Recordar sesiones» de los ajustes, sube su estado y solo los eventos de la lista blanca", async () => {
  const { bridge, net, v, created, ready } = make();
  await ready();
  assert.deepEqual(created, [{ remember: false }]);
  const states = net.texts().filter((m) => m.t === "view");
  assert.deepEqual(states.at(-1), { t: "view", nativePointer: true, state: "open", url: "https://example.com/", canBack: false, canForward: false, devtools: false, loading: false, loadError: null });
  v.event("Network.responseReceived", { requestId: "1" });
  v.event("Runtime.consoleAPICalled", { args: [{ value: CANARY }] });
  v.event("Network.webSocketFrameReceived", { response: { payloadData: CANARY } });
  v.event("Target.attachedToTarget", { sessionId: "S1" }, "S0");
  await flush();
  const evts = net.texts().filter((m) => m.t === "evt");
  assert.deepEqual(evts, [
    { t: "evt", method: "Network.responseReceived", params: { requestId: "1" } },
    { t: "evt", method: "Target.attachedToTarget", params: { sessionId: "S1" }, sessionId: "S0" },
  ]);
  assert.ok(!JSON.stringify(net.texts()).includes(CANARY));
  // DevTools abiertas: el estado sube y los mundos del puente se olvidan (al volver hay que crear otro).
  v.setState({ devtools: true });
  assert.equal(net.texts().filter((m) => m.t === "view").at(-1)!.devtools, true);
  // `close` cierra la vista y sube `closed` (lo manda la vista real; aquí la falsa no avisa sola).
  net.deliver({ t: "view", op: "close" });
  await flush();
  assert.equal(v.closed(), 1);
  bridge.stop();
});

test("«Elegir elemento»: el nodo marcado sube como `picked` (solo el id); sin `pick` previo, no", async () => {
  const { bridge, net, v, ready } = make();
  await ready();
  v.event("Overlay.inspectNodeRequested", { backendNodeId: 12 });
  await flush();
  assert.equal(net.texts().filter((m) => m.t === "picked").length, 0);
  net.deliver({ t: "view", op: "pick" });
  await flush();
  v.event("Overlay.inspectNodeRequested", { backendNodeId: 42, extra: CANARY });
  await flush();
  assert.deepEqual(net.texts().filter((m) => m.t === "picked"), [{ t: "picked", backendNodeId: 42 }]);
  bridge.stop();
});

test("«Abrir carpeta…»: diálogo + comprobación; aceptada → `jav-local` y nombre de una línea; cancelada o rechazada → ok:false", async () => {
  const { bridge, net, v, ready } = make();
  await ready();
  net.deliver({ t: "view", op: "openFolder" });
  await flush();
  assert.deepEqual(v.folders, ["/Users/ana/sitios/proyecto"]);
  assert.deepEqual(net.texts().filter((m) => m.t === "folder").at(-1), { t: "folder", ok: true, label: "proyecto" });
  bridge.stop();

  const none = make({ folder: async () => null });
  await none.ready();
  none.net.deliver({ t: "view", op: "openFolder" });
  await flush();
  assert.deepEqual(none.net.texts().filter((m) => m.t === "folder").at(-1), { t: "folder", ok: false });
  assert.equal(none.v.folders.length, 0);
  none.bridge.stop();

  assert.equal(folderLabel("/a/b/mi‮carpeta\n"), "micarpeta");
  assert.equal([...folderLabel(`/a/${"x".repeat(200)}`)].length, 60);
});

// ── «Cerrar sesión y borrar datos» ──────────────────────────────────────────────────────────────────────────

test("clearData: cierra la vista, vacía la partición y lo confirma; si falla, `cleared` con ok:false", async () => {
  let clears = 0;
  let fail = false;
  const order: string[] = [];
  const { bridge, net, v, ready } = make({
    clear: async () => {
      order.push(`borrar:${v.closed()}`);
      clears += 1;
      if (fail) throw new Error(CANARY);
    },
  });
  await ready();
  net.deliver({ t: "view", op: "clearData" });
  await flush();
  assert.deepEqual(order, ["borrar:1"], "la vista se cerró antes de borrar");
  assert.deepEqual(net.texts().filter((m) => m.t === "cleared").at(-1), { t: "cleared", ok: true });
  fail = true;
  net.deliver({ t: "view", op: "clearData" });
  await flush();
  assert.equal(clears, 2);
  assert.deepEqual(net.texts().filter((m) => m.t === "cleared").at(-1), { t: "cleared", ok: false });
  assert.ok(!JSON.stringify(net.texts()).includes(CANARY));
  bridge.stop();
});

test("clearCaptureData: vacía la partición persistente entera (almacenamiento, credenciales, cachés) y falla si algo falla", async () => {
  const calls: string[] = [];
  let failing: string | null = null;
  const step = (name: string) => async () => {
    calls.push(name);
    if (failing === name) throw new Error("fallo");
  };
  const partitions: string[] = [];
  const ses: CaptureClearSession = {
    clearStorageData: step("storage"),
    clearCache: step("cache"),
    clearAuthCache: step("auth"),
    clearCodeCaches: step("code"),
    clearHostResolverCache: step("dns"),
  };
  const electron = { session: { fromPartition: (p: string) => (partitions.push(p), ses) } };
  await clearCaptureData(electron);
  assert.deepEqual(partitions, [CAPTURE_PARTITION]);
  assert.deepEqual(calls.sort(), ["auth", "cache", "code", "dns", "storage"]);
  calls.length = 0;
  failing = "storage";
  await assert.rejects(clearCaptureData(electron));
  assert.deepEqual(calls.sort(), ["auth", "cache", "code", "dns", "storage"], "lo intenta todo aunque uno falle");
});

// ── Entorno del hijo y esquema `jav-local` ──────────────────────────────────────────────────────────────────

test("el entorno del servidor hijo nunca lleva el token; el token solo viaja en el mensaje IPC exacto", () => {
  const env = childServerEnv({ PATH: "/usr/bin", [CAPTURE_TOKEN_ENV]: "x", jav_capture_token: "y", OTHER_CAPTURE_TOKEN_2: "z" }, { JAV_PORT: "4910" });
  assert.deepEqual(env, { PATH: "/usr/bin", JAV_PORT: "4910" });
  assert.ok(!Object.keys(env).some((k) => /token/i.test(k)));
  const token = newCaptureToken();
  assert.equal(captureTokenMessage(captureTokenIpc(token)), token, "el servidor lo acepta tal cual");
  assert.deepEqual(Object.keys(captureTokenIpc(token)).sort(), ["token", "type"]);
});

test("main.ts: `jav-local` con privilegios exactos (sin CORS, CSP, fetch ni service workers) antes de `ready`; token por IPC", async () => {
  assert.deepEqual(captureSchemes(), [{ scheme: "jav-local", privileges: { standard: true, secure: true } }]);
  for (const s of CAPTURE_SCHEMES) {
    for (const bad of ["corsEnabled", "bypassCSP", "supportFetchAPI", "allowServiceWorkers", "stream", "codeCache"]) assert.ok(!(bad in s.privileges), bad);
  }
  const main = await readFile(new URL("../../desktop/main.ts", import.meta.url), "utf8");
  const register = main.indexOf("protocol.registerSchemesAsPrivileged(captureSchemes())");
  assert.ok(register > 0, "se registra");
  assert.ok(register < main.indexOf("app.whenReady()"), "antes de `ready`");
  assert.ok(main.includes("childServerEnv(process.env"), "el entorno del hijo pasa por childServerEnv");
  assert.ok(main.includes("child.send(captureTokenIpc(token))"), "el token va por el canal IPC del hijo");
  assert.ok(!/JAV_CAPTURE_TOKEN/.test(main), "ninguna variable de entorno con el token");
});

test("vista caída por su cuenta: `open` crea otra en vez de quedarse con la muerta", async () => {
  const { bridge, net, v, created, ready } = make();
  await ready();
  v.setState({ state: "crashed" });
  net.deliver({ t: "view", op: "open" });
  await flush();
  assert.equal(created.length, 2);
  assert.equal(v.closed(), 1, "la anterior se soltó");
  bridge.stop();
});

test("navegador integrado: «Elegir elemento» pone la trampa de Esc; Esc en la página sube `pickEscape` una vez y la quita", async () => {
  const { bridge, net, v, ready, escape } = make();
  await ready();
  // Sin elección en curso, Esc no sube nada.
  escape();
  await flush();
  assert.equal(net.texts().filter((m) => m.t === "pickEscape").length, 0);
  net.deliver({ t: "view", op: "pick" });
  await flush();
  assert.equal(v.traps.at(-1), true);
  escape();
  escape();
  await flush();
  assert.deepEqual(net.texts().filter((m) => m.t === "pickEscape"), [{ t: "pickEscape" }]);
  assert.equal(v.traps.at(-1), false);
  // Tras Esc, un clic tardío ya no cuenta como elección.
  v.event("Overlay.inspectNodeRequested", { backendNodeId: 9 });
  await flush();
  assert.equal(net.texts().filter((m) => m.t === "picked").length, 0);
  // `pickCancel` también la quita.
  net.deliver({ t: "view", op: "pick" });
  await flush();
  net.deliver({ t: "view", op: "pickCancel" });
  await flush();
  assert.equal(v.traps.at(-1), false);
  bridge.stop();
});

test("navegador integrado: el estado sube `loading` y `loadError` saneados (nunca otro texto)", async () => {
  const { bridge, net, v, ready } = make();
  await ready();
  v.setState({ loading: true, loadError: "offline" });
  await flush();
  const last = net.texts().filter((m) => m.t === "view").at(-1)!;
  assert.equal(last.loading, true);
  assert.equal(last.loadError, "offline");
  v.setState({ loading: false, loadError: "net::ERR_NAME_NOT_RESOLVED canario" as never });
  await flush();
  assert.equal(net.texts().filter((m) => m.t === "view").at(-1)!.loadError, null);
  bridge.stop();
});

test("la vista bloqueada mantiene la trampa, ignora movimientos y no reenvía Esc repetido", async () => {
  const { bridge, net, v, ready, escape, pointer, timers } = make();
  await ready();
  net.deliver({t:"view",op:"pick",nativePointer:true});
  await flush();
  pointer("leave");
  assert.equal(net.texts().at(-1)?.phase,"leave");
  net.deliver({t:"view",op:"pickLocked"});
  await flush();
  pointer("hover");
  pointer("lock");
  escape();
  escape();
  assert.equal(net.texts().filter(m => m.t === "pointer").length, 1);
  assert.equal(net.texts().filter(m => m.t === "pickEscape").length, 1);
  assert.equal(v.traps.at(-1),true);
  timers.advance(350);
  escape();
  assert.equal(net.texts().filter(m => m.t === "pickEscape").length, 2, "un acuse perdido permite reintentar");
  net.deliver({t:"view",op:"pickCancel"});
  await flush();
  assert.equal(v.traps.at(-1),false);
  bridge.stop();
});
