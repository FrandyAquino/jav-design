// Navegador integrado por el WS del editor con sesiones e historial FALSOS: la búsqueda la construye el servidor con
// el buscador de los ajustes (el cliente solo manda texto), el historial es campo a campo y sin texto de la página,
// «Elemento padre» solo para el dueño y «Cerrar sesión y borrar datos» vacía también el historial. Sin Electron ni red.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { WebSocket } from "ws";
import type { CaptureHistoryEntry, CaptureSearchEngine } from "../../../src/core/web/captureSearch.ts";
import type { CaptureResult } from "../../../src/server/api/captureRpc.ts";
import {
  BROWSER_CAPTURE_MESSAGE_TYPES,
  captureDisabledReply,
  captureStateMessageFor,
  createCaptureMessageHandler,
  type CaptureMessageDeps,
} from "../../../src/server/editor/captureMessages.ts";
import { CaptureError, type CaptureView } from "../../../src/server/web/captureSource.ts";
import { createCaptureHistory, createDesktopCaptureHistory } from "../../../src/server/web/captureHistory.ts";

type Sent = Record<string, unknown>;

function socket() {
  const sent: Sent[] = [];
  const emitter = new EventEmitter();
  const ws = Object.assign(emitter, { readyState: 1, OPEN: 1, send: (s: string) => sent.push(JSON.parse(s) as Sent) }) as unknown as WebSocket;
  return { ws, sent, of: (type: string) => sent.filter((m) => m.type === type) };
}

function fakeSession(kind: "headed" | "desktop", blank = false) {
  let owner: symbol | null = null;
  let view: CaptureView = { state: "closed", url: null };
  const listeners = new Set<(v: CaptureView) => void>();
  const navigations: string[] = [];
  const parents: symbol[] = [];
  const levelsSeen: number[] = [];
  let cleared = 0;
  const emit = (v: CaptureView) => {
    view = v;
    for (const fn of listeners) fn(v);
  };
  const session = {
    view: () => view,
    owner: () => owner,
    async open(who: symbol) {
      if (owner !== null && owner !== who) throw new CaptureError("otherOwner");
      owner = who;
      emit(blank ? { state: "open", url: null } : { state: "open", url: "example.com/a", href: "https://example.com/a", ...(kind === "desktop" ? { picked: true } : {}) });
    },
    async close(who: symbol) {
      if (owner === who) owner = null;
    },
    async release(who: symbol) {
      if (owner === who) owner = null;
    },
    async clearData() {
      cleared += 1;
    },
    onView(fn: (v: CaptureView) => void) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    available: () => true,
    async navigate(_who: symbol, url: string) {
      navigations.push(url);
      return { ok: true } as const;
    },
    nav() {},
    viewRect() {},
    async pick() {
      return "div · 1×1";
    },
    async pickParent(who: symbol, levels = 1) {
      parents.push(who);
      levelsSeen.push(levels);
      return "section · 640×480";
    },
    pickedPath: () => ["body", "main", "section"],
    async device() {},
    async openFolder() {
      return { ok: false };
    },
  };
  return { session, navigations, parents, levelsSeen, emit, cleared: () => cleared };
}

function fakeHistory() {
  const visits: unknown[] = [];
  const searches: unknown[] = [];
  let entries: CaptureHistoryEntry[] = [{ id: "0123456789abcdef", kind: "search", text: "hola", at: 1 }];
  const history: NonNullable<CaptureMessageDeps["history"]> = {
    list: () => entries,
    addVisit: (u) => void visits.push(u),
    addSearch: (q) => void searches.push(q),
    remove(id) {
      entries = entries.filter((e) => e.id !== id);
      return entries;
    },
    clear() {
      entries = [];
    },
  };
  return { history, visits, searches, entries: () => entries };
}

function make(engine: CaptureSearchEngine = "duckduckgo", opts: {
  history?: NonNullable<CaptureMessageDeps["desktop"]>["history"];
  blank?: boolean;
  discardParked?: () => void;
} = {}) {
  const headed = fakeSession("headed");
  const desk = fakeSession("desktop", opts.blank);
  const h = fakeHistory();
  const natives = new Set<WebSocket>();
  let settings = { remember: true, engine };
  const capture: CaptureMessageDeps["capture"] = { take: async () => ({ id: "c" }) as unknown as CaptureResult };
  const handler = createCaptureMessageHandler({
    capture,
    session: headed.session,
    settings: {
      get: () => settings,
      update: async (raw) => {
        settings = { ...settings, ...(raw as object) };
        return settings;
      },
    },
    history: h.history,
    targetOf: () => ({ docId: "d", pageId: "p" }),
    setTimer: (fn) => {
      fn();
      return 0;
    },
    clearTimer: () => {},
    desktop: { session: Object.assign(desk.session, { discardParked: opts.discardParked }), history: opts.history, capture, isNative: (ws) => natives.has(ws) },
  });
  return { handler, headed, desk, h, natives, settings: () => settings };
}

