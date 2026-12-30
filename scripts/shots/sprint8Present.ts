import { deckStates } from "./sprint8Decks.ts";
import { pptxStates } from "./sprint8Pptx.ts";
import { transitionStates } from "./sprint8Transitions.ts";
/**
 * Sprint 8 · QA de Presentar (spec 036): botón dividido y menú, notas del presentador en el panel, presentar en una
 * ventana, vista del presentador con ventana del público, teclas, cámara (zoom y tour), láser, dibujo, foco, y las
 * notas escritas por agentes. Estados `present-*` de `scripts/ui-shots.ts`; sin efectos al importarlo.
 *
 * Cableado en `scripts/ui-shots.ts` (lo hace quien integra, no este módulo):
 *   import { S8_DIRTY, S8_KEEP_FOCUS, statesSprint8Present } from "./shots/sprint8Present.ts";
 *   Object.assign(STATES, statesSprint8Present({ rpc, expect, shotAs, notes, watchOps: WATCH_OPS, takeOps, port: PORT, debugPort: DEBUG_PORT, out: OUT }));
 *
 * Aislamiento: servidor, documentos y Chrome temporales de ui-shots. Cada estado crea su documento «S8 Presentar»
 * por RPC (semilla) y lo borra al terminar por WS `doc:delete`, como lo hace el editor. Todo lo que se prueba entra por
 * el DOM real con entrada de CDP (clics, teclas y puntero con activación de usuario, que `window.open` exige); las
 * lecturas del servidor (RPC) solo verifican. La ventana del público es otro target de Chrome: se conduce y se
 * captura con su propia conexión CDP. Cada comprobación que falla llama a `expect` (ui-shots sale con 1).
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "./page.ts";

export type S8Page = Page;

export interface S8Ctx {
  rpc: <T = unknown>(method: string, params: Record<string, unknown>) => Promise<T>;
  expect: (state: string, ok: boolean, message: string) => void;
  shotAs: (p: S8Page, name: string) => Promise<void>;
  notes: Record<string, string>;
  /** Registro de los mensajes `ops` del socket (`window.__javOps`), con `takeOps` para vaciarlo. */
  watchOps: string;
  takeOps: (p: S8Page) => Promise<{ intent?: string; ops: { op: string; id: string; props?: Record<string, unknown> }[] }[]>;
  port: number;
  /** Puerto de depuración de Chrome: la ventana del público es otro target en él. */
  debugPort: number;
  /** Carpeta de capturas (las de la ventana del público no pasan por `shotAs`). */
  out: string;
}

export interface S8State {
  about: string;
  run: (p: S8Page) => Promise<void>;
  after?: (p: S8Page) => Promise<void>;
  timeout?: number;
}

/** Estados que dejan un menú abierto a propósito (un blur lo cerraría). */
export const S8_KEEP_FOCUS = ["present-menu"];
/** Estados que dejan anchos de panel en `localStorage`: el siguiente parte limpio. */
export const S8_DIRTY = ["present-menu"];

const NAME = "S8 Presentar";
const META = 4;
const ALT = 1;
const fmt = (x: unknown) => JSON.stringify(x);

const KEYS = {
  Enter: ["Enter", "Enter", 13],
  Esc: ["Escape", "Escape", 27],
  Right: ["ArrowRight", "ArrowRight", 39],
  Left: ["ArrowLeft", "ArrowLeft", 37],
  End: ["End", "End", 35],
  Home: ["Home", "Home", 36],
  Plus: ["+", "Equal", 187],
  Minus: ["-", "Minus", 189],
  Help: ["?", "Slash", 191],
  Delete: ["Delete", "Delete", 46],
  Backspace: ["Backspace", "Backspace", 8],
  Tab: ["Tab", "Tab", 9],
} as const;
type KeyName = keyof typeof KEYS;
const letter = (c: string) => [c, `Key${c.toUpperCase()}`, c.toUpperCase().charCodeAt(0)] as const;
const digit = (d: string) => [d, `Digit${d}`, 48 + Number(d)] as const;

// ——— Fixture ———

interface SlideSeed {
  id: string;
  name: string;
  fill: string;
  title: string;
  sub: string;
  notes: string;
}

const LONG_NOTES = [
  "Abre con una pregunta: ¿cuántas veces has rehecho la misma pantalla para otra persona?",
  "Cuenta el caso de la semana pasada: tres versiones, cuatro revisiones, ninguna con los mismos colores.",
  "Pausa. Deja que el público lo piense antes de seguir.",
  "Primer punto: el diseño vive en un archivo, no en un chat. Cada cambio queda en el historial.",
  "Segundo punto: el agente trabaja a la vista, con su nombre, y todo se deshace con un atajo.",
  "Tercer punto: nadie espera a nadie. Dos agentes y una persona editan a la vez sin pisarse.",
  "Si preguntan por el precio, di que hoy es local y gratis; no prometas fechas.",
  "Cierra con la demostración: abre el documento de ejemplo y pide una variante de la portada.",
  "Recuerda mirar al público, no a la pantalla, mientras el agente trabaja.",
  "Si el tiempo apremia, salta directo a la demo y vuelve aquí en las preguntas.",
].join("\n\n");

const SLIDES: SlideSeed[] = [
  { id: "s8-1", name: "Portada", fill: "#0F172A", title: "Jav Design", sub: "Diseñar con tu equipo y tus agentes", notes: "Da la bienvenida.\nPresenta el tema en un minuto." },
  { id: "s8-2", name: "El problema", fill: "#1E293B", title: "Rehacer pantallas", sub: "Cada revisión parte de cero", notes: LONG_NOTES },
  { id: "s8-3", name: "La solución", fill: "#0B3B8F", title: "Un canvas compartido", sub: "Personas y agentes en el mismo archivo", notes: "Muestra el canvas y al agente trabajando a la vez." },
  { id: "s8-4", name: "Demo en vivo", fill: "#14532D", title: "Demostración", sub: "Sin notas en esta diapositiva", notes: "" },
  { id: "s8-5", name: "Cierre", fill: "#7C2D12", title: "Gracias", sub: "Preguntas y próximos pasos", notes: "Pide preguntas y comparte el enlace." },
];

const slideNode = (s: SlideSeed, i: number) => ({
  id: s.id,
  type: "frame",
  name: s.name,
  x: i * 1400,
  y: 0,
  width: 1280,
  height: 720,
  fill: s.fill,
  layout: "vertical",
  padding: 96,
  gap: 24,
  ...(s.notes ? { speakerNotes: s.notes } : {}),
  children: [
    { id: `${s.id}-t`, type: "text", text: s.title, fontSize: 84, fontWeight: 700, color: "#FFFFFF" },
    { id: `${s.id}-s`, type: "text", text: s.sub, fontSize: 36, color: "#CBD5E1" },
    { id: `${s.id}-b`, type: "rect", width: 320, height: 12, fill: "#0362F3", radius: 6 },
  ],
});

type Managed = { ok?: boolean; error?: string };
function docDelete(p: S8Page, body: Record<string, unknown>): Promise<Managed> {
  return p.eval<Managed>(`new Promise((resolve) => {
    const ws = new WebSocket(location.origin.replace(/^http/, "ws") + "/ws");
    const ref = "s8-" + Math.random().toString(36).slice(2);
    const done = (v) => { clearTimeout(timer); try { ws.close(); } catch {} resolve(v); };
    const timer = setTimeout(() => done({ ok: false, error: "sin respuesta" }), 8000);
    ws.onopen = () => ws.send(JSON.stringify({ type: "doc:delete", ref, ...${fmt(body)} }));
    ws.onmessage = (e) => { try { const m = JSON.parse(String(e.data)); if (m.type === "doc:managed" && m.ref === ref) done(m); } catch {} };
    ws.onerror = () => done({ ok: false, error: "error de WebSocket" });
  })`);
}

async function until(p: S8Page, expr: string, ms: number, what: string): Promise<void> {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await p.eval<boolean>(`!!(${expr})`).catch(() => false)) return;
    await p.wait(100);
  }
  throw new Error(`tiempo agotado esperando ${what}`);
}

// ——— Ventana del público: otro target de Chrome, con su propia conexión CDP ———

interface Tab {
  eval<T>(expr: string): Promise<T>;
  key(k: readonly [string, string, number]): Promise<void>;
  shot(file: string): Promise<void>;
  send(method: string, params?: object): Promise<Record<string, any>>;
  dispose(): void;
}

async function connectTab(wsUrl: string, out: string): Promise<Tab> {
  const ws = new WebSocket(wsUrl);
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error("no pude conectar con la ventana del público"));
  });
  let seq = 0;
  const waiting = new Map<number, (m: { result?: Record<string, any>; error?: { message: string } }) => void>();
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)!(m); waiting.delete(m.id); }
  };
  const send = (method: string, params: object = {}) =>
    new Promise<Record<string, any>>((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => (waiting.delete(id), reject(new Error(`CDP ${method}: sin respuesta de la ventana del público`))), 10_000);
      waiting.set(id, (m) => {
        clearTimeout(timer);
        if (m.error) reject(new Error(`CDP ${method}: ${m.error.message}`));
        else resolve(m.result ?? {});
      });
      ws.send(JSON.stringify({ id, method, params }));
    });
  return {
    send,
    eval: async <T,>(expr: string) => ((await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result?.value as T),
    key: async ([key, code, vk]) => {
      for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: vk });
      await new Promise((r) => setTimeout(r, 150));
    },
    shot: async (file) => {
      const r = await send("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(out, `${file}.png`), Buffer.from(String(r.data), "base64"));
    },
    dispose: () => {
      try {
        ws.close();
      } catch {
        /* ya estaba cerrada */
      }
    },
  };
}

// ——— Lectura del DOM de Presentar ———

const PRES = `document.querySelector("[data-jav-presenter]")`;
const STAGE = `document.querySelector("[data-jav-present-stage]")`;
const WORLD = `document.querySelector("[data-jav-present-world]")`;
/** Id de la diapositiva que pinta un escenario (la raíz del mundo). */
const SLIDE_ID = `document.querySelector("[data-jav-present-world] [data-jav-id]")?.getAttribute("data-jav-id") ?? ""`;
const ANNOUNCE = `${PRES}?.querySelector(":scope > p[role=status]")?.textContent ?? ""`;
const COUNTER = `([...document.querySelectorAll("[data-jav-presenter] .font-mono")].map((e) => e.textContent.trim()).find((t) => /^\\d+ \\/ \\d+$/.test(t)) ?? "")`;
const NOTES_PANE = `document.querySelector("[data-jav-presenter-notes]")`;
const TOOLS = `document.querySelector('[data-jav-present-tools]')`;
/** `window.open` es propiedad propia de `window`: se guarda para restaurarlo (borrarlo lo dejaría sin definir). */
const BLOCK_OPEN = `(window.__s8Open ??= window.open, window.open = () => null, true)`;
const UNBLOCK_OPEN = `(window.__s8Open && (window.open = window.__s8Open), true)`;
const toolOn = (label: string) => `(document.querySelector('[data-jav-present-tools] button[aria-label="${label}"]')?.getAttribute("aria-pressed") === "true")`;

interface Cam {
  s: number;
  tx: number;
  ty: number;
  vw: number;
  vh: number;
}

