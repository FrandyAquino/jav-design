import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type * as Electron from "electron";
import {
  CAPTURE_NET_LIMITS,
  type CaptureNetContext,
  type CaptureNetListener,
  type CaptureRequestDetails,
  decideRequest,
  installCaptureNet,
} from "../../desktop/captureNet.ts";
import {
  type CaptureContents,
  type CaptureSession,
  type CaptureViewElectron,
  type CaptureViewInstance,
  type CaptureViewOptions,
  type CaptureViewState,
  type CaptureWindow,
  clearCaptureData,
  createCaptureView,
} from "../../desktop/captureView.ts";
import {
  boundsFrom,
  CAPTURE_PARTITION,
  capturePartition,
  capturePreferences,
  detachedByDevtools,
  navigationDecision,
  openDecision,
  openerOrigins,
  stateUrl,
  type CaptureNavContext,
} from "../../desktop/captureViewPolicy.ts";
import type { LocalRequest } from "../../desktop/localFolder.ts";
import type { LiveContext } from "../../src/core/web/livePolicy.ts";

// Comprobación de tipos (no corre): las clases reales de Electron encajan en las formas estructurales inyectadas, así
// F4-T5 las pasa tal cual, sin conversiones.
export const _electronFits = (e: { WebContentsView: typeof Electron.WebContentsView; session: typeof Electron.session }, w: Electron.BrowserWindow) => {
  const deps: CaptureViewElectron<Electron.WebContentsView, Electron.Session> = e;
  const win: CaptureWindow<Electron.WebContentsView> = w;
  const contents: CaptureContents = w.webContents;
  return [deps, win, contents] as const;
};

const REAL_PORT = 4871;
const EDITOR = `http://127.0.0.1:${REAL_PORT}`;
const TOKEN = "f".repeat(48);
const live = (): LiveContext => ({ javPorts: new Set([4573, 4574, 5173]), ownIps: () => new Set(["8.8.4.4"]) });
const navCtx = (over: Partial<CaptureNavContext> = {}): CaptureNavContext => ({ live: live(), editorOrigin: EDITOR, folderToken: TOKEN, ...over });

// ── Partes puras ──────────────────────────────────────────────────────────────────────────────────────────────

test("preferencias exactas: sandbox, aislada, sin Node ni preload", () => {
  const p = capturePreferences();
  assert.deepEqual(
    { ...p },
    {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false,
      webviewTag: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      spellcheck: false,
      navigateOnDragDrop: false,
      safeDialogs: true,
    },
  );
  assert.ok(!("preload" in p) && !("partition" in p) && !("session" in p));
  assert.ok(Object.isFrozen(p));
});

test("partición: persistente solo con «Recordar sesiones»; si no, en memoria y nueva", () => {
  assert.equal(capturePartition(true), CAPTURE_PARTITION);
  assert.equal(CAPTURE_PARTITION, "persist:jav-capture");
  const a = capturePartition(false);
  const b = capturePartition(false);
  assert.match(a, /^jav-capture-[0-9a-f]{32}$/);
  assert.notEqual(a, b);
  assert.ok(!a.startsWith("persist:"));
});

test("boundsFrom: recorta a la ventana, enteros, ≥ 0; vacío o fuera → oculta", () => {
  const content = { width: 1200, height: 800 };
  assert.deepEqual(boundsFrom({ x: 10, y: 20, w: 300, h: 200 }, content), { x: 10, y: 20, width: 300, height: 200 });
  assert.deepEqual(boundsFrom({ x: -50, y: -10, w: 300, h: 200 }, content), { x: 0, y: 0, width: 250, height: 190 });
  assert.deepEqual(boundsFrom({ x: 1000, y: 700, w: 500, h: 500 }, content), { x: 1000, y: 700, width: 200, height: 100 });
  assert.deepEqual(boundsFrom({ x: 10.4, y: 10.6, w: 99.7, h: 50.2 }, content), { x: 10, y: 11, width: 100, height: 50 });
  assert.deepEqual(boundsFrom({ x: 10, y: 10, w: 100, h: 100 }, content, 1.5), { x: 15, y: 15, width: 150, height: 150 });
  assert.equal(boundsFrom({ x: 0, y: 0, w: 0, h: 0 }, content), null);
  assert.equal(boundsFrom({ x: 10, y: 10, w: 100, h: 0 }, content), null);
  assert.equal(boundsFrom({ x: 1300, y: 10, w: 100, h: 100 }, content), null);
  assert.equal(boundsFrom({ x: Number.NaN, y: 0, w: 100, h: 100 }, content), null);
  assert.equal(boundsFrom({ x: 0, y: 0, w: Infinity, h: 100 }, content), null);
  assert.equal(boundsFrom({ x: 0, y: 0, w: 100, h: 100 }, content, 0), null);
  for (const b of [boundsFrom({ x: 3.3, y: 4.7, w: 10.1, h: 20.9 }, content, 1.25)!]) {
    for (const v of Object.values(b)) assert.ok(Number.isInteger(v) && v >= 0);
  }
});