async function openNative(m: ReturnType<typeof make>) {
  const s = socket();
  m.natives.add(s.ws);
  await m.handler(s.ws, { type: "capture:open", ref: "o" });
  return s;
}

test("capture:search: el servidor construye la URL con el buscador de los ajustes; el cliente no puede mandar URL ni buscador", async () => {
  const m = make("bing");
  const s = await openNative(m);
  await m.handler(s.ws, { type: "capture:search", ref: "s1", query: "  recetas\nde pan ", url: "https://evil.example/", engine: "google", agent: "Nova" });
  assert.deepEqual(m.desk.navigations, ["https://www.bing.com/search?q=recetas+de+pan"]);
  assert.deepEqual(s.of("capture:navigated").at(-1), { type: "capture:navigated", ref: "s1", ok: true });
  assert.deepEqual(m.h.searches, ["recetas de pan"]);
  // Texto vacío, no-cadena u objetos: rechazo sin navegar ni guardar.
  for (const query of ["", "  \n", 42, { toString: () => "x" }, null]) await m.handler(s.ws, { type: "capture:search", ref: "s2", query });
  assert.equal(m.desk.navigations.length, 1);
  assert.ok(s.of("capture:navigated").slice(1).every((r) => r.ok === false && r.code === "convert"));
});

test("capture:search y capture:parent solo para el dueño de la vista integrada (no una pestaña ni Chrome con ventana)", async () => {
  const m = make();
  const tab = socket();
  await m.handler(tab.ws, { type: "capture:open", ref: "o" });
  await m.handler(tab.ws, { type: "capture:search", ref: "s", query: "hola" });
  await m.handler(tab.ws, { type: "capture:parent", ref: "p" });
  assert.deepEqual(tab.of("capture:navigated").map((r) => r.code), ["notOwner"]);
  assert.deepEqual(tab.of("capture:picked").map((r) => r.code), ["notOwner"]);
  assert.equal(m.desk.navigations.length, 0);
  assert.equal(m.desk.parents.length, 0);
  assert.deepEqual(m.h.searches, []);
});

test("capture:parent: responde con la etiqueta de la sesión (sin texto de la página)", async () => {
  const m = make();
  const s = await openNative(m);
  await m.handler(s.ws, { type: "capture:parent", ref: "p1", backendNodeId: 7 });
  assert.deepEqual(s.of("capture:picked").at(-1), { type: "capture:picked", ref: "p1", ok: true, label: "section · 640×480", path: ["body", "main", "section"] });
  assert.equal(m.desk.parents.length, 1);
  assert.deepEqual(m.desk.levelsSeen, [1], "sin `levels`, un nivel");
});

test("capture:parent con `levels`: entero de 1 a `pathDepth`; cualquier otra cosa se rechaza sin tocar la sesión", async () => {
  const m = make();
  const s = await openNative(m);
  await m.handler(s.ws, { type: "capture:parent", ref: "p1", levels: 3 });
  assert.equal(s.of("capture:picked").at(-1)!.ok, true);
  assert.deepEqual(m.desk.levelsSeen, [3]);
  for (const levels of [0, -1, 1.5, 33, "2", null, Number.NaN]) {
    await m.handler(s.ws, { type: "capture:parent", ref: "bad", levels });
    assert.equal(s.of("capture:picked").at(-1)!.ok, false, String(levels));
  }
  assert.deepEqual(m.desk.levelsSeen, [3], "ningún `levels` inválido llega a la sesión");
});

test("historial: visitas desde el estado de la vista (origen + ruta) y nunca `href` hacia el editor", async () => {
  const m = make();
  const s = await openNative(m);
  assert.deepEqual(m.h.visits, ["https://example.com/a"]);
  for (const st of s.of("capture:state")) assert.equal("href" in st, false);
  assert.equal("href" in captureStateMessageFor({ state: "open", url: "e.com/", href: "https://e.com/" }, "desktop"), false);
});

test("capture:history y capture:historyDelete: cualquier socket del editor; id con forma exacta", async () => {
  const m = make();
  const a = socket();
  await m.handler(a.ws, { type: "capture:history", ref: "h1" });
  assert.deepEqual(a.of("capture:history").at(-1), { type: "capture:history", ref: "h1", ok: true, entries: m.h.entries() });
  for (const id of ["../x", "ZZZZZZZZ", 42, "", "0123"]) await m.handler(a.ws, { type: "capture:historyDelete", ref: "d", id });
  assert.ok(a.of("capture:history").slice(1).every((r) => r.ok === false && r.code === "convert"));
  assert.equal(m.h.entries().length, 1);
  await m.handler(a.ws, { type: "capture:historyDelete", ref: "d3", all: true });
  assert.deepEqual(a.of("capture:history").at(-1), { type: "capture:history", ref: "d3", ok: true, entries: [] });
});