export function statesSprint8Present(ctx: S8Ctx): Record<string, S8State> {
  const { rpc, expect, shotAs, notes } = ctx;
  const list = () => rpc<{ active: string; documents: { id: string; name: string }[] }>("listDocuments", {});
  let session: { start: string } | null = null;
  let hookId: string | null = null;
  const tabs: Tab[] = [];

  const press = (p: S8Page, k: KeyName | readonly [string, string, number]) => {
    const [key, code, vk] = typeof k === "string" ? KEYS[k] : k;
    return p.key(key, code, vk);
  };
  const type = (p: S8Page, c: string) => press(p, /^[0-9]$/.test(c) ? digit(c) : letter(c));
  const mouse = (p: S8Page, t: "mouseMoved" | "mousePressed" | "mouseReleased", x: number, y: number, held = false, clickCount = 1) =>
    p.send("Input.dispatchMouseEvent", { type: t, x, y, button: t === "mouseMoved" && !held ? "none" : "left", buttons: t === "mouseReleased" || (t === "mouseMoved" && !held) ? 0 : 1, clickCount, pointerType: "mouse" });

  async function center(p: S8Page, find: string, what: string): Promise<{ x: number; y: number }> {
    const c = await p.eval<{ x: number; y: number } | null>(`(() => { const el = ${find}; if (!el) return null; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`);
    if (!c) throw new Error(`no encontré (o sin caja) ${what}`);
    return c;
  }
  /** Clic de puntero real (CDP): lo único que da activación de usuario para `window.open`. */
  async function rclick(p: S8Page, find: string, what: string) {
    const { x, y } = await center(p, find, what);
    await mouse(p, "mouseMoved", x, y);
    await mouse(p, "mousePressed", x, y);
    await mouse(p, "mouseReleased", x, y);
    await p.wait(250);
  }
  const selectAll = async (p: S8Page) => {
    await p.send("Input.dispatchKeyEvent", { type: "keyDown", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: META, commands: ["selectAll"] });
    await p.send("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: META });
    await p.wait(100);
  };
  const btnByText = (text: string) => `[...document.querySelectorAll("[data-jav-presenter] button")].find((b) => b.textContent.trim() === ${fmt(text)})`;

  // ——— Documento sembrado ———

  async function createFixture(p: S8Page, opts: { tab?: boolean; extra?: Record<string, unknown>[]; slides?: SlideSeed[]; hook?: boolean; panel?: string } = {}): Promise<string> {
    for (let i = 0; i < 3; i++) await press(p, "Esc");
    await p.eval(`(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("jav.panel.") || k === "jav.editorPrefs" || k === "jav.slides.notesOpen" || k === "jav.presenter.notesSize") localStorage.removeItem(k); return true; })()`);
    if (opts.panel) await p.eval(`(localStorage.setItem("jav.panel.layers", ${fmt(opts.panel)}), true)`);
    if (!session) session = { start: (await list()).active };
    if (opts.hook && !hookId) {
      await p.send("Page.enable", {});
      const r = (await p.send("Page.addScriptToEvaluateOnNewDocument", {
        source: `(() => { const W = window.WebSocket; window.__s8Sockets = []; window.WebSocket = class extends W { constructor(...a) { super(...a); window.__s8Sockets.push(this); } }; })()`,
      })) as { result?: { identifier?: string } };
      hookId = r.result?.identifier ?? null;
    }
    const { id } = await rpc<{ id: string }>("createDocument", { name: NAME, template: "blank" });
    await rpc("batch", { agent: "ui-shots", docId: id, ops: [...(opts.slides ?? SLIDES).map(slideNode), ...(opts.extra ?? [])].map((node) => ({ op: "insert", node })) });
    await p.reload();
    await until(p, `document.querySelector('header button[aria-label="Documento: ${NAME}"]')`, 12_000, `el documento «${NAME}»`);
    await p.eval(ctx.watchOps);
    if (opts.tab !== false) {
      await p.tab("Diapositivas");
      await until(p, `document.querySelector('[role="listbox"][aria-label="Diapositivas"] [role="option"]')`, 8000, "la lista de diapositivas");
    }
    await p.wait(300);
    return id;
  }

  async function cleanup(p: S8Page) {
    await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] }).catch(() => undefined);
    await p.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }).catch(() => undefined);
    if (hookId) {
      await p.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: hookId }).catch(() => undefined);
      hookId = null;
    }
    for (let i = 0; i < 8; i++) {
      if (!(await p.eval<boolean>(`!!${PRES}`).catch(() => false))) break;
      await press(p, "Esc").catch(() => undefined);
      await p.wait(120);
    }
    for (const t of tabs.splice(0)) t.dispose();
    await p.viewport().catch(() => undefined);
    await p.eval(`(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("jav.panel.") || k === "jav.slides.notesOpen" || k === "jav.presenter.notesSize") localStorage.removeItem(k); if (window.__s8Open) window.open = window.__s8Open; return true; })()`).catch(() => undefined);
    if (!session) return;
    const s = session;
    session = null;
    try {
      if ((await list()).active !== s.start) await rpc("openDocument", { id: s.start });
      await p.wait(900);
      for (const d of (await list()).documents) if (d.name === NAME && d.id !== s.start) await docDelete(p, { id: d.id, name: d.name });
    } finally {
      await p.reload();
    }
  }
  const guard = (body: (p: S8Page) => Promise<void>) => async (p: S8Page) => {
    try {
      await body(p);
    } catch (err) {
      await cleanup(p).catch(() => undefined);
      throw err;
    }
  };
  const st = (about: string, body: (p: S8Page) => Promise<void>, extra?: (p: S8Page) => Promise<void>, timeout = 90_000): S8State => ({
    about,
    timeout,
    run: guard(body),
    after: async (p) => {
      try {
        if (extra) await extra(p);
      } finally {
        await cleanup(p);
      }
    },
  });

  // ——— Entrar y leer ———

  const isOn = (p: S8Page) => p.eval<boolean>(`!!${PRES}`);
  const viewOf = (p: S8Page) => p.eval<string>(`${PRES}?.getAttribute("data-jav-presenter") ?? ""`);
  const counter = (p: S8Page) => p.eval<string>(COUNTER);
  const idxOf = async (p: S8Page) => Number(/^(\d+) /.exec(await counter(p))?.[1] ?? 0);
  const announce = (p: S8Page) => p.eval<string>(ANNOUNCE);
  const slideIdOf = (p: S8Page) => p.eval<string>(SLIDE_ID);

  async function startSingle(p: S8Page) {
    await p.keyMod("Enter", "Enter", 13, META);
    await until(p, PRES, 8000, "la presentación (⌘↵)");
    await p.wait(300);
  }
  async function startPresenter(p: S8Page, withAudience = true): Promise<Tab | null> {
    await p.keyMod("Enter", "Enter", 13, META | ALT);
    await until(p, `${PRES}?.getAttribute("data-jav-presenter") === "presenter"`, 8000, "la vista del presentador (⌥⌘↵)");
    await p.wait(300);
    return withAudience ? audienceTab() : null;
  }
  async function audienceTab(): Promise<Tab> {
    const t0 = Date.now();
    while (Date.now() - t0 < 8000) {
      const all = (await (await fetch(`http://127.0.0.1:${ctx.debugPort}/json`)).json()) as { type: string; url: string; title: string; webSocketDebuggerUrl: string }[];
      const cand = all.filter((t) => t.type === "page" && t.url === "about:blank");
      const hit = cand.find((t) => /Presentación/.test(t.title)) ?? cand[cand.length - 1];
      if (hit) {
        const tab = await connectTab(hit.webSocketDebuggerUrl, ctx.out);
        tabs.push(tab);
        await tab.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
        await until0(tab, `!!document.querySelector("[data-jav-audience]") && !!document.querySelector("[data-jav-present-world] [data-jav-id]")`, 8000, "el escenario de la ventana del público");
        return tab;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error("no apareció la ventana del público como target de Chrome");
  }
  async function until0(t: Tab, expr: string, ms: number, what: string) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await t.eval<boolean>(`!!(${expr})`).catch(() => false)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`tiempo agotado esperando ${what}`);
  }

  const stageRect = (p: S8Page) => p.eval<{ l: number; t: number; w: number; h: number }>(`(() => { const r = ${STAGE}.getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; })()`);
  const camera = (p: S8Page) =>
    p.eval<Cam>(`(() => { const st = ${STAGE}; const w = ${WORLD}; const m = /matrix\\(([^)]+)\\)/.exec(w?.style.transform ?? ""); const [a, , , , tx, ty] = (m?.[1] ?? "1,0,0,1,0,0").split(",").map(Number); return { s: a, tx, ty, vw: st.clientWidth, vh: st.clientHeight }; })()`);
  /** Lo que enseña la cámara en mundo para una diapositiva de 1280 × 720 (misma aspecto que la base). */
  const camRect = (c: Cam, base: Cam) => {
    const z = c.s / base.s;
    const w = 1280 / z;
    const h = 720 / z;
    return { z, x: ((c.vw - w * c.s) / 2 - c.tx) / c.s, y: ((c.vh - h * c.s) / 2 - c.ty) / c.s, w, h };
  };
  const worldTransform = (p: S8Page) => p.eval<string>(`${WORLD}?.style.transform ?? ""`);

  async function drawStroke(p: S8Page, from: { x: number; y: number }, to: { x: number; y: number }, steps = 8) {
    await mouse(p, "mouseMoved", from.x, from.y);
    await mouse(p, "mousePressed", from.x, from.y);
    for (let i = 1; i <= steps; i++) await mouse(p, "mouseMoved", from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps + (i % 2 ? 6 : -6), true);
    await mouse(p, "mouseReleased", to.x, to.y, true);
    await p.wait(120);
  }
  const inkPaths = (p: S8Page) => p.eval<number>(`document.querySelectorAll("[data-jav-present-ink] path").length`);
  const inkPathsIn = (t: Tab) => t.eval<number>(`document.querySelectorAll("[data-jav-present-ink] path").length`);
  const updatedAt = async (docId: string) => (await rpc<{ document: { updatedAt: string } }>("getState", { docId })).document.updatedAt;
  const notesOf = async (docId: string, id: string) => ((await rpc<{ nodes: { speakerNotes?: string }[] }>("getNodes", { docId, ids: [id], depth: 0 })).nodes[0]?.speakerNotes ?? "") as string;
  const motionOffenders = (p: S8Page) =>
    p.eval<string[]>(`(() => {
      const root = ${PRES}; if (!root) return ["sin presentación"];
      const bad = [];
      for (const el of root.querySelectorAll("*")) {
        const cs = getComputedStyle(el);
        const anim = cs.animationName !== "none" && cs.animationDuration.split(",").some((d) => parseFloat(d) > 0.001);
        const trans = cs.transitionProperty !== "none" && cs.transitionDuration.split(",").some((d) => parseFloat(d) > 0.001);
        if (anim || trans) bad.push((anim ? "animación " + cs.animationName : "transición " + cs.transitionProperty) + " en <" + el.tagName.toLowerCase() + " class=\\"" + String(el.getAttribute("class") ?? "").slice(0, 80) + "\\">");
      }
      return bad;
    })()`);

  const states: Record<string, S8State> = {};

  // ——— Panel Diapositivas: botón dividido, menú y notas ———

  states["present-menu"] = st(
    "Panel Diapositivas: botón dividido «Presentar» + chevron; el menú lista Presentar (⌘↵), Con vista del presentador (⌥⌘↵) y Tour por el lienzo con su ayuda; `-narrow` con el panel a 200 px (sin desborde, el recuento se oculta); elegir «Tour por el lienzo» presenta en tour",
    async (p) => {
      const N = "present-menu";
      await createFixture(p);
      const main = await p.eval<{ text: string; keys: string | null } | null>(`(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "Presentar"); return b ? { text: b.textContent.trim(), keys: b.getAttribute("aria-keyshortcuts") } : null; })()`);
      expect(N, !!main && /Meta\+Enter/.test(main.keys ?? ""), `botón principal: ${fmt(main)}`);
      await p.click('button[aria-label="Más formas de presentar"]');
      await p.wait(200);
      const items = await p.eval<{ label: string; tip: string; chip: string }[]>(`[...document.querySelectorAll('[role="menu"][aria-label="Formas de presentar"] [role="menuitem"]')].map((b) => ({ label: b.querySelector("span.truncate")?.textContent.trim() ?? "", tip: b.getAttribute("data-tip") ?? "", chip: b.querySelector("span.tabular-nums")?.textContent.trim() ?? "" }))`);
      expect(N, items.map((i) => i.label).join("|") === "Presentar|Con vista del presentador|Tour por el lienzo", `entradas del menú: ${fmt(items)}`);
      expect(N, /^(⌘↵|Ctrl\+Enter|Ctrl\+↵)$/.test(items[0]?.chip ?? "") && /(⌥⌘↵|Ctrl\+Alt\+(↵|Enter))/.test(items[1]?.chip ?? "") && items[2]?.chip === "", `atajos del menú: ${fmt(items.map((i) => i.chip))}`);
      expect(N, items[0]?.tip === "A pantalla completa en esta ventana" && /Abre una ventana para el público/.test(items[1]?.tip ?? "") && items[2]?.tip === "Viaja de frame en frame por el lienzo", `ayudas del menú: ${fmt(items.map((i) => i.tip))}`);
      const trig = await p.eval<{ label: string | null; expanded: string | null; haspopup: string | null }>(`(() => { const b = document.querySelector('button[aria-label="Más formas de presentar"]'); return { label: b?.getAttribute("aria-label") ?? null, expanded: b?.getAttribute("aria-expanded") ?? null, haspopup: b?.getAttribute("aria-haspopup") ?? null }; })()`);
      expect(N, trig.expanded === "true" && trig.haspopup === "menu", `el chevron: ${fmt(trig)}`);
      expect(N, !(await isOn(p)), "abrir el menú empezó a presentar");
      notes[N] = items.map((i) => `${i.label} ${i.chip}`.trim()).join(" · ");
    },
    async (p) => {
      const N = "present-menu";
      await press(p, "Esc");
      await p.wait(200);
      expect(N, !(await p.eval<boolean>(`!!document.querySelector('[role="menu"][aria-label="Formas de presentar"]')`)), "Esc no cerró el menú");
      // Panel a su ancho mínimo (200): ni desborde ni recuento; PDF, Presentar y chevron siguen a la vista.
      await p.eval(`(localStorage.setItem("jav.panel.layers", "200"), true)`);
      await p.reload();
      await until(p, `document.querySelector('header button[aria-label="Documento: ${NAME}"]')`, 10_000, "el editor");
      await p.tab("Diapositivas");
      await p.wait(300);
      const geo = await p.eval<{ width: number; over: boolean; count: boolean; pdf: boolean; main: boolean; chevron: boolean }>(`(() => {
        const aside = document.querySelector('[role="listbox"][aria-label="Diapositivas"]')?.parentElement; const head = aside?.firstElementChild;
        const vis = (e) => !!e && e.getBoundingClientRect().width > 0 && getComputedStyle(e).display !== "none";
        const btns = [...(head?.querySelectorAll("button") ?? [])];
        return { width: Math.round(aside?.getBoundingClientRect().width ?? 0), over: !!head && head.scrollWidth > head.clientWidth + 1, count: [...(head?.querySelectorAll("span") ?? [])].some((s) => /diapositiva/.test(s.textContent) && vis(s)), pdf: btns.some((b) => b.textContent.trim() === "PDF" && vis(b)), main: btns.some((b) => b.textContent.trim() === "Presentar" && vis(b)), chevron: vis(document.querySelector('button[aria-label="Más formas de presentar"]')) };
      })()`);
      expect(N, !geo.over && !geo.count && geo.pdf && geo.main && geo.chevron, `panel a 200 px: ${fmt(geo)}`);
      await p.click('button[aria-label="Más formas de presentar"]');
      await p.wait(250);
      const menuBox = await p.eval<{ l: number; r: number } | null>(`(() => { const r = document.querySelector('[role="menu"][aria-label="Formas de presentar"]')?.getBoundingClientRect(); return r ? { l: r.left, r: r.right } : null; })()`);
      expect(N, !!menuBox && menuBox.l >= 0 && menuBox.r <= 1600, `el menú sale de la ventana a 200 px: ${fmt(menuBox)}`);
      await shotAs(p, `${N}-narrow`);
      // Elegir «Tour por el lienzo» presenta en tour (clic de puntero real).
      await rclick(p, `[...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent.includes("Tour por el lienzo"))`, "«Tour por el lienzo»");
      await until(p, PRES, 8000, "la presentación en tour");
      await p.wait(400);
      expect(N, await p.eval<boolean>(toolOn("Tour por el lienzo")), "«Tour por el lienzo» del menú no presentó en tour");
    },
  );

  states["present-notes-field"] = st(
    "Notas del presentador: escribir no envía nada; salir del campo envía UN lote «Notas del presentador» (update speakerNotes); ⌘Z lo deshace; salir sin cambios no envía; Esc revierte el borrador sin enviar; vaciar el campo guarda null",
    async (p) => {
      const N = "present-notes-field";
      const doc = await createFixture(p);
      await p.click('[role="listbox"][aria-label="Diapositivas"] [role="option"]:nth-child(3)');
      await p.wait(300);
      const FIELD = `document.querySelector('textarea[aria-label^="Notas del presentador de"]')`;
      const label = await p.eval<string>(`${FIELD}?.getAttribute("aria-label") ?? ""`);
      expect(N, label === "Notas del presentador de «La solución»", `etiqueta del campo: «${label}»`);
      const ph = await p.eval<string>(`${FIELD}?.getAttribute("placeholder") ?? ""`);
      expect(N, ph === "Lo que quieres decir en esta diapositiva…", `placeholder: «${ph}»`);
      const original = SLIDES[2]!.notes;
      expect(N, (await p.eval<string>(`${FIELD}?.value ?? ""`)) === original, "el campo no muestra las notas guardadas");
      await p.eval(ctx.watchOps);
      // Escribir: nada viaja hasta salir.
      await rclick(p, FIELD, "el campo de notas");
      await selectAll(p);
      const NEW = "Primera línea nueva.\nSegunda línea con «comillas» y ñ.";
      await p.send("Input.insertText", { text: NEW });
      await p.wait(300);
      expect(N, (await ctx.takeOps(p)).length === 0, "escribir envió ops antes de salir del campo");
      await shotAs(p, N);
      await press(p, "Tab");
      await p.wait(700);
      const sent = await ctx.takeOps(p);
      expect(N, sent.length === 1 && sent[0]!.intent === "Notas del presentador" && sent[0]!.ops.length === 1 && sent[0]!.ops[0]!.op === "update" && sent[0]!.ops[0]!.id === "s8-3" && sent[0]!.ops[0]!.props?.speakerNotes === NEW, `al salir: ${fmt(sent)}`);
      expect(N, (await notesOf(doc, "s8-3")) === NEW, "el servidor no guardó las notas");
      // ⌘Z: un solo paso vuelve a lo anterior.
      await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
      await p.keyMod("z", "KeyZ", 90, META);
      await p.wait(900);
      expect(N, (await notesOf(doc, "s8-3")) === original, `⌘Z no restauró las notas: «${await notesOf(doc, "s8-3")}»`);
      await ctx.takeOps(p);
      // Entrar y salir sin cambios: nada.
      await rclick(p, FIELD, "el campo de notas");
      await press(p, "Tab");
      await p.wait(400);
      expect(N, (await ctx.takeOps(p)).length === 0, "salir sin cambios envió un lote");
      // Esc revierte el borrador y no envía.
      await rclick(p, FIELD, "el campo de notas");
      await p.send("Input.insertText", { text: " BORRADOR" });
      await p.wait(150);
      await press(p, "Esc");
      await p.wait(400);
      const after = await p.eval<string>(`${FIELD}?.value ?? ""`);
      expect(N, after === original && (await ctx.takeOps(p)).length === 0, `Esc: valor «${after.slice(0, 60)}» / ops enviadas`);
      expect(N, await p.eval<boolean>(`document.activeElement !== ${FIELD}`), "Esc dejó el foco en el campo");
      // Vaciar guarda null (quita la propiedad).
      await rclick(p, FIELD, "el campo de notas");
      await selectAll(p);
      await press(p, "Backspace");
      await press(p, "Tab");
      await p.wait(700);
      const cleared = await ctx.takeOps(p);
      expect(N, cleared.length === 1 && cleared[0]!.ops[0]?.props?.speakerNotes === null, `vaciar: ${fmt(cleared)}`);
      await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
      await p.keyMod("z", "KeyZ", 90, META);
      await p.wait(900);
      expect(N, (await notesOf(doc, "s8-3")) === original, "⌘Z tras vaciar no restauró las notas");
      notes[N] = "un lote «Notas del presentador»; ⌘Z, sin cambios, Esc y vaciar (null) comprobados";
    },
  );

  states["present-notes-empty"] = st(
    "Notas del presentador sin diapositiva activa (sin selección): «Selecciona una diapositiva para escribir sus notas.» y la cabecera «Notas» sigue ahí; al seleccionar aparece el campo",
    async (p) => {
      const N = "present-notes-empty";
      await createFixture(p);
      const sec = await p.eval<{ text: string; hasField: boolean; head: string }>(`(() => { const s = document.querySelector('section[aria-label="Notas del presentador"]'); return { text: s?.textContent ?? "", hasField: !!s?.querySelector("textarea"), head: s?.querySelector("button")?.textContent ?? "" }; })()`);
      expect(N, sec.text.includes("Selecciona una diapositiva para escribir sus notas.") && !sec.hasField, `sección sin selección: ${fmt(sec)}`);
      expect(N, sec.head.trim() === "Notas", `cabecera: «${sec.head}»`);
      const exp = await p.eval<string | null>(`document.querySelector('section[aria-label="Notas del presentador"] button')?.getAttribute("aria-expanded") ?? null`);
      expect(N, exp === "true", `aria-expanded por defecto: ${exp}`);
      notes[N] = sec.text.trim();
    },
    async (p) => {
      const N = "present-notes-empty";
      await p.click('[role="listbox"][aria-label="Diapositivas"] [role="option"]:nth-child(1)');
      await p.wait(300);
      expect(N, await p.eval<boolean>(`!!document.querySelector('textarea[aria-label="Notas del presentador de «Portada»"]')`), "al seleccionar no aparece el campo de «Portada»");
      // Plegar y desplegar: se recuerda.
      await p.click('section[aria-label="Notas del presentador"] > button');
      await p.wait(200);
      expect(N, !(await p.eval<boolean>(`!!document.querySelector("textarea[aria-label^='Notas del presentador de']")`)), "plegar «Notas» no ocultó el campo");
      await p.click('section[aria-label="Notas del presentador"] > button');
    },
  );

  states["present-notes-offline"] = st(
    "Notas del presentador sin conexión: el campo pasa a solo lectura con «Sin conexión: podrás editar las notas al reconectar.»; escribir no cambia nada",
    async (p) => {
      const N = "present-notes-offline";
      await createFixture(p, { hook: true });
      await p.click('[role="listbox"][aria-label="Diapositivas"] [role="option"]:nth-child(2)');
      await p.wait(300);
      const FIELD = `document.querySelector('textarea[aria-label^="Notas del presentador de"]')`;
      expect(N, !(await p.eval<boolean>(`${FIELD}.readOnly`)), "con conexión el campo ya era de solo lectura");
      await p.send("Network.enable", {});
      await p.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
      const closed = await p.eval<number>(`(() => { const s = window.__s8Sockets ?? []; s.forEach((w) => { try { w.close(); } catch {} }); return s.length; })()`);
      expect(N, closed > 0, "no pude cerrar el socket del editor (¿falta el gancho?)");
      await until(p, `${FIELD}?.readOnly === true`, 8000, "que el campo pase a solo lectura");
      const sec = await p.eval<string>(`document.querySelector('section[aria-label="Notas del presentador"]')?.textContent ?? ""`);
      expect(N, sec.includes("Sin conexión: podrás editar las notas al reconectar."), `aviso: «${sec.slice(0, 160)}»`);
      const before = await p.eval<string>(`${FIELD}.value`);
      await ctx.takeOps(p);
      await rclick(p, FIELD, "el campo de notas");
      await p.send("Input.insertText", { text: "no debería entrar" });
      await p.wait(250);
      expect(N, (await p.eval<string>(`${FIELD}.value`)) === before, "se pudo escribir con el campo de solo lectura");
      await press(p, "Tab");
      await p.wait(400);
      expect(N, (await ctx.takeOps(p)).length === 0, "sin conexión se intentó enviar un lote");
      notes[N] = "readOnly + aviso con WifiOff";
    },
  );

  states["present-notes-indicator"] = st(
    "Lista de diapositivas: las que tienen notas llevan el icono NotebookText (`data-tip` «Tiene notas del presentador») y su nombre accesible termina en «, con notas»; «Demo en vivo» no",
    async (p) => {
      const N = "present-notes-indicator";
      await createFixture(p);
      const rows = await p.eval<{ label: string; icon: boolean; tip: string }[]>(`[...document.querySelectorAll('[role="listbox"][aria-label="Diapositivas"] [role="option"]')].map((o) => { const i = o.querySelector("svg[data-tip]"); return { label: o.getAttribute("aria-label") ?? "", icon: !!i, tip: i?.getAttribute("data-tip") ?? "" }; })`);
      const want = ["1. Portada, con notas", "2. El problema, con notas", "3. La solución, con notas", "4. Demo en vivo", "5. Cierre, con notas"];
      expect(N, rows.map((r) => r.label).join("|") === want.join("|"), `nombres accesibles: ${fmt(rows.map((r) => r.label))}`);
      expect(N, rows.map((r) => r.icon).join() === "true,true,true,false,true" && rows.filter((r) => r.icon).every((r) => r.tip === "Tiene notas del presentador"), `iconos: ${fmt(rows)}`);
      // Escribir notas en «Demo en vivo» por RPC añade el icono sin recargar.
      await rpc("batch", { agent: "ui-shots", ops: [{ op: "update", id: "s8-4", props: { speakerNotes: "Notas nuevas" } }] });
      await p.wait(700);
      const lab4 = await p.eval<string>(`document.querySelectorAll('[role="listbox"][aria-label="Diapositivas"] [role="option"]')[3]?.getAttribute("aria-label") ?? ""`);
      expect(N, lab4 === "4. Demo en vivo, con notas", `tras escribir notas por RPC: «${lab4}»`);
      await rpc("batch", { agent: "ui-shots", ops: [{ op: "update", id: "s8-4", props: { speakerNotes: null } }] });
      await p.wait(700);
      expect(N, (await p.eval<string>(`document.querySelectorAll('[role="listbox"][aria-label="Diapositivas"] [role="option"]')[3]?.getAttribute("aria-label") ?? ""`)) === "4. Demo en vivo", "quitar las notas no quitó el icono");
      notes[N] = rows.map((r) => r.label).join(" · ");
    },
  );

  // ——— Presentar en esta ventana ———

  states["present-single"] = st(
    "⌘↵: presentación a pantalla completa en esta ventana (diálogo «Presentación» modal con foco dentro), contador, barra flotante con las herramientas; → avanza, ← vuelve, Fin y Inicio; la barra y el contador se ocultan tras 2 s quietos y vuelven al mover el puntero",
    async (p) => {
      const N = "present-single";
      await createFixture(p);
      await startSingle(p);
      const dlg = await p.eval<{ view: string | null; role: string | null; modal: string | null; label: string | null; focusIn: boolean }>(`(() => { const d = ${PRES}; return { view: d?.getAttribute("data-jav-presenter") ?? null, role: d?.getAttribute("role") ?? null, modal: d?.getAttribute("aria-modal") ?? null, label: d?.getAttribute("aria-label") ?? null, focusIn: !!d && d.contains(document.activeElement) }; })()`);
      expect(N, dlg.view === "audience" && dlg.role === "dialog" && dlg.modal === "true" && dlg.label === "Presentación" && dlg.focusIn, `diálogo: ${fmt(dlg)}`);
      expect(N, (await counter(p)) === "1 / 5" && (await slideIdOf(p)) === "s8-1", `inicio: ${await counter(p)} / ${await slideIdOf(p)}`);
      await p.move(800, 500);
      await p.wait(300);
      const bar = await p.eval<{ group: string | null; buttons: string[]; opacity: string }>(`(() => { const g = ${TOOLS}; const f = document.querySelector("[data-jav-present-floating]"); return { group: g?.getAttribute("aria-label") ?? null, buttons: [...(g?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label")), opacity: f ? getComputedStyle(f).opacity : "?" }; })()`);
      expect(N, bar.group === "Herramientas de la presentación" && bar.opacity === "1", `barra: ${fmt(bar)}`);
      expect(N, bar.buttons.join("|") === "Láser|Dibujar|Foco|Borrar dibujos|Acercar|Alejar|Encajar|Tamaño real (100 %)|Tour por el lienzo|Vista del presentador|Atajos|Terminar", `botones de la barra: ${bar.buttons.join("|")}`);
      await press(p, "Right");
      await p.wait(400);
      expect(N, (await counter(p)) === "2 / 5" && (await slideIdOf(p)) === "s8-2", `→: ${await counter(p)}`);
      expect(N, (await announce(p)) === "Diapositiva 2 de 5: El problema", `anuncio: «${await announce(p)}»`);
      await press(p, "Left");
      await p.wait(300);
      await press(p, "End");
      await p.wait(300);
      expect(N, (await counter(p)) === "5 / 5", `Fin: ${await counter(p)}`);
      await press(p, "Right");
      await p.wait(300);
      expect(N, (await counter(p)) === "5 / 5", `→ en la última dio la vuelta: ${await counter(p)}`);
      await press(p, "Home");
      await p.wait(300);
      expect(N, (await counter(p)) === "1 / 5", `Inicio: ${await counter(p)}`);
      // Un clic sin herramienta avanza.
      const r = await stageRect(p);
      await mouse(p, "mouseMoved", r.l + r.w / 2, r.t + r.h / 2);
      await mouse(p, "mousePressed", r.l + r.w / 2, r.t + r.h / 2);
      await mouse(p, "mouseReleased", r.l + r.w / 2, r.t + r.h / 2);
      await p.wait(350);
      expect(N, (await counter(p)) === "2 / 5", `clic en la diapositiva: ${await counter(p)}`);
      await press(p, "Home");
      await p.wait(300);
      await p.move(800, 500);
      await p.wait(200);
      notes[N] = "barra de 11 botones, contador 1/5, navegación y clic";
    },
    async (p) => {
      const N = "present-single";
      // Ocioso 2,4 s: la barra y el contador se ocultan; mover el puntero los devuelve.
      await p.wait(2600);
      const idle = await p.eval<string>(`getComputedStyle(document.querySelector("[data-jav-present-floating]")).opacity`);
      expect(N, idle === "0", `ocioso: opacidad de la barra ${idle}`);
      await shotAs(p, `${N}-idle`);
      await p.move(700, 520);
      await p.wait(350);
      expect(N, (await p.eval<string>(`getComputedStyle(document.querySelector("[data-jav-present-floating]")).opacity`)) === "1", "mover el puntero no devolvió la barra");
      await press(p, "Esc");
      await p.wait(400);
      expect(N, !(await isOn(p)), "Esc no terminó la presentación");
    },
  );

  states["present-single-reduced"] = st(
    "Movimiento reducido (prefers-reduced-motion): la presentación no tiene ni una animación ni una transición con duración en el diálogo (diapositiva, barra, contador, ayuda) ni en la vista del presentador; el cambio de diapositiva es inmediato",
    async (p) => {
      const N = "present-single-reduced";
      await createFixture(p);
      await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      await p.wait(300);
      await startSingle(p);
      await p.move(800, 500);
      await press(p, "Right");
      await p.wait(120);
      const bad1 = await motionOffenders(p);
      expect(N, bad1.length === 0, `diapositiva a pantalla completa: ${bad1.length} con movimiento: ${bad1.slice(0, 4).join("; ")}`);
      await press(p, "Help");
      await p.wait(150);
      const bad2 = await motionOffenders(p);
      expect(N, bad2.length === 0, `con la ayuda «?»: ${bad2.slice(0, 4).join("; ")}`);
      await press(p, "Help");
      await type(p, "v");
      await p.wait(300);
      expect(N, (await viewOf(p)) === "presenter", "V no pasó a la vista del presentador");
      const bad3 = await motionOffenders(p);
      expect(N, bad3.length === 0, `vista del presentador: ${bad3.slice(0, 4).join("; ")}`);
      await type(p, "v");
      await p.wait(300);
      await press(p, "Home");
      await p.wait(200);
      await p.move(800, 500);
      notes[N] = `ofensores: 0 en las tres vistas`;
    },
    async (p) => {
      const N = "present-single-reduced";
      // Con movimiento reducido el zoom por teclado salta (la cámara no pasa por valores intermedios).
      await press(p, "Plus");
      await p.wait(30);
      const t1 = await worldTransform(p);
      await p.wait(400);
      expect(N, t1 === (await worldTransform(p)), "el zoom por teclado animó con movimiento reducido");
    },
  );

  states["present-fullscreen-exit"] = st(
    "D9: salir de pantalla completa NO termina la presentación: sigue a tamaño de ventana, en la misma diapositiva; F la vuelve a pedir",
    async (p) => {
      const N = "present-fullscreen-exit";
      await createFixture(p);
      await startSingle(p);
      await press(p, "Right");
      await p.wait(300);
      await type(p, "f");
      await p.wait(700);
      const fs = await p.eval<boolean>(`!!document.fullscreenElement`);
      if (fs) {
        await p.eval(`document.exitFullscreen().then(() => true)`);
        await p.wait(700);
        expect(N, !(await p.eval<boolean>(`!!document.fullscreenElement`)), "no salió de pantalla completa");
      } else {
        // Chrome sin cabeza puede negarla: se dispara el mismo evento que recibe la presentación al salir.
        await p.eval(`(document.dispatchEvent(new Event("fullscreenchange")), true)`);
        await p.wait(400);
      }
      expect(N, await isOn(p), "salir de pantalla completa terminó la presentación");
      expect(N, (await viewOf(p)) === "audience" && (await counter(p)) === "2 / 5", `tras salir: ${await viewOf(p)} ${await counter(p)}`);
      expect(N, (await ctx.takeOps(p)).length === 0, "salir de pantalla completa envió ops");
      notes[N] = fs ? "pantalla completa real: entró con F y salió con exitFullscreen" : "Chrome sin cabeza no concedió pantalla completa; se probó con fullscreenchange sintético";
    },
  );

  // ——— Vista del presentador y ventana del público ———

  states["present-presenter"] = st(
    "⌥⌘↵: vista del presentador en esta ventana (barra con 1 / 5 y temporizador, escenario, «Siguiente», «Notas» y herramientas) y ventana del público en otro target (`present-presenter-audience.png`, por CDP); mismo índice, zoom, tinta y láser en las dos; las teclas de la otra ventana también navegan; P pausa el temporizador",
    async (p) => {
      const N = "present-presenter";
      await createFixture(p);
      const aud = (await startPresenter(p))!;
      const head = await p.eval<{ view: string | null; label: string | null; name: string; timer: string; chip: string; next: string; notes: string; band: boolean }>(`(() => {
        const d = ${PRES}; const t = d?.querySelector('[role="timer"]');
        return { view: d?.getAttribute("data-jav-presenter") ?? null, label: d?.getAttribute("aria-label") ?? null, name: d?.querySelector("header p.truncate")?.textContent.trim() ?? "", timer: t?.getAttribute("aria-label") ?? "", chip: d?.querySelector("[data-jav-presenter-audience]")?.getAttribute("aria-label") ?? "",
          next: d?.querySelector("[data-jav-presenter-next]")?.textContent.trim() ?? "", notes: ${NOTES_PANE}?.textContent.trim() ?? "", band: !!d?.querySelector("[data-jav-presenter-band]") };
      })()`);
      expect(N, head.view === "presenter" && head.label === "Vista del presentador" && head.name === "Portada", `cabecera: ${fmt(head)}`);
      expect(N, (await counter(p)) === "1 / 5", `contador: ${await counter(p)}`);
      expect(N, /^Tiempo transcurrido: \d+:\d\d$/.test(head.timer), `temporizador: «${head.timer}»`);
      expect(N, head.chip === "Público: otra ventana" && !head.band, `estado del público: ${head.chip} (banda ${head.band})`);
      expect(N, head.next.includes("Siguiente") && head.next.includes("El problema"), `«Siguiente»: «${head.next}»`);
      expect(N, head.notes === SLIDES[0]!.notes.replace(/\n/g, "") || head.notes.includes("Da la bienvenida."), `notas: «${head.notes}»`);
      // La ventana del público: título, fondo negro, la misma diapositiva.
      const a0 = await aud.eval<{ title: string; hasAudience: boolean; slide: string; bg: string }>(`({ title: document.title, hasAudience: !!document.querySelector("[data-jav-audience]"), slide: ${SLIDE_ID}, bg: getComputedStyle(document.querySelector("[data-jav-audience]")).backgroundColor })`);
      expect(N, a0.title === "Presentación · Jav Design" && a0.hasAudience && a0.slide === "s8-1" && a0.bg === "rgb(0, 0, 0)", `ventana del público: ${fmt(a0)}`);
      // Mismo índice: → en el presentador, → desde la ventana del público.
      await press(p, "Right");
      await p.wait(400);
      expect(N, (await idxOf(p)) === 2 && (await aud.eval<string>(SLIDE_ID)) === "s8-2", `→ en el presentador: ${await idxOf(p)} / público ${await aud.eval<string>(SLIDE_ID)}`);
      await aud.key(KEYS.Right);
      await p.wait(400);
      expect(N, (await idxOf(p)) === 3 && (await aud.eval<string>(SLIDE_ID)) === "s8-3", `→ desde la ventana del público: ${await idxOf(p)} / ${await aud.eval<string>(SLIDE_ID)}`);
      await aud.key(KEYS.Left);
      await p.wait(400);
      expect(N, (await idxOf(p)) === 2 && (await aud.eval<string>(SLIDE_ID)) === "s8-2", `← desde la ventana del público: ${await idxOf(p)}`);
      // Láser: el punto aparece en las dos.
      await type(p, "l");
      const r = await stageRect(p);
      for (let i = 0; i < 6; i++) {
        await mouse(p, "mouseMoved", r.l + r.w * (0.3 + i * 0.05), r.t + r.h * 0.4);
        await p.wait(30);
      }
      await p.wait(100);
      const laserHere = await p.eval<boolean>(`!!document.querySelector("[data-jav-present-laser]")`);
      const laserThere = await aud.eval<boolean>(`!!document.querySelector("[data-jav-present-laser]")`);
      expect(N, laserHere && laserThere, `láser: presentador ${laserHere} / público ${laserThere}`);
      await type(p, "l");
      // Dibujo: el trazo llega a las dos.
      await type(p, "d");
      await drawStroke(p, { x: r.l + r.w * 0.2, y: r.t + r.h * 0.7 }, { x: r.l + r.w * 0.6, y: r.t + r.h * 0.8 });
      expect(N, (await inkPaths(p)) === 1 && (await inkPathsIn(aud)) === 1, `tinta: presentador ${await inkPaths(p)} / público ${await inkPathsIn(aud)}`);
      await type(p, "d");
      // Zoom: la misma cámara (relación de escala) en las dos.
      const b1 = await camera(p);
      const a1 = await aud.eval<Cam>(`(() => { const st = document.querySelector("[data-jav-present-stage]"); const w = document.querySelector("[data-jav-present-world]"); const m = /matrix\\(([^)]+)\\)/.exec(w.style.transform); const [a, , , , tx, ty] = m[1].split(",").map(Number); return { s: a, tx, ty, vw: st.clientWidth, vh: st.clientHeight }; })()`);
      await press(p, "Plus");
      await p.wait(450);
      const b2 = await camera(p);
      const a2 = await aud.eval<Cam>(`(() => { const st = document.querySelector("[data-jav-present-stage]"); const w = document.querySelector("[data-jav-present-world]"); const m = /matrix\\(([^)]+)\\)/.exec(w.style.transform); const [a, , , , tx, ty] = m[1].split(",").map(Number); return { s: a, tx, ty, vw: st.clientWidth, vh: st.clientHeight }; })()`);
      const zh = b2.s / b1.s;
      const za = a2.s / a1.s;
      expect(N, Math.abs(zh - 1.25) < 0.02 && Math.abs(za - 1.25) < 0.02, `zoom: presentador ×${zh.toFixed(3)} / público ×${za.toFixed(3)}`);
      await type(p, "z");
      await p.wait(450);
      // Temporizador: cuenta y se pausa con P.
      const t1 = await p.eval<string>(`${PRES}.querySelector('[role="timer"]').textContent`);
      await p.wait(1300);
      const t2 = await p.eval<string>(`${PRES}.querySelector('[role="timer"]').textContent`);
      expect(N, t1 !== t2, `el temporizador no avanza: «${t1}» → «${t2}»`);
      await type(p, "p");
      await p.wait(200);
      const paused = await p.eval<string>(`${PRES}.querySelector('[role="timer"]').getAttribute("aria-label") ?? ""`);
      expect(N, /en pausa/.test(paused) && (await announce(p)) === "Temporizador en pausa", `pausa: «${paused}» / «${await announce(p)}»`);
      await type(p, "p");
      await p.wait(200);
      await p.move(4, 4);
      await p.wait(300);
      await aud.shot("present-presenter-audience");
      notes[N] = `público: ${a0.title}; zoom ×${zh.toFixed(2)} en ambas; láser y tinta en ambas; ${t1} → ${t2}`;
    },
  );

  states["present-presenter-narrow"] = st(
    "Vista del presentador a 1280, 800 y 600 px de ventana: sin scroll horizontal; a 800 la columna derecha baja debajo (siguiente y notas en fila); a 600 «Siguiente» se oculta y su nombre pasa a la barra («Sigue: …»); `-600` y `-1280` son capturas extra",
    async (p) => {
      const N = "present-presenter-narrow";
      await createFixture(p);
      await startPresenter(p, false);
      const probe = (w: number) =>
        p.eval<{ doc: boolean; dlg: boolean; head: boolean; nextShown: boolean; sigue: boolean; cols: string; tools: boolean; timer: boolean }>(`(() => {
          const d = ${PRES}; const head = d.querySelector("header"); const next = d.querySelector("[data-jav-presenter-next]");
          const sigue = [...d.querySelectorAll("header p")].some((e) => /^Sigue: /.test(e.textContent) && getComputedStyle(e).display !== "none" && e.getBoundingClientRect().width > 0);
          const aside = d.querySelector("aside");
          return { doc: document.documentElement.scrollWidth <= window.innerWidth, dlg: d.scrollWidth <= d.clientWidth + 1, head: head.scrollWidth <= head.clientWidth + 1,
            nextShown: !!next && getComputedStyle(next).display !== "none", sigue, cols: getComputedStyle(aside.parentElement).flexDirection, tools: (() => { const t = d.querySelector("[data-jav-present-tools]"); const r = t.getBoundingClientRect(); return r.right <= window.innerWidth + 1 && r.height <= 48; })(), timer: !!d.querySelector('[role="timer"]') };
        })()`);
      await p.viewport(1280, 760);
      await p.wait(500);
      const a = await probe(1280);
      expect(N, a.doc && a.dlg && a.head && a.nextShown && a.cols === "row" && a.tools, `1280 px: ${fmt(a)}`);
      await shotAs(p, `${N}-1280`);
      await p.viewport(600, 640);
      await p.wait(500);
      const c = await probe(600);
      expect(N, c.doc && c.dlg && c.head && !c.nextShown && c.sigue && c.tools && c.timer, `600 px: ${fmt(c)}`);
      const sigue = await p.eval<string>(`[...document.querySelectorAll("[data-jav-presenter] header p")].map((e) => e.textContent.trim()).find((t) => /^Sigue: /.test(t)) ?? ""`);
      expect(N, sigue === "Sigue: El problema", `nombre del siguiente en la barra: «${sigue}»`);
      await shotAs(p, `${N}-600`);
      await p.viewport(800, 700);
      await p.wait(500);
      const b = await probe(800);
      expect(N, b.doc && b.dlg && b.head && b.nextShown && b.cols === "column" && b.tools && b.timer, `800 px: ${fmt(b)}`);

      notes[N] = `1280/800/600 sin desborde; a 600: «${sigue}»`;
    },
  );

  states["present-presenter-last"] = st(
    "Última diapositiva en la vista del presentador: «Siguiente» muestra la tarjeta «Fin de la presentación»; → no da la vuelta",
    async (p) => {
      const N = "present-presenter-last";
      await createFixture(p);
      await startPresenter(p, false);
      await press(p, "End");
      await p.wait(400);
      expect(N, (await counter(p)) === "5 / 5", `Fin: ${await counter(p)}`);
      const nextText = await p.eval<string>(`${PRES}.querySelector("[data-jav-presenter-next]").textContent.trim()`);
      expect(N, nextText.includes("Fin de la presentación") && !nextText.includes("Cierre"), `«Siguiente»: «${nextText}»`);
      await press(p, "Right");
      await p.wait(300);
      expect(N, (await counter(p)) === "5 / 5", `→ dio la vuelta: ${await counter(p)}`);
      const lbl = await p.eval<string>(`[...document.querySelectorAll("[data-jav-presenter] header p")].map((e) => e.textContent.trim()).join("|")`);
      expect(N, lbl.includes("Cierre"), `la barra no dice la diapositiva: «${lbl}»`);
      notes[N] = nextText;
    },
  );

  states["present-presenter-nonotes"] = st(
    "Vista del presentador en una diapositiva sin notas: «Esta diapositiva no tiene notas. Escríbelas en el panel Diapositivas.»",
    async (p) => {
      const N = "present-presenter-nonotes";
      await createFixture(p);
      await startPresenter(p, false);
      await type(p, "4");
      await press(p, "Enter");
      await p.wait(500);
      expect(N, (await counter(p)) === "4 / 5", `ir a 4: ${await counter(p)}`);
      const txt = await p.eval<string>(`${NOTES_PANE}?.textContent.trim() ?? ""`);
      expect(N, txt === "Esta diapositiva no tiene notas. Escríbelas en el panel Diapositivas.", `notas vacías: «${txt}»`);
      // Con notas largas el tamaño del texto se puede cambiar (A− / A+) y se recuerda.
      await type(p, "2");
      await press(p, "Enter");
      await p.wait(400);
      const size0 = await p.eval<number>(`parseFloat(getComputedStyle(${NOTES_PANE}.querySelector("p")).fontSize)`);
      await rclick(p, `document.querySelector('[data-jav-presenter] button[aria-label="Ampliar texto de las notas"]')`, "A+");
      const size1 = await p.eval<number>(`parseFloat(getComputedStyle(${NOTES_PANE}.querySelector("p")).fontSize)`);
      expect(N, size0 === 18 && size1 === 20, `tamaño de las notas: ${size0} → ${size1}`);
      expect(N, (await p.eval<string>(`localStorage.getItem("jav.presenter.notesSize") ?? ""`)) === "20", "no se recordó el tamaño de las notas");
      await type(p, "4");
      await press(p, "Enter");
      await p.wait(400);
      await p.move(4, 4);
      notes[N] = txt;
    },
  );

  states["present-audience-blocked"] = st(
    "`window.open` devuelve null antes del gesto: la vista del presentador sigue y una banda dice «No se pudo abrir la ventana del público.» con la pista y «Reintentar» / «Presentar aquí»; el chip dice «esta ventana»; Reintentar sigue bloqueado y no falla en silencio; con el bloqueo quitado abre la ventana; «Presentar aquí» pasa a la diapositiva en esta ventana",
    async (p) => {
      const N = "present-audience-blocked";
      await createFixture(p);
      await p.eval(BLOCK_OPEN);
      await startPresenter(p, false);
      const band = await p.eval<{ role: string | null; msg: string; hint: string; buttons: string[]; chip: string }>(`(() => { const b = document.querySelector("[data-jav-presenter-band]"); return { role: b?.getAttribute("role") ?? null, msg: b?.querySelector("p")?.textContent ?? "", hint: b?.querySelectorAll("p")[1]?.textContent ?? "", buttons: [...(b?.querySelectorAll("button") ?? [])].map((x) => x.textContent.trim()), chip: document.querySelector("[data-jav-presenter-audience]")?.getAttribute("aria-label") ?? "" }; })()`);
      expect(N, band.role === "alert" && band.msg === "No se pudo abrir la ventana del público.", `banda: ${fmt(band)}`);
      expect(N, band.hint === "El navegador bloqueó la ventana emergente: permítela para este sitio y vuelve a intentarlo." && band.buttons.join("|") === "Reintentar|Presentar aquí", `pista y botones: ${fmt(band)}`);
      expect(N, band.chip === "Público: esta ventana", `chip del público: «${band.chip}»`);
      // Reintentar con el bloqueo puesto: sigue la banda (no falla en silencio ni se rompe).
      await rclick(p, btnByText("Reintentar"), "«Reintentar»");
      await p.wait(300);
      expect(N, await p.eval<boolean>(`!!document.querySelector("[data-jav-presenter-band]")`), "Reintentar con el bloqueo puesto hizo desaparecer la banda");
      notes[N] = `${band.msg} ${band.hint}`;
    },
    async (p) => {
      const N = "present-audience-blocked";
      // Quitado el bloqueo, Reintentar (clic real) abre la ventana.
      await p.eval(UNBLOCK_OPEN);
      await rclick(p, btnByText("Reintentar"), "«Reintentar»");
      await p.wait(600);
      const aud = await audienceTab();
      expect(N, !(await p.eval<boolean>(`!!document.querySelector("[data-jav-presenter-band]")`)), "tras reintentar sigue la banda");
      expect(N, (await p.eval<string>(`document.querySelector("[data-jav-presenter-audience]")?.getAttribute("aria-label") ?? ""`)) === "Público: otra ventana", "el chip no pasó a «otra ventana»");
      expect(N, (await aud.eval<string>(SLIDE_ID)) === "s8-1", "la ventana abierta al reintentar no muestra la diapositiva");
      await shotAs(p, `${N}-retry`);
      // «Presentar aquí»: se bloquea otra vez y se elige proyectar en esta ventana.
      for (let i = 0; i < 4 && (await isOn(p)); i++) {
        await press(p, "Esc");
        await p.wait(150);
      }
      tabs.splice(0).forEach((t) => t.dispose());
      await p.eval(BLOCK_OPEN);
      await startPresenter(p, false);
      await rclick(p, btnByText("Presentar aquí"), "«Presentar aquí»");
      await p.wait(400);
      expect(N, (await viewOf(p)) === "audience" && !(await p.eval<boolean>(`!!document.querySelector("[data-jav-presenter-band]")`)), `«Presentar aquí»: vista ${await viewOf(p)}`);
      expect(N, (await announce(p)) === "Diapositiva en esta ventana" || (await viewOf(p)) === "audience", "«Presentar aquí» no cambió de vista");
      await shotAs(p, `${N}-here`);
    },
  );

  states["present-audience-closed"] = st(
    "Cerrar la ventana del público a mano: la vista del presentador dice «Cerraste la ventana del público.» con «Abrir de nuevo» y «Presentar aquí»; «Abrir de nuevo» la abre otra vez en el mismo índice",
    async (p) => {
      const N = "present-audience-closed";
      await createFixture(p);
      const aud = (await startPresenter(p))!;
      await press(p, "Right");
      await p.wait(300);
      // Cierra el target como lo haría la persona con la X de la ventana.
      const id = ((await (await fetch(`http://127.0.0.1:${ctx.debugPort}/json`)).json()) as { id: string; type: string; url: string }[]).filter((t) => t.type === "page" && t.url === "about:blank").pop()?.id;
      aud.dispose();
      tabs.splice(0);
      expect(N, !!id, "no encontré el target de la ventana del público");
      await fetch(`http://127.0.0.1:${ctx.debugPort}/json/close/${id}`);
      await p.wait(600);
      // Al recuperar el foco la editor detecta `closed` aunque `pagehide` no haya llegado.
      await p.eval(`(window.dispatchEvent(new Event("focus")), true)`);
      await until(p, `document.querySelector("[data-jav-presenter-band]")`, 6000, "la banda de ventana cerrada");
      const band = await p.eval<{ msg: string; buttons: string[]; chip: string; kind: string }>(`(() => { const b = document.querySelector("[data-jav-presenter-band]"); return { msg: b.querySelector("p").textContent, buttons: [...b.querySelectorAll("button")].map((x) => x.textContent.trim()), chip: document.querySelector("[data-jav-presenter-audience]")?.getAttribute("aria-label") ?? "", kind: b.getAttribute("data-jav-presenter-band") ?? "" }; })()`);
      expect(N, band.msg === "Cerraste la ventana del público." && band.buttons.join("|") === "Abrir de nuevo|Presentar aquí" && band.kind === "closed", `banda: ${fmt(band)}`);
      expect(N, band.chip === "Público: esta ventana", `chip: «${band.chip}»`);
      expect(N, (await counter(p)) === "2 / 5", `la presentación perdió el sitio: ${await counter(p)}`);
      notes[N] = band.msg;
    },
    async (p) => {
      const N = "present-audience-closed";
      await rclick(p, btnByText("Abrir de nuevo"), "«Abrir de nuevo»");
      await p.wait(600);
      const aud = await audienceTab();
      expect(N, !(await p.eval<boolean>(`!!document.querySelector("[data-jav-presenter-band]")`)), "«Abrir de nuevo» dejó la banda");
      expect(N, (await aud.eval<string>(SLIDE_ID)) === "s8-2" && (await counter(p)) === "2 / 5", `reabierta en ${await aud.eval<string>(SLIDE_ID)} / ${await counter(p)}`);
      await shotAs(p, `${N}-reopened`);
    },
  );

  // ——— Teclas, Esc por niveles, cámara y herramientas ———

  states["present-keys"] = st(
    "Teclas: V alterna la vista del presentador y la diapositiva; P pausa el temporizador; ? abre «Atajos de la presentación» (Esc la cierra); dígitos + ↵ van a la diapositiva (chip «Ir a N ↵», «No hay diapositiva 40»); ninguna tecla llega al editor (cero ops, herramienta y documento intactos)",
    async (p) => {
      const N = "present-keys";
      const doc = await createFixture(p);
      await p.click('[role="listbox"][aria-label="Diapositivas"] [role="option"]:nth-child(1)');
      await p.wait(250);
      await p.eval(ctx.watchOps);
      const tool0 = await p.eval<string>(`[...document.querySelectorAll('[role="group"][aria-label^="Herramientas"]:not([data-jav-present-tools]) button[aria-pressed="true"]')].map((b) => b.getAttribute("aria-label")).join()`);
      const upd0 = await updatedAt(doc);
      await startSingle(p);
      await type(p, "v");
      await p.wait(300);
      expect(N, (await viewOf(p)) === "presenter" && (await announce(p)) === "Vista del presentador", `V: ${await viewOf(p)} «${await announce(p)}»`);
      await type(p, "p");
      await p.wait(200);
      expect(N, /en pausa/.test(await p.eval<string>(`${PRES}.querySelector('[role="timer"]')?.getAttribute("aria-label") ?? ""`)) && (await announce(p)) === "Temporizador en pausa", "P no pausó el temporizador");
      await type(p, "p");
      await type(p, "v");
      await p.wait(300);
      expect(N, (await viewOf(p)) === "audience" && (await announce(p)) === "Diapositiva en esta ventana", `V de vuelta: ${await viewOf(p)} «${await announce(p)}»`);
      // Ayuda.
      await press(p, "Help");
      await p.wait(250);
      const help = await p.eval<{ role: string | null; title: string; rows: number; focus: string }>(`(() => { const h = document.querySelector("[data-jav-present-help]"); return { role: h?.getAttribute("role") ?? null, title: h?.querySelector("h2")?.textContent ?? "", rows: h?.querySelectorAll("dl > div").length ?? 0, focus: document.activeElement?.getAttribute("aria-label") ?? "" }; })()`);
      expect(N, help.role === "dialog" && help.title === "Atajos de la presentación" && help.rows >= 15 && help.focus === "Cerrar", `ayuda: ${fmt(help)}`);
      await shotAs(p, `${N}-help`);
      await press(p, "Esc");
      await p.wait(250);
      expect(N, !(await p.eval<boolean>(`!!document.querySelector("[data-jav-present-help]")`)) && (await isOn(p)), "Esc no cerró solo la ayuda");
      // Ir a N.
      await type(p, "3");
      await p.wait(200);
      const chip = await p.eval<string>(`document.querySelector("[data-jav-present-goto]")?.textContent.replace(/\\s+/g, " ").trim() ?? ""`);
      expect(N, chip === "Ir a 3↵", `chip: «${chip}»`);
      await press(p, "Enter");
      await p.wait(400);
      expect(N, (await counter(p)) === "3 / 5" && (await announce(p)) === "Diapositiva 3 de 5: La solución", `ir a 3: ${await counter(p)} «${await announce(p)}»`);
      await type(p, "4");
      await type(p, "0");
      await press(p, "Enter");
      await p.wait(300);
      expect(N, (await announce(p)) === "No hay diapositiva 40" && (await counter(p)) === "3 / 5", `ir a 40: «${await announce(p)}» ${await counter(p)}`);
      await shotAs(p, `${N}-nodiapo`);
      // Con el número a medias el chip caduca solo.
      await type(p, "2");
      await p.wait(2400);
      expect(N, !(await p.eval<boolean>(`!!document.querySelector("[data-jav-present-goto]")`)), "el número tecleado no caducó");
      // Teclas del editor que no deben llegar: nada de herramientas, nada de borrar, nada de notas.
      for (const k of ["n", "r", "o", "k", "i", "h"]) await type(p, k);
      await press(p, "Delete");
      await press(p, "Backspace");
      await p.wait(300);
      const ops = await ctx.takeOps(p);
      expect(N, ops.length === 0, `teclas de la presentación enviaron ops: ${fmt(ops)}`);
      await press(p, "Home");
      await p.wait(200);
      await press(p, "Esc");
      await p.wait(400);
      expect(N, !(await isOn(p)), "Esc no terminó");
      const tool1 = await p.eval<string>(`[...document.querySelectorAll('[role="group"][aria-label^="Herramientas"]:not([data-jav-present-tools]) button[aria-pressed="true"]')].map((b) => b.getAttribute("aria-label")).join()`);
      expect(N, tool1 === tool0, `la herramienta cambió: «${tool0}» → «${tool1}»`);
      expect(N, (await updatedAt(doc)) === upd0, "el documento cambió durante la presentación");
      const survivors = (await rpc<{ nodes: { id: string }[] }>("getNodes", { docId: doc, ids: SLIDES.map((x) => x.id), depth: 0 })).nodes.length;
      expect(N, survivors === 5, `faltan diapositivas en el documento tras Supr/⌫: ${survivors}`);
      // Dejar la presentación abierta para la captura final.
      await startSingle(p);
      await press(p, "Help");
      await p.wait(300);
      notes[N] = `herramienta «${tool0}» intacta; documento sin cambios; 0 ops`;
    },
  );

  states["present-escape-levels"] = st(
    "D10: Esc sube UN nivel cada vez: ayuda › número tecleado › herramienta › zoom (encajar) › terminar; cada pulsación hace solo una cosa",
    async (p) => {
      const N = "present-escape-levels";
      await createFixture(p);
      await startSingle(p);
      await type(p, "l");
      await press(p, "Plus");
      await p.wait(400);
      await type(p, "2");
      await press(p, "Help");
      await p.wait(300);
      const base = await p.eval<Cam>(`(() => { const st = ${STAGE}; const w = ${WORLD}; const m = /matrix\\(([^)]+)\\)/.exec(w.style.transform); const [a, , , , tx, ty] = m[1].split(",").map(Number); return { s: a, tx, ty, vw: st.clientWidth, vh: st.clientHeight }; })()`);
      const snapshot = () =>
        p.eval<{ help: boolean; goto: boolean; laser: boolean; on: boolean; s: number }>(`(() => { const m = /matrix\\(([^)]+)\\)/.exec(${WORLD}?.style.transform ?? ""); return { help: !!document.querySelector("[data-jav-present-help]"), goto: !!document.querySelector("[data-jav-present-goto]"), laser: ${toolOn("Láser")}, on: !!${PRES}, s: m ? Number(m[1].split(",")[0]) : 0 }; })()`);
      const s0 = await snapshot();
      expect(N, s0.help && s0.goto && s0.laser && s0.on && s0.s > 0, `punto de partida: ${fmt(s0)}`);
      const z0 = s0.s;
      await press(p, "Esc");
      await p.wait(350);
      const s1 = await snapshot();
      expect(N, !s1.help && s1.goto && s1.laser && s1.on && Math.abs(s1.s - z0) < 1e-6, `Esc 1 (ayuda): ${fmt(s1)}`);
      await press(p, "Esc");
      await p.wait(350);
      const s2 = await snapshot();
      expect(N, !s2.goto && s2.laser && s2.on && Math.abs(s2.s - z0) < 1e-6, `Esc 2 (número): ${fmt(s2)}`);
      await press(p, "Esc");
      await p.wait(350);
      const s3 = await snapshot();
      expect(N, !s3.laser && s3.on && Math.abs(s3.s - z0) < 1e-6 && (await announce(p)) === "Herramienta desactivada", `Esc 3 (herramienta): ${fmt(s3)} «${await announce(p)}»`);
      await press(p, "Esc");
      await p.wait(500);
      const s4 = await snapshot();
      expect(N, s4.on && Math.abs(s4.s - base.s / 1.25) < 0.01 * base.s && (await announce(p)) === "Vista completa", `Esc 4 (zoom): ${fmt(s4)} «${await announce(p)}»`);
      notes[N] = "ayuda › número › herramienta › zoom comprobados uno a uno; el quinto Esc termina (en after)";
    },
    async (p) => {
      const N = "present-escape-levels";
      await press(p, "Esc");
      await p.wait(400);
      expect(N, !(await isOn(p)), "el quinto Esc no terminó la presentación");
    },
  );

  states["present-zoom"] = st(
    "Zoom: + + acerca ×1,25 por pulsación (anuncia «Zoom 156 %»); arrastrar panea sin salirse de la diapositiva; Z encaja («Vista completa»); el zoom se detiene en 8× y no baja de 1×",
    async (p) => {
      const N = "present-zoom";
      await createFixture(p);
      await startSingle(p);
      const base = await camera(p);
      await press(p, "Plus");
      await p.wait(350);
      await press(p, "Plus");
      await p.wait(450);
      const c2 = await camera(p);
      const z2 = c2.s / base.s;
      expect(N, Math.abs(z2 - 1.5625) < 0.02 && (await announce(p)) === "Zoom 156 %", `++: ×${z2.toFixed(3)} «${await announce(p)}»`);
      const r = await stageRect(p);
      const cx = r.l + r.w / 2;
      const cy = r.t + r.h / 2;
      await mouse(p, "mouseMoved", cx, cy);
      await mouse(p, "mousePressed", cx, cy);
      for (let i = 1; i <= 6; i++) await mouse(p, "mouseMoved", cx - i * 12, cy - i * 8, true);
      await mouse(p, "mouseReleased", cx - 72, cy - 48, true);
      await p.wait(300);
      const c3 = await camera(p);
      expect(N, Math.abs(c3.tx - c2.tx) > 20 && Math.abs(c3.s - c2.s) < 1e-6, `arrastre: tx ${c2.tx.toFixed(1)} → ${c3.tx.toFixed(1)}`);
      expect(N, (await counter(p)) === "1 / 5", `arrastrar avanzó de diapositiva: ${await counter(p)}`);
      // Arrastres largos hacia los dos lados: la cámara nunca sale de la diapositiva (0…1280 × 0…720).
      const inside = async (what: string) => {
        const c = camRect(await camera(p), base);
        expect(N, c.x >= -0.6 && c.y >= -0.6 && c.x + c.w <= 1280.6 && c.y + c.h <= 720.6, `${what}: cámara fuera de la diapositiva ${fmt({ x: +c.x.toFixed(1), y: +c.y.toFixed(1), w: +c.w.toFixed(1), h: +c.h.toFixed(1) })}`);
        return c;
      };
      for (const [dx, dy] of [[1, 1], [-1, -1], [1, -1], [-1, 1]] as const) {
        await mouse(p, "mouseMoved", cx - dx * 300, cy - dy * 200);
        await mouse(p, "mousePressed", cx - dx * 300, cy - dy * 200);
        for (let k = 1; k <= 10; k++) await mouse(p, "mouseMoved", cx - dx * 300 + dx * k * 60, cy - dy * 200 + dy * k * 40, true);
        await mouse(p, "mouseReleased", cx + dx * 300, cy + dy * 200, true);
        await p.wait(200);
        await inside(`paneo extremo (${dx},${dy})`);
      }
      await press(p, "Plus");
      await p.wait(400);
      await type(p, "z");
      await p.wait(500);
      const cz = await camera(p);
      expect(N, Math.abs(cz.s - base.s) < 1e-6 && (await announce(p)) === "Vista completa", `Z: escala ${cz.s} frente a ${base.s} «${await announce(p)}»`);
      // Tope de 8×.
      for (let i = 0; i < 16; i++) {
        await press(p, "Plus");
        await p.wait(190);
      }
      await p.wait(300);
      const cm = await camera(p);
      const zm = cm.s / base.s;
      expect(N, zm <= 8.001 && zm > 7.9 && (await announce(p)) === "Zoom 800 %", `tope: ×${zm.toFixed(3)} «${await announce(p)}»`);
      const lim = await p.eval<boolean>(`document.querySelector('[data-jav-present-tools] button[aria-label="Acercar"]')?.getAttribute("aria-disabled") === "true"`);
      expect(N, lim, "«Acercar» no se desactivó en el máximo");
      await inside("8×");
      // Zoom con rueda al puntero (⌘ + rueda) y por debajo de 1× no baja.
      await type(p, "z");
      await p.wait(500);
      for (let i = 0; i < 3; i++) {
        await press(p, "Minus");
        await p.wait(100);
      }
      const cf = await camera(p);
      expect(N, Math.abs(cf.s - base.s) < 1e-6, `alejar por debajo de 1×: escala ${cf.s}`);
      await press(p, "Plus");
      await p.wait(300);
      await press(p, "Plus");
      await p.wait(450);
      await p.move(4, 4);
      notes[N] = `×${z2.toFixed(2)} tras ++; tope ×${zm.toFixed(2)}; paneo acotado en 4 direcciones`;
    },
  );

  states["present-tour"] = st(
    "T: tour por el lienzo. Avanzar viaja de un frame al siguiente en ~450 ms con transformaciones intermedias (a 200 ms ni en el origen ni en el destino); `-reduced` salta sin viaje; T vuelve a las diapositivas",
    async (p) => {
      const N = "present-tour";
      await createFixture(p);
      await startSingle(p);
      await type(p, "t");
      await p.wait(700);
      expect(N, (await announce(p)) === "Tour por el lienzo" && (await p.eval<boolean>(toolOn("Tour por el lienzo"))), `T: «${await announce(p)}»`);
      const roots = await p.eval<number>(`document.querySelectorAll("[data-jav-present-world] > [data-jav-id]").length`);
      expect(N, roots >= 2, `el tour pinta ${roots} raíces (se esperaban varias)`);
      await shotAs(p, `${N}-start`);
      const rest0 = await worldTransform(p);
      await p.eval(`(() => { window.__s8Samples = []; const t0 = performance.now(); const f = () => { const w = document.querySelector("[data-jav-present-world]"); window.__s8Samples.push([performance.now() - t0, w ? w.style.transform : ""]); if (performance.now() - t0 < 1100) requestAnimationFrame(f); }; f(); return true; })()`);
      await press(p, "Right");
      await p.wait(1200);
      const s = await p.eval<[number, string][]>(`window.__s8Samples`);
      const changes = s.filter((v, i) => i > 0 && v[1] !== s[i - 1]![1]);
      expect(N, changes.length >= 8, `solo ${changes.length} cambios de transform en el viaje (no hay animación)`);
      const t0 = changes[0]?.[0] ?? 0;
      const t1 = changes[changes.length - 1]?.[0] ?? 0;
      const dur = t1 - t0;
      expect(N, dur >= 380 && dur <= 620, `duración del viaje ${dur.toFixed(0)} ms (esperados ~450)`);
      const mid = s.find((v) => v[0] >= t0 + 200);
      const rest1 = s[s.length - 1]![1];
      expect(N, !!mid && mid[1] !== rest0 && mid[1] !== rest1, `a 200 ms la cámara ya estaba en el origen o el destino: ${mid?.[1]}`);
      expect(N, rest1 !== rest0 && (await counter(p)) === "2 / 5", `destino: ${await counter(p)}`);
      notes[N] = `viaje ${dur.toFixed(0)} ms con ${changes.length} fotogramas distintos; ${roots} raíces pintadas`;
    },
    async (p) => {
      const N = "present-tour";
      // Movimiento reducido: el viaje es un salto (como mucho dos valores distintos).
      await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      await p.wait(300);
      const before = await worldTransform(p);
      await p.eval(`(() => { window.__s8Samples = []; const t0 = performance.now(); const f = () => { const w = document.querySelector("[data-jav-present-world]"); window.__s8Samples.push([performance.now() - t0, w ? w.style.transform : ""]); if (performance.now() - t0 < 900) requestAnimationFrame(f); }; f(); return true; })()`);
      await press(p, "Right");
      await p.wait(1000);
      const s = await p.eval<[number, string][]>(`window.__s8Samples`);
      const distinct = new Set(s.map((v) => v[1])).size;
      expect(N, distinct <= 2 && s[s.length - 1]![1] !== before, `reducido: ${distinct} transformaciones distintas (esperadas ≤ 2: antes y después)`);
      await shotAs(p, `${N}-reduced`);
      await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
      await type(p, "t");
      await p.wait(600);
      expect(N, (await announce(p)) === "Diapositivas" && !(await p.eval<boolean>(toolOn("Tour por el lienzo"))), `T de vuelta: «${await announce(p)}»`);
    },
  );

  states["present-laser"] = st(
    "L: láser. El punto sigue al puntero 1:1 (±3 px) con su estela de ~250 ms; no envía ops; al salir del escenario se oculta; `-reduced` solo el punto, sin estela",
    async (p) => {
      const N = "present-laser";
      const doc = await createFixture(p);
      const upd0 = await updatedAt(doc);
      await startSingle(p);
      await type(p, "l");
      expect(N, (await announce(p)) === "Láser activado" && (await p.eval<boolean>(toolOn("Láser"))), `L: «${await announce(p)}»`);
      const r = await stageRect(p);
      const path: { x: number; y: number }[] = [];
      for (let i = 0; i < 10; i++) path.push({ x: r.l + r.w * (0.25 + i * 0.05), y: r.t + r.h * (0.35 + (i % 3) * 0.04) });
      for (const q of path) {
        await mouse(p, "mouseMoved", q.x, q.y);
        await p.wait(25);
      }
      await p.wait(70);
      const last = path[path.length - 1]!;
      const dot = await p.eval<{ x: number; y: number } | null>(`(() => { const e = document.querySelector("[data-jav-present-laser]"); if (!e) return null; const rr = e.querySelector("span:last-child").getBoundingClientRect(); return { x: rr.left + rr.width / 2, y: rr.top + rr.height / 2 }; })()`);
      expect(N, !!dot && Math.abs(dot.x - last.x) <= 3 && Math.abs(dot.y - last.y) <= 3, `punto en ${fmt(dot)}, puntero en ${fmt(last)}`);
      const trail = await p.eval<number>(`document.querySelectorAll("g.animate-present-trail line").length`);
      expect(N, trail >= 2, `estela con ${trail} tramos`);
      await shotAs(p, N);
      const cur = await p.eval<string>(`getComputedStyle(${STAGE}).cursor`);
      expect(N, cur === "none", `cursor del escenario con láser: ${cur}`);
      // Fuera del escenario (sobre la barra de herramientas) se oculta.
      const bar = await center(p, TOOLS, "la barra de herramientas");
      await p.move(bar.x, bar.y);
      await p.wait(350);
      expect(N, !(await p.eval<boolean>(`!!document.querySelector("[data-jav-present-laser]")`)), "el láser sigue tras salir del escenario");
      expect(N, (await ctx.takeOps(p)).length === 0 && (await updatedAt(doc)) === upd0, "el láser envió ops o cambió el documento");
      // Vuelve al escenario y queda quieto: se apaga solo a los 2 s.
      await mouse(p, "mouseMoved", r.l + r.w * 0.5, r.t + r.h * 0.5);
      await p.wait(150);
      expect(N, await p.eval<boolean>(`!!document.querySelector("[data-jav-present-laser]")`), "el láser no volvió");
      await p.wait(2400);
      expect(N, !(await p.eval<boolean>(`!!document.querySelector("[data-jav-present-laser]")`)), "el láser no se apagó tras 2 s quieto");
      for (const q of path) {
        await mouse(p, "mouseMoved", q.x, q.y);
        await p.wait(25);
      }
      notes[N] = `punto a ≤3 px del puntero; estela ${trail} tramos; se oculta al salir y a los 2 s quieto`;
    },
    async (p) => {
      const N = "present-laser";
      await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      await p.wait(400);
      const r = await stageRect(p);
      for (let i = 0; i < 8; i++) {
        await mouse(p, "mouseMoved", r.l + r.w * (0.3 + i * 0.05), r.t + r.h * 0.45);
        await p.wait(25);
      }
      await p.wait(70);
      const rd = await p.eval<{ dot: boolean; trail: boolean }>(`(() => { const t = [...document.querySelectorAll("svg")].filter((s) => s.querySelector("g.animate-present-trail")); return { dot: !!document.querySelector("[data-jav-present-laser]"), trail: t.some((s) => getComputedStyle(s).display !== "none" && s.querySelectorAll("line").length > 0) }; })()`);
      expect(N, rd.dot && !rd.trail, `con movimiento reducido: ${fmt(rd)}`);
      await shotAs(p, `${N}-reduced`);
      await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    },
  );

  states["present-draw"] = st(
    "D: un trazo con el puntero (tinta present-ink), cambiar de diapositiva y volver conserva la tinta; E la borra («Dibujos borrados»); cero ops en el socket y el documento intacto",
    async (p) => {
      const N = "present-draw";
      const doc = await createFixture(p);
      const upd0 = await updatedAt(doc);
      await p.eval(ctx.watchOps);
      await startSingle(p);
      await type(p, "d");
      expect(N, (await announce(p)) === "Dibujar activado. E borra los dibujos de esta diapositiva." && (await p.eval<boolean>(toolOn("Dibujar"))), `D: «${await announce(p)}»`);
      expect(N, (await p.eval<string>(`getComputedStyle(${STAGE}).cursor`)) === "crosshair", "el cursor de dibujar no es crosshair");
      const r = await stageRect(p);
      await drawStroke(p, { x: r.l + r.w * 0.25, y: r.t + r.h * 0.4 }, { x: r.l + r.w * 0.7, y: r.t + r.h * 0.6 }, 12);
      expect(N, (await inkPaths(p)) === 1, `trazos tras dibujar: ${await inkPaths(p)}`);
      const stroke = await p.eval<{ color: string; width: number }>(`(() => { const g = document.querySelector("[data-jav-present-ink] g"); const path = g.querySelector("path"); return { color: getComputedStyle(path).stroke, width: parseFloat(path.getAttribute("stroke-width")) }; })()`);
      expect(N, stroke.color === "rgb(255, 59, 48)", `color de la tinta: ${stroke.color}`);
      expect(N, (await counter(p)) === "1 / 5", `dibujar avanzó de diapositiva: ${await counter(p)}`);
      // Otra diapositiva: sin tinta; al volver, vuelve.
      await press(p, "Right");
      await p.wait(400);
      expect(N, (await inkPaths(p)) === 0, `la tinta se vio en otra diapositiva: ${await inkPaths(p)}`);
      await drawStroke(p, { x: r.l + r.w * 0.3, y: r.t + r.h * 0.3 }, { x: r.l + r.w * 0.5, y: r.t + r.h * 0.4 });
      expect(N, (await inkPaths(p)) === 1, "no dibujó en la segunda diapositiva");
      await press(p, "Left");
      await p.wait(400);
      expect(N, (await inkPaths(p)) === 1, `al volver no está la tinta de la primera: ${await inkPaths(p)}`);
      const ops = await ctx.takeOps(p);
      expect(N, ops.length === 0 && (await updatedAt(doc)) === upd0, `dibujar envió ops (${fmt(ops)}) o cambió el documento`);
      notes[N] = `${(await inkPaths(p))} trazo(s) por diapositiva; 0 ops; documento sin cambios; trazo de ${stroke.width.toFixed(1)} px de mundo`;
    },
    async (p) => {
      const N = "present-draw";
      await type(p, "e");
      await p.wait(250);
      expect(N, (await inkPaths(p)) === 0 && (await announce(p)) === "Dibujos borrados", `E: ${await inkPaths(p)} trazos «${await announce(p)}»`);
      await press(p, "Right");
      await p.wait(350);
      expect(N, (await inkPaths(p)) === 1, "E borró también la tinta de la otra diapositiva");
      const blocked = await p.eval<string>(`document.querySelector('[data-jav-present-tools] button[aria-label="Borrar dibujos"]')?.getAttribute("aria-disabled") ?? ""`);
      expect(N, blocked === "", "«Borrar dibujos» está desactivado en una diapositiva con tinta");
      await press(p, "Left");
      await p.wait(350);
      expect(N, (await p.eval<string>(`document.querySelector('[data-jav-present-tools] button[aria-label="Borrar dibujos"]')?.getAttribute("aria-disabled") ?? ""`)) === "true", "«Borrar dibujos» debería desactivarse sin tinta");
      expect(N, (await ctx.takeOps(p)).length === 0, "borrar envió ops");
    },
  );

  states["present-spotlight"] = st(
    "S: foco. Oscurece todo (present-dim) salvo un círculo de radio 12 % del lado menor de lo visible centrado en el puntero; L y S se excluyen; sin ops",
    async (p) => {
      const N = "present-spotlight";
      const doc = await createFixture(p);
      const upd0 = await updatedAt(doc);
      await startSingle(p);
      await type(p, "l");
      await type(p, "s");
      await p.wait(200);
      expect(N, (await announce(p)) === "Foco activado" && (await p.eval<boolean>(toolOn("Foco"))) && !(await p.eval<boolean>(toolOn("Láser"))), `S tras L: «${await announce(p)}», láser ${await p.eval<boolean>(toolOn("Láser"))}`);
      const r = await stageRect(p);
      const at = { x: r.l + r.w * 0.55, y: r.t + r.h * 0.5 };
      await mouse(p, "mouseMoved", at.x - 20, at.y);
      await p.wait(40);
      await mouse(p, "mouseMoved", at.x, at.y);
      await p.wait(200);
      const sp = await p.eval<{ bg: string; slideW: number; slideH: number } | null>(`(() => { const e = document.querySelector("[data-jav-present-spotlight]"); const l = document.querySelector("[data-jav-present-world] > div").getBoundingClientRect(); return e ? { bg: e.style.background, slideW: l.width, slideH: l.height } : null; })()`);
      expect(N, !!sp, "no hay capa de foco");
      const m = /circle at ([\d.]+)px ([\d.]+)px, transparent ([\d.]+)px/.exec(sp?.bg ?? "");
      const radius = Number(m?.[3] ?? 0);
      const wantR = sp ? 0.12 * Math.min(sp.slideW, sp.slideH) : 0;
      expect(N, !!m && Math.abs(Number(m[1]) - (at.x - r.l)) <= 3 && Math.abs(Number(m[2]) - (at.y - r.t)) <= 3, `centro del foco ${m?.[1]},${m?.[2]} frente al puntero ${(at.x - r.l).toFixed(0)},${(at.y - r.t).toFixed(0)}`);
      expect(N, Math.abs(radius - wantR) <= 2, `radio ${radius}px (esperado ~${wantR.toFixed(1)} = 12 % de ${Math.min(sp?.slideW ?? 0, sp?.slideH ?? 0).toFixed(0)})`);
      expect(N, /present-dim/.test(sp?.bg ?? ""), `el velo no usa el token present-dim: ${sp?.bg}`);
      expect(N, (await ctx.takeOps(p)).length === 0 && (await updatedAt(doc)) === upd0, "el foco envió ops");
      notes[N] = `radio ${radius}px = 12 % de ${Math.min(sp?.slideW ?? 0, sp?.slideH ?? 0).toFixed(0)}`;
    },
  );

  states["present-ink-limit"] = st(
    "Tope de tinta: 100 trazos por diapositiva; el 101 no se dibuja y se anuncia «Límite de dibujo en esta diapositiva: borra con E para seguir»; E libera el tope y se puede dibujar otra vez",
    async (p) => {
      const N = "present-ink-limit";
      await createFixture(p);
      await startSingle(p);
      await type(p, "d");
      const r = await stageRect(p);
      for (let i = 0; i < 101; i++) {
        const x0 = r.l + 40 + (i % 25) * 24;
        const y0 = r.t + 60 + Math.floor(i / 25) * 70;
        await mouse(p, "mouseMoved", x0, y0);
        await mouse(p, "mousePressed", x0, y0);
        await mouse(p, "mouseMoved", x0 + 10, y0 + 18, true);
        await mouse(p, "mouseMoved", x0 + 16, y0 + 40, true);
        await mouse(p, "mouseReleased", x0 + 16, y0 + 40, true);
        if (i === 99) {
          await p.wait(150);
          expect(N, (await inkPaths(p)) === 100 && (await announce(p)) !== "Límite de dibujo en esta diapositiva: borra con E para seguir", `con 100: ${await inkPaths(p)} trazos, «${await announce(p)}»`);
        }
      }
      await p.wait(250);
      const paths = await inkPaths(p);
      expect(N, paths === 100, `trazos tras 101 intentos: ${paths}`);
      expect(N, (await announce(p)) === "Límite de dibujo en esta diapositiva: borra con E para seguir", `anuncio: «${await announce(p)}»`);
      notes[N] = `${paths} trazos; «${await announce(p)}»`;
    },
    async (p) => {
      const N = "present-ink-limit";
      await type(p, "e");
      await p.wait(250);
      const r = await stageRect(p);
      await drawStroke(p, { x: r.l + r.w * 0.3, y: r.t + r.h * 0.5 }, { x: r.l + r.w * 0.6, y: r.t + r.h * 0.5 });
      expect(N, (await inkPaths(p)) === 1, `tras E no se puede dibujar: ${await inkPaths(p)}`);
    },
  );

  // ——— Agentes: notas escritas por RPC ———

  const CANARY = "CANARIO-S8-NOTAS";
  states["present-agent"] = st(
    "Un agente («Claude») escribe `speakerNotes` por jav_batch_design (RPC): la vista del presentador las enseña en vivo (y al quitarlas con null vuelve el texto de «sin notas»); jav_get_nodes las devuelve; exportHtml y exportReact no llevan el canario",
    async (p) => {
      const N = "present-agent";
      const doc = await createFixture(p);
      await startPresenter(p, false);
      await press(p, "Right");
      await p.wait(400);
      expect(N, (await counter(p)) === "2 / 5", `no estoy en la diapositiva 2: ${await counter(p)}`);
      const before = await p.eval<string>(`${NOTES_PANE}.textContent.trim().slice(0, 40)`);
      expect(N, before.startsWith("Abre con una pregunta"), `notas de partida: «${before}»`);
      const TEXT = `Dato del agente ${CANARY}: abre con la cifra y pausa.\nSegunda línea.`;
      await rpc("batch", { agent: "Claude", intent: "Notas del presentador", docId: doc, ops: [{ op: "update", id: "s8-2", props: { speakerNotes: TEXT } }] });
      await until(p, `${NOTES_PANE}.textContent.includes(${fmt(CANARY)})`, 5000, "las notas del agente en la vista del presentador");
      const live = await p.eval<string>(`${NOTES_PANE}.textContent`);
      expect(N, live.trim() === TEXT, `notas en vivo: «${live.slice(0, 80)}»`);
      const got = await notesOf(doc, "s8-2");
      expect(N, got === TEXT, "jav_get_nodes no devolvió las notas");
      // Exportaciones: ni el canario ni la propiedad.
      const html1 = (await rpc<{ html: string }>("exportHtml", { docId: doc, id: "s8-2" })).html;
      const htmlPage = (await rpc<{ html: string }>("exportHtml", { docId: doc })).html;
      const react = await rpc<{ tsx?: string; css?: string }>("exportReact", { docId: doc, id: "s8-2" });
      const reactPage = await rpc<{ tsx?: string; css?: string }>("exportReact", { docId: doc, ids: SLIDES.map((x) => x.id) });
      const blob = [html1, htmlPage, react.tsx ?? "", react.css ?? "", reactPage.tsx ?? "", reactPage.css ?? ""];
      expect(N, blob.every((s) => s.length > 100 && !s.includes(CANARY) && !/speakerNotes|speaker-notes/i.test(s)), `exportación con notas: ${blob.map((s) => `${s.length}:${s.includes(CANARY)}`).join(",")}`);
      // El agente las quita.
      await rpc("batch", { agent: "Claude", docId: doc, ops: [{ op: "update", id: "s8-2", props: { speakerNotes: null } }] });
      await until(p, `${NOTES_PANE}.textContent.trim().startsWith("Esta diapositiva no tiene notas")`, 5000, "el texto de «sin notas» tras quitar las notas");
      // Y las vuelve a escribir para la captura.
      await rpc("batch", { agent: "Claude", docId: doc, ops: [{ op: "update", id: "s8-2", props: { speakerNotes: TEXT } }] });
      await until(p, `${NOTES_PANE}.textContent.includes(${fmt(CANARY)})`, 5000, "las notas otra vez");
      await p.wait(300);
      notes[N] = `en vivo en ${live.length} caracteres; exportHtml/exportReact (${blob.map((s) => s.length).join("/")} B) sin canario`;
    },
  );

  states["present-hostile"] = st(
    "Notas hostiles: `<script>`/`<img onerror>`/enlaces `javascript:` se ven como texto en la vista del presentador (sin nodos ni efectos); 4000 caracteres sin espacios no desbordan; el RPC rechaza 5001 caracteres, caracteres de control, notas en un rect, en un override y desde un agente de grupo ajeno, sin tocar el documento",
    async (p) => {
      const N = "present-hostile";
      const extra = [
        { id: "s8-comp", type: "frame", name: "Componente", reusable: true, x: 0, y: 1200, width: 240, height: 80, fill: "#FFFFFF", children: [{ id: "s8-comp-label", type: "text", text: "Etiqueta", fontSize: 20, color: "#111111" }] },
        { id: "s8-inst", type: "instance", ref: "s8-comp", x: 400, y: 1200 },
      ];
      const doc = await createFixture(p, { extra });
      const XSS = `<script>window.__s8pwn=1</script><img src=x onerror="window.__s8pwn=2"> **negrita** [enlace](javascript:alert(1)) <a href="javascript:alert(3)">x</a> &lt;b&gt;`;
      await rpc("batch", { agent: "Claude", docId: doc, ops: [{ op: "update", id: "s8-2", props: { speakerNotes: XSS } }] });
      const LONGWORD = "A".repeat(4000);
      await rpc("batch", { agent: "Claude", docId: doc, ops: [{ op: "update", id: "s8-3", props: { speakerNotes: LONGWORD } }] });
      await startPresenter(p, false);
      await press(p, "Right");
      await p.wait(500);
      const view = await p.eval<{ text: string; nodes: number; pwn: unknown }>(`({ text: ${NOTES_PANE}.textContent, nodes: ${NOTES_PANE}.querySelectorAll("script, img, a, b, strong, iframe").length, pwn: window.__s8pwn ?? null })`);
      expect(N, view.text.trim() === XSS && view.nodes === 0 && view.pwn === null, `notas hostiles: texto ${view.text === XSS}, ${view.nodes} nodos, __s8pwn=${view.pwn}`);
      await shotAs(p, N);
      await press(p, "Right");
      await p.wait(500);
      const over = await p.eval<{ sw: number; cw: number; dlg: boolean }>(`({ sw: ${NOTES_PANE}.scrollWidth, cw: ${NOTES_PANE}.clientWidth, dlg: ${PRES}.scrollWidth <= ${PRES}.clientWidth + 1 })`);
      expect(N, over.sw <= over.cw + 1 && over.dlg, `4000 caracteres sin espacios desbordan: scrollWidth ${over.sw} / clientWidth ${over.cw}`);
      await shotAs(p, `${N}-long`);
      await press(p, "Esc");
      await p.wait(400);
      // Rechazos del RPC: ninguno cambia el documento.
      const upd0 = await updatedAt(doc);
      const reject = (ops: Record<string, unknown>[], agent = "Claude") => rpc("batch", { agent, docId: doc, ops }).then(() => "ACEPTADO", (e: Error) => e.message);
      const cases: [string, string][] = [
        ["5001 caracteres", await reject([{ op: "update", id: "s8-1", props: { speakerNotes: "x".repeat(5001) } }])],
        ["carácter de control", await reject([{ op: "update", id: "s8-1", props: { speakerNotes: "a\u0007b" } }])],
        ["en un rect", await reject([{ op: "update", id: "s8-1-b", props: { speakerNotes: "nota" } }])],
        ["en un texto", await reject([{ op: "update", id: "s8-1-t", props: { speakerNotes: "nota" } }])],
        ["en un override", await reject([{ op: "update", id: "s8-inst/s8-comp-label", props: { speakerNotes: "nota" } }])],
        ["en una instancia", await reject([{ op: "update", id: "s8-inst", props: { speakerNotes: "nota" } }])],
        ["insert de rect con notas", await reject([{ op: "insert", node: { id: "s8-bad", type: "rect", width: 10, height: 10, speakerNotes: "nota" } }])],
        ["tipo no cadena", await reject([{ op: "update", id: "s8-1", props: { speakerNotes: 5 } }])],
        ["agente de grupo ajeno", await reject([{ op: "update", id: "s8-1", props: { speakerNotes: "nota" } }], "Zoe · Diseñador")],
      ];
      for (const [what, msg] of cases) expect(N, msg !== "ACEPTADO" && msg.length > 0, `el RPC aceptó: ${what}`);
      expect(N, cases[8]![1].includes("solo puede trabajar en"), `agente de grupo ajeno: «${cases[8]![1]}»`);
      expect(N, (await updatedAt(doc)) === upd0, "algún rechazo dejó cambios en el documento");
      expect(N, (await notesOf(doc, "s8-2")) === XSS, "las notas hostiles cambiaron");
      // Exactamente 5000 caracteres sí entran.
      const ok = await reject([{ op: "update", id: "s8-5", props: { speakerNotes: "y".repeat(5000) } }]);
      expect(N, ok === "ACEPTADO", `5000 caracteres exactos rechazados: «${ok}»`);
      notes[N] = cases.map(([w, m]) => `${w}: ${m.slice(0, 70)}`).join(" | ");
      await startPresenter(p, false);
      await press(p, "Right");
      await p.wait(500);
    },
  );

  // ——— Rendimiento ———

  states["present-perf"] = st(
    "Tour en 40 raíces y 2000 capas: 12 viajes seguidos; ms por fotograma (media, p95, máx.) y raíces pintadas en `report.json`; solo se pintan las raíces cercanas (recorte)",
    async (p) => {
      const N = "present-perf";
      const COLS = 8;
      const frames = Array.from({ length: 40 }, (_, i) => ({
        id: `s8p-${i}`,
        type: "frame",
        name: `Frame ${i + 1}`,
        x: (i % COLS) * 1400,
        y: Math.floor(i / COLS) * 820,
        width: 1280,
        height: 720,
        fill: i % 2 ? "#1E293B" : "#0F172A",
        children: Array.from({ length: 49 }, (_, k) =>
          k % 2
            ? { id: `s8p-${i}-${k}`, type: "text", text: `Texto ${i + 1}.${k}`, x: 40 + (k % 7) * 170, y: 40 + Math.floor(k / 7) * 90, fontSize: 18, color: "#E2E8F0" }
            : { id: `s8p-${i}-${k}`, type: "rect", x: 40 + (k % 7) * 170, y: 60 + Math.floor(k / 7) * 90, width: 120, height: 50, fill: k % 4 ? "#0362F3" : "#1FB98A", radius: 8 },
        ),
      }));
      if (!session) session = { start: (await list()).active };
      const { id: doc } = await rpc<{ id: string }>("createDocument", { name: NAME, template: "blank" });
      for (let i = 0; i < frames.length; i += 5) await rpc("batch", { agent: "ui-shots", docId: doc, ops: frames.slice(i, i + 5).map((node) => ({ op: "insert", node })) });
      await p.reload();
      await until(p, `document.querySelector('header button[aria-label="Documento: ${NAME}"]')`, 15_000, "el documento grande");
      await p.eval(ctx.watchOps);
      await p.wait(800);
      await startSingle(p);
      await type(p, "t");
      await p.wait(900);
      await p.eval(`(() => { const s = (window.__s8Frames = { on: false, last: 0, dts: [], long: [], maxRoots: 0, maxNodes: 0 }); try { new PerformanceObserver((l) => { if (s.on) for (const e of l.getEntries()) s.long.push(e.duration); }).observe({ type: "longtask" }); } catch {} const f = (t) => { if (s.on) { if (s.last) s.dts.push(t - s.last); s.last = t; const w = document.querySelector("[data-jav-present-world]"); if (w) { s.maxRoots = Math.max(s.maxRoots, w.querySelectorAll(":scope > [data-jav-id]").length); } } else s.last = 0; requestAnimationFrame(f); }; requestAnimationFrame(f); return true; })()`);
      const nodes = await p.eval<number>(`document.querySelectorAll("[data-jav-present-world] [data-jav-id]").length`);
      await p.eval(`(window.__s8Frames.on = true, true)`);
      const keys: KeyName[] = ["Right", "Right", "Right", "Right", "Right", "Right", "Right", "Right", "Left", "Left", "Left", "Left"];
      for (const k of keys) {
        await press(p, k);
        await p.wait(620);
      }
      await p.eval(`(window.__s8Frames.on = false, true)`);
      const s = await p.eval<{ dts: number[]; long: number[]; maxRoots: number }>(`({ dts: window.__s8Frames.dts, long: window.__s8Frames.long, maxRoots: window.__s8Frames.maxRoots })`);
      const dts = s.dts.slice().sort((a, b) => a - b);
      const mean = dts.reduce((a, b) => a + b, 0) / Math.max(1, dts.length);
      const p95 = dts[Math.floor(dts.length * 0.95)] ?? 0;
      const max = dts[dts.length - 1] ?? 0;
      const slow = dts.filter((d) => d > 50).length;
      const total = await p.eval<number>(`document.querySelectorAll("[data-jav-present-world] [data-jav-id]").length`);
      expect(N, dts.length > 100, `pocos fotogramas medidos: ${dts.length}`);
      expect(N, s.maxRoots > 0 && s.maxRoots < 40, `raíces pintadas a la vez: ${s.maxRoots} de 40 (el recorte no funciona)`);
      expect(N, s.long.length <= 3 && Math.max(0, ...s.long) <= 120, `tareas largas durante el tour: ${s.long.length} (máx. ${Math.max(0, ...s.long).toFixed(0)} ms)`);
      expect(N, mean <= 34 && p95 <= 80, `ms por fotograma del tour: media ${mean.toFixed(1)}, p95 ${p95.toFixed(1)}, máx. ${max.toFixed(1)}`);
      expect(N, (await counter(p)) === "5 / 40", `tras 8 → y 4 ←: ${await counter(p)} (esperado 5 / 40)`);
      notes[N] = `40 raíces / 2000 capas · ${keys.length} viajes · ${dts.length} fotogramas · media ${mean.toFixed(1)} ms · p95 ${p95.toFixed(1)} ms · máx. ${max.toFixed(1)} ms · >50 ms: ${slow} · tareas largas (>50 ms): ${s.long.length}${s.long.length ? ` (máx. ${Math.max(...s.long).toFixed(0)} ms)` : ""} · raíces pintadas a la vez ≤ ${s.maxRoots} · nodos visibles ${nodes}/${total}`;
    },
    undefined,
    240_000,
  );

  Object.assign(states, deckStates({ ctx, createFixture, st }));
  Object.assign(states, pptxStates({ ctx, createFixture, st }));
  Object.assign(states, transitionStates({ ctx, createFixture, startSingle, startPresenter, st }));
  return states;
}