test("navigationDecision: corta lo que nunca pasa y deja a captureNet el resto", () => {
  const allow = { allow: true };
  const jav = { allow: false, reason: "jav" };
  const other = { allow: false, reason: "other" };
  const cases: Array<[string, unknown]> = [
    ["http://localhost:3000/", allow],
    ["https://ejemplo.com/", allow], // nombre: lo resuelve captureNet
    [`${EDITOR}/`, jav],
    [`${EDITOR}/?view=editor`, jav],
    ["http://127.0.0.1:4573/", jav],
    ["http://localhost:5173/", jav],
    ["http://169.254.169.254/latest", other],
    ["file:///etc/passwd", other],
    ["javascript:alert(1)", other],
    ["data:text/html,hola", other],
    ["chrome://settings", other],
    ["mailto:a@b.c", other],
    ["about:blank", allow],
    ["about:config", other],
    [`jav-local://${TOKEN}/index.html`, allow],
    [`jav-local://${TOKEN.toUpperCase()}/x.html`, allow],
    ["jav-local://otro-token/index.html", other],
    ["blob:http://localhost:3000/abc", allow],
    [`blob:${EDITOR}/abc`, jav],
    ["blob:file:///x", other],
    ["", other],
  ];
  for (const [url, want] of cases) assert.deepEqual(navigationDecision(url, navCtx()), want, url);
  assert.deepEqual(navigationDecision("jav-local://x/", navCtx({ folderToken: null })), other);
  // La persona (initiator null) puede ir a la red privada; un puerto de Jav nunca.
  assert.deepEqual(navigationDecision("http://192.168.1.10:8080/", navCtx(), null), allow);
  assert.deepEqual(navigationDecision("http://192.168.1.10:4573/", navCtx(), null), jav);
});

test("openerOrigins: sin repetidos; ilegible, vacío o demasiados → opaco", () => {
  assert.deepEqual(openerOrigins(() => ["http://localhost:3000", "http://localhost:3000", "null"]), ["http://localhost:3000", "null"]);
  assert.deepEqual(openerOrigins(() => []), ["null"]);
  assert.deepEqual(
    openerOrigins(() => {
      throw new Error("marco destruido");
    }),
    ["null"],
  );
  const many = Array.from({ length: CAPTURE_NET_LIMITS.maxOpeners + 1 }, (_, i) => `http://h${i}.test`);
  assert.deepEqual(openerOrigins(() => many), ["null"]);
  assert.deepEqual(openerOrigins(() => ["x".repeat(3000)]), ["null"]);
});