function profileHistory() {
  const history = createCaptureHistory();
  const tracking: boolean[] = [];
  let writes = 0;
  return {
    ...history, tracking, writes: () => writes,
    lastVisit: () => history.list().find(e => e.kind === "visit")?.text ?? null,
    async setRemember(remember: boolean) { tracking.push(remember); },
    async flush() { writes++; },
  };
}

test("un servidor nuevo recupera las búsquedas enviadas, sin repetirlas ni guardar el enlace de acceso", async t => {
  const dir = await mkdtemp(join(tmpdir(), "jav-history-ws-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const history = await createDesktopCaptureHistory(dir, true);
  const initial = make("duckduckgo", { history, blank: true });
  const s = await openNative(initial);
  await initial.handler(s.ws, { type: "capture:search", ref: "buscar", query: "  diseño de paneles  " });
  const page = (href: string) => initial.desk.emit({ state: "open", url: new URL(href).host, href });
  page("https://fixture.authkit.app/");
  page("https://demo.example/auth/callback");
  page("https://demo.example/resumen");
  await initial.handler(s.ws, { type: "capture:close", ref: "cerrar" });
  await history.flush();

  const next = make("duckduckgo", { history: await createDesktopCaptureHistory(dir, true), blank: true });
  const reopened = await openNative(next);
  assert.deepEqual(next.desk.navigations, ["https://demo.example/resumen"]);
  await next.handler(reopened.ws, { type: "capture:history", ref: "listar" });
  const entries = reopened.of("capture:history").at(-1)!.entries as CaptureHistoryEntry[];
  assert.deepEqual(entries.map(entry => entry.text), ["https://demo.example/resumen", "diseño de paneles"]);
  await next.handler(reopened.ws, { type: "capture:historyDelete", all: true, ref: "borrar" });
  assert.deepEqual((await createDesktopCaptureHistory(dir, true)).list(), []);
});

test("el destino filtrado de la vista no hace que se restaure una visita anterior", async t => {
  const dir = await mkdtemp(join(tmpdir(), "jav-history-filtered-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const history = await createDesktopCaptureHistory(dir, true);
  const m = make("google", { history });
  await openNative(m);
  assert.equal(history.lastVisit(), "https://example.com/a");
  m.desk.emit({ state: "open", url: "example.com/auth", href: null, loading: true });
  assert.equal(history.lastVisit(), "https://example.com/a");
  m.desk.emit({ state: "open", url: "example.com/auth", href: null, loading: false });
  await history.flush();
  assert.equal((await createDesktopCaptureHistory(dir, true)).lastVisit(), null);
});

test("la reserva a Chrome externo desde Electron no mezcla perfiles ni sustituye la última visita", async () => {
  const history = profileHistory();
  history.addVisit("https://demo.example/anterior");
  const m = make("google", { history });
  m.desk.session.available = () => false;
  const native = await openNative(m);
  assert.deepEqual(m.h.visits, ["https://example.com/a"]);
  assert.equal(history.lastVisit(), "https://demo.example/anterior");
  await m.handler(native.ws, { type: "capture:history", ref: "web" });
  assert.deepEqual(native.of("capture:history")[0]?.entries, m.h.entries());
});

test("el historial nativo se aísla de las pestañas y solo restaura una vez al abrir el panel vacío", async () => {
  const history = profileHistory();
  history.addVisit("https://demo.example/cuenta");
  const m = make("google", { history, blank: true });
  const tab = socket();
  await m.handler(tab.ws, { type: "capture:history", ref: "web" });
  assert.deepEqual(tab.of("capture:history")[0]?.entries, m.h.entries());
  await m.handler(tab.ws, { type: "capture:historyDelete", all: true, ref: "web" });
  assert.equal(history.list().length, 1);
  assert.equal(m.desk.navigations.length, 0);
  const s = await openNative(m);
  assert.deepEqual(m.desk.navigations, ["https://demo.example/cuenta"]);
  await m.handler(s.ws, { type: "capture:close", ref: "c" });
  await m.handler(s.ws, { type: "capture:open", ref: "o2" });
  assert.equal(m.desk.navigations.length, 1);
  await m.handler(s.ws, { type: "capture:search", ref: "s", query: "tipografía" });
  assert.equal(history.list()[0]?.text, "tipografía");
  assert.deepEqual(m.h.searches, []);
  await m.handler(s.ws, { type: "capture:historyDelete", id: history.list()[0]!.id, ref: "borrar" });
  assert.equal(history.writes(), 1);
  assert.deepEqual(history.list().map(e => e.kind), ["visit"]);
  await m.handler(s.ws, { type: "capture:clearData", ref: "todo" });
  assert.equal(history.writes(), 2);
  assert.deepEqual(history.list(), []);
});

test("no se reemplaza una página viva ni se guardan visitas de una pestaña temporal al activar Recordar", async () => {
  const history = profileHistory();
  history.addVisit("https://demo.example/anterior");
  let discarded = 0;
  const m = make("bing", { history, discardParked: () => discarded++ });
  const s = await openNative(m);
  assert.deepEqual(m.desk.navigations, []);
  await m.handler(s.ws, { type: "capture:close", ref: "c" });
  await m.handler(s.ws, { type: "capture:saveSettings", remember: false, ref: "no" });
  assert.equal(discarded, 1);
  await m.handler(s.ws, { type: "capture:open", ref: "temporal" });
  await m.handler(s.ws, { type: "capture:saveSettings", remember: true, ref: "sí" });
  assert.deepEqual(history.tracking, [false, true]);
  m.desk.emit({ state: "open", url: "ejemplo.test/oculto", href: "https://ejemplo.test/oculto" });
  await m.handler(s.ws, { type: "capture:search", ref: "s", query: "temporal" });
  assert.ok(history.list().every(e => !/oculto|temporal/.test(e.text)));
});

test("un fallo al borrar el historial no se comunica como éxito", async () => {
  const history = profileHistory();
  history.flush = async () => { throw new Error("ruta privada"); };
  const m = make("google", { history });
  const s = await openNative(m);
  for (const type of ["capture:historyDelete", "capture:clearData"]) {
    await m.handler(s.ws, { type, all: true, ref: "fallo" });
    assert.equal(s.sent.at(-1)?.ok, false);
    assert.doesNotMatch(JSON.stringify(s.sent), /ruta privada/);
  }
});

test("«Cerrar sesión y borrar datos» vacía también el historial", async () => {
  const m = make();
  const s = await openNative(m);
  await m.handler(s.ws, { type: "capture:clearData", ref: "c" });
  assert.deepEqual(s.of("capture:cleared").at(-1), { type: "capture:cleared", ref: "c", ok: true });
  assert.deepEqual(m.h.entries(), []);
});

test("ajustes: el buscador va y viene campo a campo; valores fuera de la lista se rechazan sin guardar", async () => {
  const m = make();
  const a = socket();
  await m.handler(a.ws, { type: "capture:settings", ref: "g" });
  assert.deepEqual((a.of("capture:settings").at(-1) as { settings: unknown }).settings, { remember: true, engine: "duckduckgo" });
  await m.handler(a.ws, { type: "capture:saveSettings", ref: "s1", engine: "brave" });
  assert.deepEqual((a.of("capture:settings").at(-1) as { settings: unknown }).settings, { remember: true, engine: "brave" });
  for (const bad of [{ engine: "https://evil.example/?q=" }, { engine: "__proto__" }, { remember: "no" }, {}]) {
    await m.handler(a.ws, { type: "capture:saveSettings", ref: "s2", ...bad });
    assert.equal(a.of("capture:settings").at(-1)!.ok, false, JSON.stringify(bad));
  }
  assert.equal(m.settings().engine, "brave");
});

test("sin captura (JAV_WEB_IMPORT=0): los mensajes nuevos responden `disabled` con su tipo", () => {
  for (const type of BROWSER_CAPTURE_MESSAGE_TYPES) {
    const s = socket();
    captureDisabledReply(s.ws, { type, ref: "r" });
    assert.equal(s.sent.length, 1, type);
    assert.equal(s.sent[0]!.code, "disabled");
  }
});

test("revisión: la misma página no se vuelve a registrar al cambiar otro campo del estado (elegir, cargar)", async () => {
  const m = make();
  const s = await openNative(m);
  assert.deepEqual(m.h.visits, ["https://example.com/a"]);
  m.desk.emit({ state: "open", url: "example.com/a", href: "https://example.com/a", picked: true, loading: true });
  m.desk.emit({ state: "open", url: "example.com/a", href: "https://example.com/a", picked: false });
  assert.deepEqual(m.h.visits, ["https://example.com/a"]);
  m.desk.emit({ state: "open", url: "example.com/b", href: "https://example.com/b" });
  m.desk.emit({ state: "closed", url: null });
  m.desk.emit({ state: "open", url: "example.com/b", href: "https://example.com/b" });
  assert.deepEqual(m.h.visits, ["https://example.com/a", "https://example.com/b", "https://example.com/b"]);
  void s;
});