test("openDecision: window.open se carga en la misma vista solo si puede pasar", () => {
  const loop = ["http://localhost:3000"];
  const d = (url: string, openers: readonly string[], extra: { hasPostBody?: boolean } = {}) => openDecision({ url, openers, ...extra }, navCtx());
  assert.deepEqual(d("http://localhost:3001/x#frag", loop), { action: "load", url: "http://localhost:3001/x" });
  assert.deepEqual(d("https://ejemplo.com/", ["https://otra.com"]), { action: "load", url: "https://ejemplo.com/" });
  // Abierta por una página pública (o por un marco público dentro de una local): sin escalada.
  assert.deepEqual(d("http://localhost:3001/", ["https://93.184.216.34"]), { action: "block", reason: "other" });
  assert.deepEqual(d("http://localhost:3001/", ["http://localhost:3000", "https://93.184.216.34"]), { action: "block", reason: "other" });
  assert.deepEqual(d("http://localhost:3001/", ["null"]), { action: "block", reason: "other" });
  assert.deepEqual(d("http://localhost:3001/", []), { action: "block", reason: "other" });
  // Un nombre del que abre no se resuelve aquí: lo decide captureNet con DNS.
  assert.deepEqual(d("http://localhost:3001/", ["http://dev.test:3000"]), { action: "load", url: "http://localhost:3001/" });
  assert.deepEqual(d("http://127.0.0.1:4573/", loop), { action: "block", reason: "jav" });
  assert.deepEqual(d(`${EDITOR}/`, loop), { action: "block", reason: "jav" });
  assert.deepEqual(d(`jav-local://${TOKEN}/b.html`, [`jav-local://${TOKEN}`]), { action: "load", url: `jav-local://${TOKEN}/b.html` });
  assert.deepEqual(d("jav-local://otro/b.html", [`jav-local://${TOKEN}`]), { action: "block", reason: "other" });
  for (const url of ["about:blank", "", "javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "mailto:a@b.c"]) {
    assert.deepEqual(d(url, loop), { action: "ignore" }, url);
  }
  assert.deepEqual(d("https://ejemplo.com/", loop, { hasPostBody: true }), { action: "ignore" });
});

test("detachedByDevtools y stateUrl", () => {
  assert.equal(detachedByDevtools("replaced_with_devtools", false), true);
  assert.equal(detachedByDevtools("target closed", true), true);
  assert.equal(detachedByDevtools("Render process gone.", false), false);
  assert.equal(stateUrl("http://a.test/x?q=1#h"), "http://a.test/x?q=1");
  assert.equal(stateUrl(""), null);
  assert.equal(stateUrl(`http://a.test/${"x".repeat(9000)}`), null);
});

// ── captureNet: clase del documento que abre (window.open) ────────────────────────────────────────────────────

function netCtx(over: Partial<CaptureNetContext> = {}): CaptureNetContext {
  return { live: live(), editorOrigin: EDITOR, folderToken: TOKEN, userNavigation: null, addressesOf: () => null, ...over };
}
const mainNav = (url: string, over: Partial<CaptureRequestDetails> = {}): CaptureRequestDetails => ({ id: 7, url, resourceType: "mainFrame", ...over });

test("captureNet: window.open anunciado lleva la clase más estricta de los marcos que pudieron abrirlo", () => {
  const url = "http://localhost:3001/";
  const opened = (openers: string[]) => netCtx({ openedNavigation: { url, openers } });
  // Sin anuncio: pública (falla cerrado, comportamiento anterior intacto).
  assert.deepEqual(decideRequest(mainNav(url), netCtx()), { allow: false, reason: "other" });
  assert.deepEqual(decideRequest(mainNav(url), opened(["http://localhost:3000"])), { allow: true });
  assert.deepEqual(decideRequest(mainNav(url), opened(["http://localhost:3000", "https://93.184.216.34"])), { allow: false, reason: "other" });
  assert.deepEqual(decideRequest(mainNav(url), opened(["null"])), { allow: false, reason: "other" });
  assert.deepEqual(decideRequest(mainNav(url), opened([])), { allow: false, reason: "other" });
  // Privada que abre loopback: sin escalada.
  assert.deepEqual(decideRequest(mainNav(url), opened(["http://192.168.1.20"])), { allow: false, reason: "other" });
  // Un puerto de Jav nunca, aunque abra loopback.
  const jav = "http://127.0.0.1:4573/";
  assert.deepEqual(decideRequest(mainNav(jav), netCtx({ openedNavigation: { url: jav, openers: ["http://localhost:3000"] } })), { allow: false, reason: "jav" });
  // Un nombre del que abre se resuelve antes de decidir.
  const named = netCtx({ openedNavigation: { url, openers: ["http://dev.test:3000"] } });
  assert.deepEqual(decideRequest(mainNav(url), named), { resolve: "dev.test" });
  assert.deepEqual(decideRequest(mainNav(url), { ...named, addressesOf: (h) => (h === "dev.test" ? ["127.0.0.1"] : null) }), { allow: true });
  // Solo la navegación del marco principal sin iniciador y sin redirección que casa con la URL anunciada.
  const loop = opened(["http://localhost:3000"]);
  assert.deepEqual(decideRequest(mainNav("http://localhost:3002/"), loop), { allow: false, reason: "other" });
  assert.deepEqual(decideRequest(mainNav(url, { resourceType: "xhr", initiatorOrigin: "https://93.184.216.34" }), loop), { allow: false, reason: "other" });
  assert.deepEqual(decideRequest(mainNav(url), { ...loop, redirectClass: "public" }), { allow: false, reason: "other" });
  // Demasiados orígenes → opaco.
  const many = Array.from({ length: CAPTURE_NET_LIMITS.maxOpeners + 1 }, () => "http://localhost:3000");
  assert.deepEqual(decideRequest(mainNav(url), opened(many)), { allow: false, reason: "other" });
});

test("captureNet: window.open hacia la carpeta solo desde la propia carpeta", () => {
  const url = `jav-local://${TOKEN}/b.html`;
  const ctx = (openers: string[]) => netCtx({ openedNavigation: { url, openers } });
  assert.deepEqual(decideRequest(mainNav(url), ctx([`jav-local://${TOKEN}`])), { allow: true });
  assert.deepEqual(decideRequest(mainNav(url), ctx([`jav-local://${TOKEN}`, "https://93.184.216.34"])), { allow: false, reason: "other" });
  assert.deepEqual(decideRequest(mainNav(url), ctx([])), { allow: false, reason: "other" });
  assert.deepEqual(decideRequest(mainNav(url), netCtx()), { allow: false, reason: "other" });
});

class FakeNetSession {
  listener: CaptureNetListener | null = null;
  registrations = 0;
  readonly webRequest = {
    onBeforeRequest: (_filter: { urls: string[] }, listener: CaptureNetListener | null) => {
      this.registrations++;
      this.listener = listener;
    },
  };
  ask(details: CaptureRequestDetails): Promise<boolean> {
    return new Promise((resolve) => this.listener!(details, (r) => resolve(!r.cancel)));
  }
}

test("installCaptureNet: el anuncio de window.open se gasta una vez y caduca", async () => {
  let t = 1000;
  const ses = new FakeNetSession();
  const net = installCaptureNet(ses, { live: live(), editorOrigin: EDITOR }, { lookup: async () => [], now: () => t });
  try {
    const url = "http://localhost:3001/";
    net.openedNavigation(url, ["http://localhost:3000"]);
    assert.equal(await ses.ask(mainNav(url, { id: 1 })), true);
    assert.equal(await ses.ask(mainNav(url, { id: 2 })), false, "un solo uso");
    net.openedNavigation(url, ["http://localhost:3000"]);
    t += CAPTURE_NET_LIMITS.userNavMs + 1;
    assert.equal(await ses.ask(mainNav(url, { id: 3 })), false, "caducado");
    // La de la persona tiene prioridad y no gasta el anuncio de window.open.
    net.openedNavigation(url, ["https://93.184.216.34"]);
    net.userNavigation(url);
    assert.equal(await ses.ask(mainNav(url, { id: 4 })), true);
    assert.equal(await ses.ask(mainNav(url, { id: 5 })), false, "el anuncio público sigue y bloquea");
  } finally {
    net.dispose();
  }
});

// ── Vista con Electron falso ────────────────────────────────────────────────────────────────────────────────

type Listener = (...args: never[]) => void;

class Emitter {
  private readonly map = new Map<string, Set<Listener>>();
  on(event: string, listener: Listener) {
    let set = this.map.get(event);
    if (!set) this.map.set(event, (set = new Set()));
    set.add(listener);
    return this;
  }
  removeListener(event: string, listener: Listener) {
    this.map.get(event)?.delete(listener);
    return this;
  }
  count(event: string) {
    return this.map.get(event)?.size ?? 0;
  }
  emit(event: string, ...args: unknown[]) {
    for (const fn of [...(this.map.get(event) ?? [])]) (fn as (...a: unknown[]) => void)(...args);
  }
}

class FakeDebugger extends Emitter {
  attached = false;
  attaches: string[] = [];
  commands: Array<{ method: string; params?: Record<string, unknown>; sessionId?: string }> = [];
  failAttach = false;
  attach(v?: string) {
    if (this.failAttach) throw new Error("no");
    this.attaches.push(String(v));
    this.attached = true;
  }
  detach() {
    this.attached = false;
  }
  isAttached() {
    return this.attached;
  }
  sendCommand(method: string, params?: Record<string, unknown>, sessionId?: string) {
    this.commands.push({ method, params, sessionId });
    return Promise.resolve({ ok: method });
  }
}

class FakeContents extends Emitter {
  muted = false;
  setAudioMuted(muted: boolean) { this.muted = muted; }
  readonly debugger = new FakeDebugger();
  url = "";
  destroyed = false;
  devtoolsOpen = false;
  closedCalls = 0;
  loads: string[] = [];
  reloads = 0;
  frameOrigins: string[] = [];
  openHandler: ((d: { url: string; postBody?: unknown }) => { action: "deny" }) | null = null;
  entries: string[] = [];
  index = -1;
  readonly mainFrame = {
    get origin() {
      return "null";
    },
    framesInSubtree: [] as { origin: string }[],
  };
  readonly navigationHistory = {
    canGoBack: () => this.index > 0,
    canGoForward: () => this.index < this.entries.length - 1,
    goBack: () => {
      this.index--;
    },
    goForward: () => {
      this.index++;
    },
    getActiveIndex: () => this.index,
    getEntryAtIndex: (i: number) => ({ url: this.entries[i] ?? "" }),
  };
  loadURL(url: string) {
    this.loads.push(url);
    this.url = url;
    return Promise.resolve();
  }
  reload() {
    this.reloads++;
  }
  getURL() {
    return this.url;
  }
  isDestroyed() {
    return this.destroyed;
  }
  isDevToolsOpened() {
    return this.devtoolsOpen;
  }
  close() {
    this.closedCalls++;
    this.destroyed = true;
  }
  setWindowOpenHandler(handler: (d: { url: string; postBody?: unknown }) => { action: "deny" }) {
    this.openHandler = handler;
  }
  setFrames(origins: string[]) {
    this.mainFrame.framesInSubtree = origins.map((origin) => ({ origin }));
  }
}

class FakeView implements CaptureViewInstance {
  readonly webContents: FakeContents & CaptureContents;
  bounds: unknown = null;
  visible: boolean | null = null;
  constructor(readonly options: { webPreferences: Record<string, unknown> }) {
    this.webContents = new FakeContents() as FakeContents & CaptureContents;
  }
  setBounds(b: { x: number; y: number; width: number; height: number }) {
    this.bounds = b;
  }
  setVisible(v: boolean) {
    this.visible = v;
  }
}

class FakeSession extends FakeNetSession implements CaptureSession {
  readonly events = new Emitter();
  requestHandler: ((wc: unknown, permission: string, cb: (g: boolean) => void) => void) | null = null;
  checkHandler: ((wc: unknown, permission: string) => boolean) | null = null;
  cleared = 0;
  handled = new Map<string, (r: LocalRequest) => Response | Promise<Response>>();
  readonly protocol = {
    handle: (scheme: string, handler: (r: LocalRequest) => Response | Promise<Response>) => void this.handled.set(scheme, handler),
    unhandle: (scheme: string) => void this.handled.delete(scheme),
    isProtocolHandled: (scheme: string) => this.handled.has(scheme),
  };
  setPermissionRequestHandler(h: FakeSession["requestHandler"]) {
    this.requestHandler = h;
  }
  setPermissionCheckHandler(h: FakeSession["checkHandler"]) {
    this.checkHandler = h;
  }
  on(event: "will-download", listener: Listener) {
    this.events.on(event, listener);
    return this;
  }
  removeListener(event: "will-download", listener: Listener) {
    this.events.removeListener(event, listener);
    return this;
  }
  clearStorageData() {
    this.cleared++;
    return Promise.resolve();
  }
  clearCache() {
    return Promise.resolve();
  }
}

function fakeElectron() {
  const sessions = new Map<string, FakeSession>();
  const views: FakeView[] = [];
  const electron: CaptureViewElectron<FakeView, FakeSession> = {
    WebContentsView: class extends FakeView {
      constructor(options: { webPreferences: Record<string, unknown> }) {
        super(options);
        views.push(this);
      }
    },
    session: {
      fromPartition(p: string) {
        let s = sessions.get(p);
        if (!s) sessions.set(p, (s = new FakeSession()));
        return s;
      },
    },
  };
  const children = new Set<FakeView>();
  const window: CaptureWindow<FakeView> & { destroyed: boolean } = {
    destroyed: false,
    contentView: { addChildView: (v) => void children.add(v), removeChildView: (v) => void children.delete(v) },
    getContentBounds: () => ({ width: 1200, height: 800 }),
    isDestroyed() {
      return this.destroyed;
    },
  };
  return { electron, sessions, views, children, window };
}

const tick = () => new Promise((r) => setImmediate(r));

function open(remember = false, extra: Pick<CaptureViewOptions<FakeView>, "folder" | "onPointer"> = {}) {
  const f = fakeElectron();
  const states: CaptureViewState[] = [];
  const blocks: string[] = [];
  const logs: string[] = [];
  const view = createCaptureView(
    {
      window: f.window,
      remember,
      onState: (s) => states.push(s),
      live: live(),
      editorOrigin: EDITOR,
      lookup: async () => [],
      onBlock: (k) => blocks.push(k),
      log: (c) => logs.push(c),
      random: () => "r".repeat(8),
      ...extra,
    },
    f.electron,
  );
  const v = f.views[0]!;
  const ses = [...f.sessions.values()][0]!;
  return { ...f, view, v, c: v.webContents, ses, states, blocks, logs };
}

test("vista: sesión propia, preferencias sin preload y montada en la ventana", async () => {
  const t = open(false);
  assert.equal(t.view.partition, "jav-capture-rrrrrrrr");
  assert.deepEqual([...t.sessions.keys()], ["jav-capture-rrrrrrrr"]);
  assert.equal(t.v.options.webPreferences.session, t.ses);
  assert.ok(!("preload" in t.v.options.webPreferences));
  assert.equal(t.v.options.webPreferences.sandbox, true);
  assert.equal(t.v.options.webPreferences.contextIsolation, true);
  assert.equal(t.v.options.webPreferences.nodeIntegration, false);
  assert.ok(t.children.has(t.v));
  assert.equal(t.v.visible, false, "oculta hasta que llega un rectángulo");
  assert.equal(open(true).view.partition, CAPTURE_PARTITION);
  await tick();
  assert.equal(t.view.state().state, "open");
  assert.deepEqual(t.c.loads, ["about:blank"]);
  t.view.close();
});

test("vista: todo permiso denegado y descargas canceladas", async () => {
  const t = open();
  assert.ok(t.ses.requestHandler && t.ses.checkHandler, "manejadores registrados");
  for (const p of ["media", "notifications", "fullscreen", "clipboard-read", "clipboard-sanitized-write", "geolocation", "openExternal", "unknown"]) {
    const granted = await new Promise<boolean>((r) => t.ses.requestHandler!(t.c, p, r));
    assert.equal(granted, false, p);
    assert.equal(t.ses.checkHandler!(t.c, p), false, p);
  }
  let prevented = false;
  let canceled = false;
  t.ses.events.emit("will-download", { preventDefault: () => (prevented = true) }, { cancel: () => (canceled = true) });
  assert.ok(prevented && canceled);
  t.view.close();
  assert.equal(t.ses.events.count("will-download"), 0, "el oyente de descargas se quita al cerrar");
  assert.equal(t.ses.checkHandler!(null, "media"), false, "los manejadores siguen negando tras cerrar");
});

test("vista: captureNet es el único oyente de red y se quita al cerrar", async () => {
  const t = open(true);
  assert.equal(t.ses.registrations, 1);
  assert.ok(t.ses.listener);
  await tick();
  t.view.close();
  assert.equal(t.ses.listener, null);
  // La partición persistente se reutiliza en la siguiente apertura sin «ya tiene su oyente».
  const again = createCaptureView(
    { window: t.window, remember: true, onState: () => {}, live: live(), editorOrigin: EDITOR, lookup: async () => [] },
    t.electron,
  );
  assert.equal(t.ses.registrations, 3);
  again.close();
});

test("vista: depurador 1.3, foco emulado al adjuntar y reconexión tras cerrar DevTools", async () => {
  const t = open();
  await tick();
  const dbg = t.c.debugger;
  assert.deepEqual(dbg.attaches, ["1.3"]);
  assert.ok(dbg.commands.some((c) => c.method === "Emulation.setFocusEmulationEnabled" && c.params?.enabled === true));
  assert.deepEqual(await t.view.send("Page.getFrameTree"), { ok: "Page.getFrameTree" });

  // DevTools sueltan el depurador.
  t.c.devtoolsOpen = true;
  dbg.attached = false;
  dbg.emit("detach", {}, "replaced_with_devtools");
  assert.equal(t.view.state().devtools, true);
  assert.equal(t.states.at(-1)!.devtools, true);
  await assert.rejects(t.view.send("Page.getFrameTree"), /depurador/);

  // Se cierran: vuelve a adjuntarse y a emular el foco.
  dbg.commands = [];
  t.c.devtoolsOpen = false;
  t.c.emit("devtools-closed");
  assert.deepEqual(dbg.attaches, ["1.3", "1.3"]);
  assert.ok(dbg.commands.some((c) => c.method === "Emulation.setFocusEmulationEnabled"));
  assert.equal(t.view.state().devtools, false);
  assert.equal(t.view.state().state, "open");

  // Otro motivo con la vista viva: se reintenta al momento; si no puede, caída.
  dbg.attached = false;
  dbg.emit("detach", {}, "target closed");
  assert.equal(dbg.attaches.length, 3);
  dbg.attached = false;
  dbg.failAttach = true;
  dbg.emit("detach", {}, "target closed");
  assert.equal(t.view.state().state, "crashed");
  t.view.close();
});

test("vista: eventos de CDP hacia el puente y nada tras cerrar", async () => {
  const t = open();
  await tick();
  const got: unknown[] = [];
  t.view.onCdpEvent((m, p, s) => got.push([m, p, s]));
  t.c.debugger.emit("message", {}, "Page.frameNavigated", { frame: {} }, "");
  t.c.debugger.emit("message", {}, "Target.attachedToTarget", {}, "S1");
  assert.deepEqual(got, [
    ["Page.frameNavigated", { frame: {} }, undefined],
    ["Target.attachedToTarget", {}, "S1"],
  ]);
  t.view.close();
  t.c.debugger.emit("message", {}, "Page.frameNavigated", {}, "");
  assert.equal(got.length, 2);
  await assert.rejects(t.view.send("Page.enable"), /cerrada/);
});

test("vista: will-navigate y will-redirect comprobados (editor, file:, puertos de Jav)", async () => {
  const t = open();
  await tick();
  const nav = (event: "will-navigate" | "will-redirect", url: string) => {
    let prevented = false;
    t.c.emit(event, { url, isMainFrame: true, preventDefault: () => (prevented = true) });
    return prevented;
  };
  assert.equal(nav("will-navigate", `${EDITOR}/`), true);
  assert.equal(nav("will-navigate", "file:///etc/passwd"), true);
  assert.equal(nav("will-redirect", "http://localhost:4573/"), true);
  assert.equal(nav("will-navigate", "https://ejemplo.com/"), false);
  assert.equal(nav("will-redirect", "http://localhost:3000/"), false);
  assert.deepEqual(t.blocks, ["jav", "other", "jav"]);
  t.view.close();
});

test("vista: window.open nunca abre ventana; se carga en la misma vista con la clase de quien abre", async () => {
  const t = open();
  await tick();
  const listener = t.ses.listener!;
  const ask = (d: CaptureRequestDetails) => new Promise<boolean>((r) => listener(d, (res) => r(!res.cancel)));

  // Página loopback sin marcos ajenos: se carga y captureNet la deja pasar (antes, `public` → bloqueada).
  t.c.url = "http://localhost:3000/";
  t.c.setFrames(["http://localhost:3000"]);
  assert.deepEqual(t.c.openHandler!({ url: "http://localhost:3001/app#x" }), { action: "deny" });
  assert.deepEqual(t.c.loads, ["about:blank"], "la carga va fuera del manejador");
  await tick();
  assert.deepEqual(t.c.loads, ["about:blank", "http://localhost:3001/app"]);
  assert.equal(await ask({ id: 50, url: "http://localhost:3001/app", resourceType: "mainFrame" }), true);

  // Con un iframe público dentro: la comprobación previa lo corta y no se toca la página.
  t.c.setFrames(["http://localhost:3000", "https://93.184.216.34"]);
  assert.deepEqual(t.c.openHandler!({ url: "http://localhost:3002/" }), { action: "deny" });
  await tick();
  assert.equal(t.c.loads.length, 2);
  assert.deepEqual(t.blocks, ["other"]);

  // Página pública con un nombre que la previa no resuelve: carga, y captureNet la bloquea con DNS (falla cerrado).
  t.c.setFrames(["https://93.184.216.34"]);
  t.c.openHandler!({ url: "https://ejemplo.com/" });
  await tick();
  assert.equal(t.c.loads.at(-1), "https://ejemplo.com/");
  assert.equal(await ask({ id: 51, url: "https://ejemplo.com/", resourceType: "mainFrame" }), false, "lookup falso sin direcciones");

  // about:blank, formularios y otros esquemas: nada.
  for (const d of [{ url: "about:blank" }, { url: "https://a.test/", postBody: { data: [] } }, { url: "mailto:a@b.c" }]) {
    assert.deepEqual(t.c.openHandler!(d), { action: "deny" });
  }
  await tick();
  assert.equal(t.c.loads.length, 3);
  t.view.close();
});

test("vista: navegar, atrás, adelante y recargar se anuncian como de la persona", async () => {
  const t = open();
  await tick();
  const listener = t.ses.listener!;
  const ask = (url: string, id: number) => new Promise<boolean>((r) => listener({ id, url, resourceType: "mainFrame" }, (res) => r(!res.cancel)));

  assert.equal(t.view.navigate("http://localhost:3000/a"), true);
  assert.equal(t.c.loads.at(-1), "http://localhost:3000/a");
  assert.equal(await ask("http://localhost:3000/a", 60), true);
  assert.equal(t.view.navigate(`${EDITOR}/`), false);
  assert.equal(t.view.navigate("file:///etc/passwd"), false);
  assert.equal(t.view.navigate("no es una url"), false);

  t.c.url = "http://localhost:3000/a#sec";
  t.view.reload();
  assert.equal(t.c.reloads, 1);
  assert.equal(await ask("http://localhost:3000/a", 61), true, "recargar una página local no queda como pública");

  t.c.entries = ["http://localhost:3000/a", "http://localhost:3000/b"];
  t.c.index = 1;
  t.view.back();
  assert.equal(t.c.index, 0);
  assert.equal(await ask("http://localhost:3000/a", 62), true);
  t.view.forward();
  assert.equal(t.c.index, 1);
  assert.equal(await ask("http://localhost:3000/b", 63), true);
  // Sin anuncio, la misma navegación del navegador es pública (no hay escalada colada).
  assert.equal(await ask("http://localhost:3000/b", 64), false);
  t.view.close();
});

test("vista: rectángulo del editor → límites; vacío → oculta", async () => {
  const t = open();
  t.view.setRect({ x: 100, y: 50, w: 600, h: 400 });
  assert.deepEqual(t.v.bounds, { x: 100, y: 50, width: 600, height: 400 });
  assert.equal(t.v.visible, true);
  t.view.setRect({ x: 0, y: 0, w: 0, h: 0 });
  assert.equal(t.v.visible, false);
  assert.equal(t.c.muted, false, "un menú no silencia la pestaña");
  t.view.setRect({ x: 0, y: 0, w: 0, h: 0, parked: true });
  assert.equal(t.c.muted, true);
  t.view.setRect({ x: 0, y: 0, w: 0, h: 0 });
  assert.equal(t.c.muted, true, "permanece en silencio hasta que vuelva a verse");
  t.view.setRect({ x: 1100, y: 0, w: 600, h: 400 });
  assert.equal(t.c.muted, false);
  assert.deepEqual(t.v.bounds, { x: 1100, y: 0, width: 100, height: 400 });
  t.view.close();
});

test("vista: cerrar quita la vista, cierra el contenido y borra la partición en memoria", async () => {
  const t = open(false);
  await tick();
  t.view.close();
  t.view.close();
  assert.equal(t.children.has(t.v), false);
  assert.equal(t.c.closedCalls, 1);
  assert.equal(t.c.debugger.attached, false);
  assert.equal(t.ses.cleared, 1);
  assert.equal(t.states.at(-1)!.state, "closed");
  assert.equal(t.view.navigate("https://ejemplo.com/"), false);

  const p = open(true);
  await tick();
  p.view.close();
  assert.equal(p.ses.cleared, 0, "con «Recordar sesiones» no se borra al cerrar (D10)");
});

test("vista: proceso caído → crashed; contenido destruido → closed", async () => {
  const t = open();
  await tick();
  t.c.emit("render-process-gone", {}, { reason: "crashed" });
  assert.equal(t.view.state().state, "crashed");
  t.c.destroyed = true;
  t.c.emit("destroyed");
  assert.equal(t.view.state().state, "closed");
});

test("clearCaptureData vacía la partición persistente", async () => {
  const f = fakeElectron();
  await clearCaptureData(f.electron);
  assert.equal(f.sessions.get(CAPTURE_PARTITION)!.cleared, 1);
});

let dir = "";
before(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "jav-capture-view-")));
  await mkdir(join(dir, "sitio"));
  await writeFile(join(dir, "sitio", "index.html"), "<!doctype html><p>hola</p>");
});
after(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

test("vista: «Abrir carpeta» sirve jav-local con token y abre su index.html como de la persona", async () => {
  const t = open();
  await tick();
  const folder = await t.view.openFolder(join(dir, "sitio"));
  const start = `${folder.baseUrl}index.html`;
  assert.equal(t.c.loads.at(-1), start);
  assert.ok(t.ses.handled.has("jav-local"));
  const res = await t.ses.handled.get("jav-local")!({ url: start, method: "GET" });
  assert.equal(res.status, 200);
  const listener = t.ses.listener!;
  const ask = (d: CaptureRequestDetails) => new Promise<boolean>((r) => listener(d, (x) => r(!x.cancel)));
  assert.equal(await ask({ id: 70, url: start, resourceType: "mainFrame" }), true);
  // Otro token o una web que pide la carpeta: no.
  assert.equal(await ask({ id: 71, url: "jav-local://otro/index.html", resourceType: "mainFrame" }), false);
  assert.equal(await ask({ id: 72, url: start, resourceType: "image", initiatorOrigin: "https://93.184.216.34" }), false);
  t.view.close();
  assert.equal(t.ses.handled.has("jav-local"), false, "cerrar suelta la carpeta");
});

test("vista: con `folder` la abre al terminar de abrirse", async () => {
  const t = open(false, { folder: join(dir, "sitio") });
  // `registerLocalFolder` lee el disco (realpath/lstat): se espera con tope, sin depender de cuántos ticks tarda.
  const deadline = Date.now() + 5000;
  while (!t.c.loads.some((u) => u.startsWith("jav-local://")) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 5));
  assert.match(t.c.loads.at(-1)!, /^jav-local:\/\/[0-9a-f]{48}\/index\.html$/);
  t.view.close();
});

test("vista: DevTools abiertas sin soltar el depurador (Electron 44) también se anuncian al abrir y al cerrar", async () => {
  const t = open();
  await tick();
  const dbg = t.c.debugger;
  const before = t.states.length;
  // Se abren sin `detach`.
  t.c.devtoolsOpen = true;
  t.c.emit("devtools-opened");
  assert.equal(t.view.state().devtools, true);
  assert.equal(t.states.at(-1)!.devtools, true);
  // Se cierran: sigue adjunto (no se vuelve a adjuntar dos veces) y deja de estar en DevTools.
  t.c.devtoolsOpen = false;
  t.c.emit("devtools-closed");
  assert.equal(t.view.state().devtools, false);
  assert.equal(t.view.state().state, "open");
  assert.ok(t.states.length >= before + 2, "dos avisos: abrir y cerrar");
  assert.equal(dbg.attaches.length, 1);
  t.view.close();
});


test("inspección nativa: consume el clic, agrupa movimientos y permite la rueda de la página", async () => {
  const seen: unknown[] = [];
  const t = open(false, { onPointer: (...p) => seen.push(p) });
  const mouse = (type: string, x: number) => {
    let prevented = false;
    t.c.emit("before-mouse-event", { preventDefault: () => { prevented = true; } }, { type, button: "left", x, y: 31 });
    return prevented;
  };
  assert.equal(mouse("mouseDown", 5), false);
  t.view.setEscapeTrap(true, true);
  assert.equal(mouse("mouseMove", 5), true);
  assert.equal(mouse("mouseMove", 8), true);
  await new Promise(resolve => setTimeout(resolve, 35));
  assert.deepEqual(seen, [["hover", 8, 31]]);
  assert.equal(mouse("mouseWheel", 8), false);
  assert.equal(mouse("mouseWheel", 9), false);
  await new Promise(resolve => setTimeout(resolve, 35));
  assert.deepEqual(seen.slice(1), [["hover", 9, 31]]);
  assert.equal(mouse("mouseWheel", 9), false);
  assert.equal(mouse("mouseLeave", 9), true);
  await new Promise(resolve => setTimeout(resolve, 35));
  assert.deepEqual(seen.slice(2), [["leave", 0, 0]], "salir cancela el hit de rueda pendiente");
  assert.equal(mouse("mouseDown", 9), true);
  assert.equal(mouse("mouseUp", 9), true);
  assert.deepEqual(seen.at(-1), ["lock", 9, 31]);
  t.view.setEscapeTrap(false);
  assert.equal(mouse("mouseUp", 9), false);
  t.view.close();
});

test("navegación nativa distingue redirección, error HTTP principal, SPA y detención", async () => {
  const t = open();
  await tick();
  const url = "https://example.com/";
  assert.equal(t.view.navigate(url), true);
  const first = t.view.state().navigation!.generation;
  t.c.emit("did-start-navigation", { isMainFrame: true, url });
  t.c.emit("will-redirect", { isMainFrame: true, url: url + "fin", preventDefault() {} });
  t.c.emit("did-navigate", {}, url + "fin", 404);
  assert.deepEqual(t.view.state().navigation, { generation: first, phase: "failed", reason: "http", status: 404 });
  t.c.emit("did-start-navigation", { isMainFrame: true, url });
  t.c.emit("did-navigate", {}, url, 200);
  t.c.emit("did-navigate-in-page", {}, url + "#1", true);
  const route = t.view.state().navigation!;
  assert.equal(route.phase, "committed");
  assert.equal(route.generation, first + 2);
  t.c.emit("did-fail-load", {}, -105, "", url, false);
  assert.equal(t.view.state().navigation, route);
  t.view.reload();
  t.view.stop?.();
  t.c.emit("did-navigate", {}, url + "#1", 200);
  assert.equal(t.view.state().navigation!.phase, "stopped");
  t.view.close();
});
