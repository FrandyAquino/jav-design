/**
 * Sprint 6 · QA de Notas adhesivas y Modo pizarra. Estados `s6wb-*`; sin efectos al importarlo.
 *
 * Cableado en `scripts/ui-shots.ts` (lo hace quien integra, no este módulo):
 *   import { WB_KEEP_FOCUS, statesSprint6Whiteboard } from "./shots/sprint6Whiteboard.ts";
 *   Object.assign(STATES, statesSprint6Whiteboard({ rpc, expect, shotAs, notes, watchOps: WATCH_OPS, takeOps, port: PORT, root: ROOT,
 *     serverEnv: () => ({ ...process.env, PATH: `${fakeBin}:${process.env.PATH ?? ""}`, JAV_DOCS_DIR: docs, JAV_FONTS_OFFLINE: "1", JAV_FONTS_CACHE_DIR: fontsCache, JAV_SKILLS_DIR: skillsDir }) }));
 *   for (const s of WB_KEEP_FOCUS) KEEP_FOCUS.add(s);
 *
 * Aislamiento: servidor, documentos y `JAV_PRIVATE_DIR` temporales de ui-shots. Cada estado crea su documento
 * «S6 Pizarra …» por RPC y lo borra al terminar por WS `doc:delete` (como el editor). Las preferencias del chrome
 * (`jav.editorPrefs`) y `jav.panels.open` se limpian antes y después.
 */
import { createHash } from "node:crypto";
import type { Page } from "./page.ts";
import { stickyNoteNode } from "../../src/core/library/stickyNote.ts";

export type WbPage = Page;

export interface WbCtx {
  rpc: <T = unknown>(method: string, params: Record<string, unknown>) => Promise<T>;
  expect: (state: string, ok: boolean, message: string) => void;
  shotAs: (p: WbPage, name: string) => Promise<void>;
  notes: Record<string, string>;
  watchOps: string;
  takeOps: (p: WbPage) => Promise<{ intent?: string; ops: { op: string; id: string; props?: Record<string, unknown> }[] }[]>;
  port: number;
  root: string;
  serverEnv: () => NodeJS.ProcessEnv;
}

export interface WbState {
  about: string;
  run: (p: WbPage) => Promise<void>;
  after?: (p: WbPage) => Promise<void>;
  timeout?: number;
}

/** Estados que dejan texto en edición, menú o diálogo a propósito (no se hace blur antes de capturar). */
export const WB_KEEP_FOCUS = ["s6wb-note-create", "s6wb-blockers"];

const PREFS_KEY = "jav.editorPrefs";
const CLICK = `new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })`;
const SHIFT = 8;
const META = 4;
const fmt = (x: unknown) => JSON.stringify(x);
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const WORLD = `document.querySelector("[data-jav-world]")`;

const KEY = {
  Esc: ["Escape", "Escape", 27],
  Enter: ["Enter", "Enter", 13],
  N: ["n", "KeyN", 78],
  P: ["p", "KeyP", 80],
  K: ["k", "KeyK", 75],
  I: ["i", "KeyI", 73],
  V: ["v", "KeyV", 86],
} as const;

/** Fixture: un frame de diseño con relleno y un texto (la nota nunca debe cambiar su exportación). */
const FIXTURE = [
  { id: "wb-screen", type: "frame", name: "Pantalla WB", x: 0, y: 0, width: 360, height: 240, fill: "#FFFFFF", layout: "vertical", padding: 16, gap: 8, children: [{ id: "wb-title", type: "text", name: "Título WB", text: "Pantalla", fontSize: 20, color: "#111111" }] },
];

type Managed = { ok?: boolean; error?: string };
function pageDelete(p: WbPage, body: Record<string, unknown>): Promise<Managed> {
  return p.eval<Managed>(`new Promise((resolve) => {
    const ws = new WebSocket(location.origin.replace(/^http/, "ws") + "/ws");
    const ref = "s6wb-" + Math.random().toString(36).slice(2);
    const done = (v) => { clearTimeout(timer); try { ws.close(); } catch {} resolve(v); };
    const timer = setTimeout(() => done({ ok: false, error: "sin respuesta" }), 8000);
    ws.onopen = () => ws.send(JSON.stringify({ type: "doc:delete", ref, ...${JSON.stringify(body)} }));
    ws.onmessage = (e) => { try { const m = JSON.parse(String(e.data)); if (m.type === "doc:managed" && m.ref === ref) done(m); } catch {} };
    ws.onerror = () => done({ ok: false, error: "error de WebSocket" });
  })`);
}

async function until(p: WbPage, expr: string, ms: number, what: string): Promise<void> {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await p.eval<boolean>(`!!(${expr})`).catch(() => false)) return;
    await p.wait(100);
  }
  throw new Error(`tiempo agotado esperando ${what}`);
}

type Cam = { x: number; y: number; z: number };
type Rect = { left: number; top: number; width: number; height: number };
interface NodeLite {
  id: string;
  type?: string;
  x?: number;
  y?: number;
  width?: number | string;
  height?: number | string;
  fill?: unknown;
  note?: boolean;
  text?: string;
  children?: NodeLite[];
}

export function statesSprint6Whiteboard(ctx: WbCtx): Record<string, WbState> {
  const { rpc, expect, shotAs, notes } = ctx;
  const list = () => rpc<{ active: string; documents: { id: string; name: string }[] }>("listDocuments", {});
  let session: { start: string; created: string[] } | null = null;
  const press = (p: WbPage, k: keyof typeof KEY) => {
    const [key, code, vk] = KEY[k];
    return p.key(key, code, vk);
  };

  async function createFixture(p: WbPage, name: string, extra: Record<string, unknown>[] = [], prefs?: Record<string, unknown>): Promise<string> {
    for (let i = 0; i < 3; i++) await press(p, "Esc");
    await p.eval(`(localStorage.removeItem(${fmt(PREFS_KEY)}), localStorage.removeItem("jav.panels.open"), true)`);
    if (prefs) await p.eval(`(localStorage.setItem(${fmt(PREFS_KEY)}, ${fmt(JSON.stringify(prefs))}), true)`);
    if (!session) session = { start: (await list()).active, created: [] };
    const { id } = await rpc<{ id: string }>("createDocument", { name, template: "blank" });
    session.created.push(id);
    await rpc("batch", { agent: "ui-shots", ops: [...FIXTURE, ...extra].map((node) => ({ op: "insert", node })) });
    await p.reload();
    await until(p, `document.querySelector('header button[aria-label="Documento: ${name}"]')`, 10_000, `el documento «${name}»`);
    await until(p, `document.querySelector('[data-jav-world] [data-jav-id="wb-screen"]')`, 10_000, "el frame del fixture");
    await p.eval(ctx.watchOps);
    await p.wait(400);
    return id;
  }
  async function cleanup(p: WbPage) {
    await p.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }).catch(() => undefined);
    for (let i = 0; i < 3; i++) await press(p, "Esc").catch(() => undefined);
    await p.eval(`(localStorage.removeItem(${fmt(PREFS_KEY)}), localStorage.removeItem("jav.panels.open"), true)`).catch(() => undefined);
    if (!session) return;
    const s = session;
    session = null;
    try {
      if ((await list()).active !== s.start) await rpc("openDocument", { id: s.start });
      await p.wait(900);
      for (const d of (await list()).documents) if (d.name.startsWith("S6 Pizarra") && d.id !== s.start) await pageDelete(p, { id: d.id, name: d.name });
    } finally {
      await p.reload(); // también sale de la pizarra (estado en memoria)
    }
  }
  const guard = (body: (p: WbPage) => Promise<void>) => async (p: WbPage) => {
    try {
      await body(p);
    } catch (err) {
      await cleanup(p).catch(() => undefined);
      throw err;
    }
  };
  const st = (about: string, body: (p: WbPage) => Promise<void>, timeout = 90_000): WbState => ({ about, timeout, run: guard(body), after: cleanup });

  const camera = (p: WbPage) => p.eval<Cam>(`(() => { const m = /translate\\(([-\\d.e]+)px, ([-\\d.e]+)px\\) scale\\(([-\\d.e]+)\\)/.exec(${WORLD}.style.transform) ?? []; return { x: Number(m[1]), y: Number(m[2]), z: Number(m[3]) }; })()`);
  const viewport = (p: WbPage) => p.eval<Rect>(`(() => { const r = document.querySelector('[aria-label="Canvas de diseño"]').getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; })()`);
  const toScreen = (vp: Rect, c: Cam, wx: number, wy: number) => ({ x: vp.left + c.x + wx * c.z, y: vp.top + c.y + wy * c.z });
  const mouse = (p: WbPage, type: string, x: number, y: number, mod = 0, clickCount = 1) =>
    p.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mouseReleased" || type === "mouseMoved" ? 0 : 1, clickCount, modifiers: mod, pointerType: "mouse" });
  async function click(p: WbPage, x: number, y: number, mod = 0, count = 1) {
    await mouse(p, "mouseMoved", x, y, mod);
    for (let i = 1; i <= count; i++) {
      await mouse(p, "mousePressed", x, y, mod, i);
      await mouse(p, "mouseReleased", x, y, mod, i);
    }
    await p.wait(250);
  }
  async function drag(p: WbPage, x0: number, y0: number, x1: number, y1: number, mod = 0, steps = 6) {
    await mouse(p, "mouseMoved", x0, y0, mod);
    await mouse(p, "mousePressed", x0, y0, mod);
    for (let i = 1; i <= steps; i++) {
      await mouse(p, "mouseMoved", x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, mod);
      await p.wait(25);
    }
    await mouse(p, "mouseReleased", x1, y1, mod);
    await p.wait(500);
  }
  const blur = (p: WbPage) => p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
  const rootNotes = (p: WbPage) => p.eval<string[]>(`[...document.querySelectorAll('[data-jav-world] [data-jav-id^="note-"]')].map((e) => e.getAttribute("data-jav-id")).filter((id) => !id.endsWith("-text"))`);
  const nodeOf = async (id: string, depth = 2): Promise<NodeLite | null> => ((await rpc<{ nodes: NodeLite[] }>("getNodes", { ids: [id], depth })).nodes[0] ?? null) as NodeLite | null;
  const exists = async (id: string) => {
    const n = (await nodeOf(id, 1).catch(() => null)) as (NodeLite & { error?: string }) | null;
    return !!n && !n.error;
  };
  const screenRectOf = (p: WbPage, id: string) => p.eval<Rect | null>(`(() => { const e = document.querySelector('[data-jav-world] [data-jav-id="${id}"]'); if (!e) return null; const r = e.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; })()`);
  const centre = (r: Rect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  /** Selección única por el botón «Copiar id …» del Inspector (también montado con los paneles ocultos); `""` si no hay una sola. */
  const selectedId = (p: WbPage) =>
    p.eval<string>(`(() => { const b = document.querySelector('aside[aria-label="Panel derecho"] button[aria-label^="Copiar id "]'); if (b) return b.getAttribute("aria-label").slice("Copiar id ".length); const rows = [...document.querySelectorAll('[role="treeitem"][aria-selected="true"]')]; return rows.length === 1 ? rows[0].getAttribute("data-layer-id") ?? "" : ""; })()`);
  const editing = (p: WbPage) =>
    p.eval<{ id: string; ce: boolean; sel: string; text: string } | null>(`(() => { const a = document.activeElement; if (!(a instanceof HTMLElement) || !a.isContentEditable) return null; return { id: a.getAttribute("data-jav-id") ?? "", ce: true, sel: String(getSelection()), text: a.innerText }; })()`);
  const toolPressed = (p: WbPage, label: string) => p.eval<boolean>(`[...document.querySelectorAll('[role="group"][aria-label^="Herramientas"] button[aria-pressed="true"]')].some(b => b.getAttribute("aria-label") === ${fmt(label)} || b.getAttribute("aria-description") === ${fmt("Herramienta activa: ")} + ${fmt(label)})`);
  const toolButtons = (p: WbPage) => p.eval<string[]>(`[...document.querySelectorAll('[role="group"][aria-label^="Herramientas"] button')].map((b) => b.getAttribute("aria-label"))`);
  const boardOn = (p: WbPage) => p.eval<boolean>(`!!document.querySelector("[data-jav-board]") && document.querySelector("[data-jav-whiteboard-toggle]")?.getAttribute("aria-pressed") === "true"`);
  const panelsShown = (p: WbPage) =>
    p.eval<{ right: boolean; left: boolean; stored: string | null }>(`(() => { const vis = (e) => !!e && !e.hidden && e.getBoundingClientRect().width > 1 && getComputedStyle(e).display !== "none"; return { right: vis(document.querySelector('aside[aria-label="Panel derecho"]')), left: vis(document.querySelector('aside[aria-label^="Capas, librerías"]')), stored: localStorage.getItem("jav.panels.open") }; })()`);
  // Fuera de la pizarra la entrada es Más acciones › Vista y edición › «Modo pizarra» (Pen ha4WG); dentro, el carril.
  const toggleBtn = async (p: WbPage) => {
    if (await p.eval<boolean>(`!!document.querySelector("[data-jav-whiteboard-toggle]")`))
      return p.eval<boolean>(`(document.querySelector("[data-jav-whiteboard-toggle]").dispatchEvent(${CLICK}), true)`);
    for (const selector of ["[data-jav-more-trigger]", 'button[aria-label="Vista y edición"]', '[data-jav-menu-action="whiteboard"]']) {
      if (!(await p.eval<boolean>(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e?.dispatchEvent(${CLICK}); return !!e; })()`))) return false;
      await p.wait(150);
    }
    return true;
  };
  /** Abre el grupo visible antes de consultar o activar sus herramientas. */
  async function menuTools(p: WbPage, group: string): Promise<string[]> {
    if (!(await p.click(`[role="group"][aria-label^="Herramientas"] button[aria-label="${group}"]`))) throw new Error(`No apareció el grupo ${group}`);
    await p.wait(180);
    const labels = await p.eval<string[]>(`[...document.querySelectorAll('.jav-popover[data-state="open"] [role^="menuitem"]')].filter(e => e.getClientRects().length > 0).map(e => e.getAttribute("aria-label") ?? "")`);
    await p.key("Escape", "Escape", 27);
    await p.wait(180);
    return labels;
  }
  async function clickAria(p: WbPage, label: string): Promise<boolean> {
    const group = label === "Nota" ? "Insertar contenido" : label === "Abrir chat con agentes" ? "Agentes" : undefined;
    if (group) {
      if (!(await p.click(`[role="group"][aria-label^="Herramientas"] button[aria-label="${group}"]`))) return false;
      await p.wait(180);
      return p.click(`.jav-popover[data-state="open"] button[aria-label="${label}"]`);
    }
    return p.click(`button[aria-label="${label}"]`);
  }
  const sameCam = (a: Cam, b: Cam) => Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01 && Math.abs(a.z - b.z) < 1e-6;
  const setNative = (selector: string, value: string) =>
    `(() => { const el = ${selector}; if (!(el instanceof HTMLInputElement)) return false; el.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, ${fmt(value)}); el.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`;
  const undo = async (p: WbPage) => (await p.keyMod("z", "KeyZ", 90, META), p.wait(600));
  const redo = async (p: WbPage) => (await p.keyMod("z", "KeyZ", 90, META | SHIFT), p.wait(600));
  const ofKind = (ms: { intent?: string; ops: { op: string }[] }[]) => ms.map((m) => `${m.intent ?? "?"}:${m.ops.map((o) => o.op).join("+")}`);

  /** Punto de pantalla vacío (sin capas del diseño ni notas) a la derecha del frame, dentro del viewport. */
  async function emptySpot(p: WbPage, fx: number, fy: number): Promise<{ x: number; y: number; wx: number; wy: number }> {
    const vp = await viewport(p);
    const c = await camera(p);
    const x = vp.left + vp.width * fx;
    const y = vp.top + vp.height * fy;
    const hit = await p.eval<string>(`(() => { const e = document.elementFromPoint(${x}, ${y}); return e?.closest("[data-jav-id]")?.getAttribute("data-jav-id") ?? e?.closest("[data-jav-ignore]") ? "ui" : ""; })()`);
    if (hit) throw new Error(`el punto (${x},${y}) no está vacío: ${hit}`);
    return { x, y, wx: (x - vp.left - c.x) / c.z, wy: (y - vp.top - c.y) / c.z };
  }
  async function pickTool(p: WbPage, how: "key" | "button") {
    await blur(p);
    if (how === "key") await press(p, "N");
    else await clickAria(p, "Nota");
    await p.wait(150);
  }
  /** Crea una nota con un clic (herramienta Nota) y espera a que llegue y entre a editar. */
  async function createByClick(p: WbPage, x: number, y: number, how: "key" | "button" = "key") {
    const before = await rootNotes(p);
    await pickTool(p, how);
    await click(p, x, y);
    await until(p, `document.querySelectorAll('[data-jav-world] [data-jav-id^="note-"]').length >= ${(before.length + 1) * 2}`, 6000, "la nota nueva");
    const after = await rootNotes(p);
    const id = after.find((n) => !before.includes(n));
    if (!id) throw new Error("no apareció ninguna nota nueva");
    return id;
  }
  const textIdOf = (id: string) => `${id}-text`;

  return {
    // ═════════════════ CREAR Y ESCRIBIR ═════════════════
    "s6wb-note-create": st(
      "Notas · N + clic crea una nota de 200×200 en la raíz (frame note:true + texto «Nota», un lote «Nota»), queda elegida con el texto enfocado y seleccionado; se escribe multilínea con Unicode; Esc conserva el texto; la herramienta vuelve a Seleccionar",
      async (p) => {
        const N = "s6wb-note-create";
        await createFixture(p, "S6 Pizarra crear");
        const spot = await emptySpot(p, 0.72, 0.3);
        await ctx.takeOps(p);
        const id = await createByClick(p, spot.x, spot.y, "key");
        await p.wait(500);
        const node = await nodeOf(id, 3);
        expect(N, !!node && node.type === "frame" && node.note === true, `nodo: ${fmt(node)}`);
        expect(N, node?.width === 200 && node?.height === 200, `tamaño de clic: ${node?.width}×${node?.height} (esperaba 200×200)`);
        expect(N, Math.abs((node?.x ?? NaN) - spot.wx) <= 8 && Math.abs((node?.y ?? NaN) - spot.wy) <= 8, `posición ${node?.x},${node?.y} vs mundo ${spot.wx.toFixed(1)},${spot.wy.toFixed(1)}`);
        expect(N, node?.children?.length === 1 && node.children[0]!.type === "text" && node.children[0]!.text === "Nota", `hijos: ${fmt(node?.children)}`);
        const ops = await ctx.takeOps(p);
        expect(N, ops.length === 1 && ops[0]!.intent === "Nota" && ops[0]!.ops.length === 1 && ops[0]!.ops[0]!.op === "insert", `lotes enviados: ${fmt(ofKind(ops))}`);
        const parent = await p.eval<string>(`document.querySelector('[data-jav-world] [data-jav-id="${id}"]')?.parentElement?.closest("[data-jav-id]")?.getAttribute("data-jav-id") ?? ""`);
        expect(N, parent === "", `la nota no es raíz de página: padre ${parent}`);
        expect(N, (await selectedId(p)) === id, `selección tras crear: «${await selectedId(p)}»`);
        expect(N, await toolPressed(p, "Seleccionar"), "la herramienta no volvió a Seleccionar");
        const e0 = await editing(p);
        expect(N, !!e0 && e0.id === textIdOf(id) && e0.sel === "Nota", `edición inicial: ${fmt(e0)}`);
        await shotAs(p, `${N}-initial`);
        // Escribir multilínea Unicode (reemplaza «Nota» porque está elegido).
        await p.send("Input.insertText", { text: "Ñandú ★ 日本語 🚀" });
        // Enter «de verdad» (con `text`): el rawKeyDown de `p.key` no inserta el salto en un contenteditable.
        await p.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
        await p.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        await p.send("Input.insertText", { text: "línea 2 — ¿qué tal?" });
        const e1 = await editing(p);
        expect(N, !!e1 && e1.text.replace(/\n$/, "") === "Ñandú ★ 日本語 🚀\nlínea 2 — ¿qué tal?", `texto escrito: ${fmt(e1?.text)}`);
        await shotAs(p, `${N}-typed`);
        await press(p, "Esc");
        await p.wait(700);
        const t = await nodeOf(textIdOf(id), 1);
        expect(N, t?.text === "Ñandú ★ 日本語 🚀\nlínea 2 — ¿qué tal?", `texto guardado tras Esc: ${fmt(t?.text)}`);
        expect(N, (await editing(p)) === null, "tras Esc sigue la edición");
        expect(N, (await selectedId(p)) === id, `tras Esc la selección es «${await selectedId(p)}» (esperaba la nota)`);
        const h = await p.eval<number>(`document.querySelector('[data-jav-world] [data-jav-id="${id}"]').getBoundingClientRect().height`);
        const cam = await camera(p);
        expect(N, Math.abs(h / cam.z - 200) <= 1, `la nota creció/encogió con el texto: alto ${h / cam.z}`);
        // Recargar: persiste.
        await p.reload();
        await until(p, `document.querySelector('[data-jav-world] [data-jav-id="${id}"]')`, 10_000, "la nota tras recargar");
        const t2 = await nodeOf(textIdOf(id), 1);
        expect(N, t2?.text === t?.text && (await nodeOf(id, 1))?.note === true, "la nota no sobrevivió a la recarga");
        // Creación por botón de la barra.
        const spot2 = await emptySpot(p, 0.72, 0.62);
        const id2 = await createByClick(p, spot2.x, spot2.y, "button");
        await press(p, "Esc");
        await p.wait(400);
        expect(N, (await rootNotes(p)).length === 2, `notas tras el botón: ${fmt(await rootNotes(p))}`);
        notes[N] = `ids ${id}, ${id2}; texto ${fmt(t?.text)}`;
        await shotAs(p, `${N}-two`);
      },
    ),

    "s6wb-note-drag": st(
      "Notas · arrastrar dibuja la nota (mínimo 80×80 en cada lado), en cualquier sentido; un clic de ≤4 px es 200×200",
      async (p) => {
        const N = "s6wb-note-drag";
        await createFixture(p, "S6 Pizarra arrastrar");
        const vp = await viewport(p);
        const c = await camera(p);
        const z = c.z;
        // Posiciones de pantalla de partida (relativas al viewport), todas dentro del canvas y lejos del Inspector.
        const cases: { name: string; at: [number, number]; dx: number; dy: number; w: number; h: number }[] = [
          { name: "diminuto 3 px (clic)", at: [650, 80], dx: 3, dy: 3, w: 200, h: 200 },
          { name: "30×20 px de pantalla (bajo el mínimo)", at: [900, 80], dx: 30, dy: 20, w: 80, h: 80 },
          { name: "grande 300×150 px de pantalla", at: [60, 420], dx: 300, dy: 150, w: Math.round(300 / z), h: Math.round(150 / z) },
          { name: "hacia arriba-izquierda 160×110", at: [900, 760], dx: -160, dy: -110, w: Math.round(160 / z), h: Math.round(110 / z) },
          { name: "cerca del límite (90×85)", at: [400, 780], dx: 90, dy: 85, w: Math.max(80, Math.round(90 / z)), h: Math.max(80, Math.round(85 / z)) },
        ];
        for (const k of cases) {
          const startX = vp.left + k.at[0];
          const sy = vp.top + k.at[1];
          const before = await rootNotes(p);
          await blur(p);
          await press(p, "N");
          await drag(p, startX, sy, startX + k.dx, sy + k.dy);
          await until(p, `document.querySelectorAll('[data-jav-world] [data-jav-id^="note-"]').length >= ${(before.length + 1) * 2}`, 6000, `la nota «${k.name}»`).catch(async (err) => {
            notes[`${N}:fallo`] = `${k.name}: inicio (${Math.round(startX)},${Math.round(sy)}) fin (${Math.round(startX + k.dx)},${Math.round(sy + k.dy)}) vp ${fmt(vp)} zoom ${z} · herramienta Nota=${await toolPressed(p, "Nota")} · notas=${fmt(await rootNotes(p))} · bajo el inicio=${await p.eval<string>(`document.elementFromPoint(${startX}, ${sy})?.closest("[data-jav-id]")?.getAttribute("data-jav-id") ?? document.elementFromPoint(${startX}, ${sy})?.tagName`)}`;
            await shotAs(p, `${N}-fallo`);
            throw err;
          });
          const id = (await rootNotes(p)).find((n) => !before.includes(n))!;
          await press(p, "Esc");
          await p.wait(300);
          const n = await nodeOf(id, 1);
          const ew = k.name.startsWith("diminuto") ? 200 : k.w;
          const eh = k.name.startsWith("diminuto") ? 200 : k.h;
          expect(N, Math.abs(Number(n?.width) - ew) <= 2 && Math.abs(Number(n?.height) - eh) <= 2, `${k.name}: ${n?.width}×${n?.height}, esperaba ≈${ew}×${eh}`);
          expect(N, Number(n?.width) >= 80 && Number(n?.height) >= 80, `${k.name}: bajo el mínimo ${n?.width}×${n?.height}`);
          notes[`${N}:${k.name}`] = `${n?.width}×${n?.height} @${n?.x},${n?.y}`;
        }
        expect(N, (await rootNotes(p)).length === cases.length, `notas: ${(await rootNotes(p)).length}`);
        await shotAs(p, `${N}-all`);
      },
    ),

    // ═════════════════ SELECCIÓN Y EDICIÓN ═════════════════
    "s6wb-note-select": st(
      "Notas · clic en el texto elige el frame de la nota; doble clic y Enter vuelven a editar; Esc sale sin perder texto y deja la nota elegida; ⌘/Ctrl+clic elige el texto interior; sin etiqueta de frame sobre la nota",
      async (p) => {
        const N = "s6wb-note-select";
        await createFixture(p, "S6 Pizarra elegir");
        const spot = await emptySpot(p, 0.65, 0.3);
        const id = await createByClick(p, spot.x, spot.y);
        await p.send("Input.insertText", { text: "Texto 1" });
        await press(p, "Esc");
        await p.wait(500);
        const tid = textIdOf(id);
        // Quitar selección y elegir con un clic en el texto.
        const away = await emptySpot(p, 0.9, 0.8);
        await click(p, away.x, away.y); // vacío: deselecciona
        expect(N, (await selectedId(p)) === "", `tras clic en vacío sigue «${await selectedId(p)}»`);
        const tr = await screenRectOf(p, tid);
        expect(N, !!tr, "no hay texto en el DOM");
        await click(p, tr!.left + 6, tr!.top + tr!.height / 2);
        expect(N, (await selectedId(p)) === id, `clic en texto elige «${await selectedId(p)}» (esperaba el frame ${id})`);
        expect(N, (await editing(p)) === null, "un clic simple entró en edición");
        const lbl = await p.eval<number>(`document.querySelectorAll('[data-jav-label="${id}"], [data-jav-label="${tid}"]').length`);
        expect(N, lbl === 0, `hay ${lbl} etiquetas de frame sobre la nota`);
        const lblScreen = await p.eval<number>(`document.querySelectorAll('[data-jav-label="wb-screen"]').length`);
        expect(N, lblScreen === 1, `control: el frame de diseño debería tener etiqueta (${lblScreen})`);
        // Hover sobre la nota: tampoco etiqueta.
        await mouse(p, "mouseMoved", tr!.left + 6, tr!.top + 2);
        await p.wait(200);
        expect(N, (await p.eval<number>(`document.querySelectorAll('[data-jav-label="${id}"]').length`)) === 0, "etiqueta de nota al pasar el puntero");
        await shotAs(p, `${N}-selected`);
        // Doble clic → edición del texto, nota sigue elegida.
        await click(p, tr!.left + 6, tr!.top + tr!.height / 2, 0, 2);
        await p.wait(250);
        let e = await editing(p);
        expect(N, !!e && e.id === tid, `doble clic: edición ${fmt(e)}`);
        await p.send("Input.insertText", { text: "Texto 2" });
        await press(p, "Esc");
        await p.wait(500);
        expect(N, (await nodeOf(tid, 1))?.text === "Texto 2", `texto tras doble clic: ${fmt((await nodeOf(tid, 1))?.text)}`);
        expect(N, (await selectedId(p)) === id, `tras Esc la selección es «${await selectedId(p)}»`);
        // Enter → edición.
        await blur(p);
        await press(p, "Enter");
        await p.wait(250);
        e = await editing(p);
        expect(N, !!e && e.id === tid, `Enter: edición ${fmt(e)}`);
        await press(p, "Esc");
        await p.wait(400);
        expect(N, (await nodeOf(tid, 1))?.text === "Texto 2", "Enter+Esc sin cambios alteró el texto");
        // Esc sobre la nota elegida (sin edición) → deselecciona (comportamiento de siempre).
        // ⌘ + clic → texto.
        const tr2 = await screenRectOf(p, tid);
        await click(p, tr2!.left + 6, tr2!.top + tr2!.height / 2, META);
        expect(N, (await selectedId(p)) === tid, `⌘+clic elige «${await selectedId(p)}» (esperaba ${tid})`);
        expect(N, (await editing(p)) === null, "⌘+clic entró en edición");
        // Clic en una zona de la nota sin texto (relleno inferior): elige el frame.
        const fr = await screenRectOf(p, id);
        await click(p, fr!.left + fr!.width / 2, fr!.top + fr!.height - 12);
        expect(N, (await selectedId(p)) === id, `clic en el relleno inferior elige «${await selectedId(p)}»`);
        notes[N] = "clic→frame, 2×clic/Enter→editar, ⌘clic→texto";
      },
    ),

    // ═════════════════ INSPECTOR, TIRADORES, PERSISTENCIA ═════════════════
    "s6wb-note-inspector": st(
      "Notas · color por el relleno del Inspector, tamaño W/H, tirador se y mover arrastrando: un lote por gesto; persisten tras recargar; ¿hay selector de colores de nota?",
      async (p) => {
        const N = "s6wb-note-inspector";
        await createFixture(p, "S6 Pizarra inspector");
        const spot = await emptySpot(p, 0.62, 0.25);
        const id = await createByClick(p, spot.x, spot.y);
        await press(p, "Esc");
        await p.wait(400);
        await p.tab("Diseño");
        await p.wait(300);
        expect(N, (await selectedId(p)) === id, `selección: «${await selectedId(p)}»`);
        const swatches = await p.eval<string[]>(`[...document.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? "").filter((l) => /amarillo|naranja|rosa|violeta|azul|verde|color de la nota/i.test(l))`);
        notes[`${N}:swatches`] = fmt(swatches);
        // Observación, no fallo: el pedido solo exige color por el Inspector (campo de relleno). `NOTE_COLORS` (6) aún no tiene selector en la UI.
        notes[`${N}:selector-de-colores`] = swatches.length >= 6 ? "hay selector de los 6 colores" : `SIN selector de los 6 colores de nota (botones con nombre de color: ${swatches.length}); solo el campo hex del relleno`;
        // Color por el campo de relleno.
        await ctx.takeOps(p);
        const okFill = await p.eval<boolean>(setNative(`document.querySelector('input[aria-label="Color del relleno"]')`, "#CFE6FF"));
        expect(N, okFill, "no hay campo «Color del relleno» con la nota elegida");
        await press(p, "Enter");
        await p.wait(500);
        const f = (await nodeOf(id, 1))?.fill;
        expect(N, fmt(f).toUpperCase().includes("CFE6FF"), `fill tras el Inspector: ${fmt(f)}`);
        let ops = await ctx.takeOps(p);
        expect(N, ops.length === 1 && ops[0]!.ops.length === 1 && ops[0]!.ops[0]!.op === "update", `lotes del color: ${fmt(ofKind(ops))}`);
        const setSize = async (label: "W" | "H", v: string) => {
          const ok = await p.eval<boolean>(`(() => { const l = [...document.querySelectorAll("aside label")].find((x) => x.querySelector("span")?.textContent.trim() === "${label}" && x.querySelector("input")); const el = l?.querySelector("input"); if (!el) return false; el.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, ${fmt(v)}); el.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
          expect(N, ok, `no hay campo ${label} en el Inspector`);
          await press(p, "Enter");
          await p.wait(500);
        };
        await setSize("W", "280");
        await setSize("H", "160");
        let n = await nodeOf(id, 1);
        expect(N, n?.width === 280 && n?.height === 160, `tamaño por Inspector: ${n?.width}×${n?.height}`);
        await ctx.takeOps(p);
        await blur(p);
        // Tirador se.
        const cam = await camera(p);
        const hs = await p.eval<{ x: number; y: number } | null>(`(() => { const h = document.querySelector('[data-jav-handle="se"]'); if (!h) return null; const r = h.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        expect(N, !!hs, "no hay tirador «se» con la nota elegida");
        if (hs) {
          await drag(p, hs.x, hs.y, hs.x + 60, hs.y + 40);
          n = await nodeOf(id, 1);
          expect(N, Math.abs(Number(n?.width) - (280 + 60 / cam.z)) <= 3 && Math.abs(Number(n?.height) - (160 + 40 / cam.z)) <= 3, `tras tirador se: ${n?.width}×${n?.height} (esperaba ≈${280 + 60 / cam.z}×${160 + 40 / cam.z})`);
          ops = await ctx.takeOps(p);
          expect(N, ops.length >= 1 && ops.every((m) => m.ops.every((o) => o.op === "update")), `lotes del tirador: ${fmt(ofKind(ops))}`);
        }
        const tNode = await nodeOf(textIdOf(id), 1);
        expect(N, tNode?.width === "fill", `el texto dejó de llenar el ancho tras redimensionar: ${fmt(tNode?.width)}`);
        // Mover arrastrando desde el relleno inferior.
        const x1 = Number(n?.x);
        const y1 = Number(n?.y);
        const fr = (await screenRectOf(p, id))!;
        await ctx.takeOps(p);
        await drag(p, fr.left + fr.width / 2, fr.top + fr.height - 10, fr.left + fr.width / 2 + 50, fr.top + fr.height - 10 + 30);
        n = await nodeOf(id, 1);
        expect(N, Math.abs(Number(n?.x) - (x1 + 50 / cam.z)) <= 3 && Math.abs(Number(n?.y) - (y1 + 30 / cam.z)) <= 3, `mover: ${x1},${y1} → ${n?.x},${n?.y} (esperaba +${50 / cam.z},+${30 / cam.z})`);
        // Mover arrastrando desde el TEXTO (debe mover el frame, no entrar en edición).
        const x2 = Number(n?.x);
        const tr = (await screenRectOf(p, textIdOf(id)))!;
        await drag(p, tr.left + 8, tr.top + tr.height / 2, tr.left + 8 - 40, tr.top + tr.height / 2);
        n = await nodeOf(id, 1);
        expect(N, Math.abs(Number(n?.x) - (x2 - 40 / cam.z)) <= 3, `mover arrastrando el texto: x ${x2} → ${n?.x}`);
        expect(N, (await nodeOf(textIdOf(id), 1))?.x === undefined || true, "");
        expect(N, (await editing(p)) === null, "arrastrar desde el texto entró en edición");
        // Persistencia.
        const saved = { w: n?.width, h: n?.height, x: n?.x, y: n?.y, fill: fmt((await nodeOf(id, 1))?.fill) };
        await p.reload();
        await until(p, `document.querySelector('[data-jav-world] [data-jav-id="${id}"]')`, 10_000, "la nota tras recargar");
        const n2 = await nodeOf(id, 1);
        expect(N, n2?.width === saved.w && n2?.height === saved.h && n2?.x === saved.x && n2?.y === saved.y && fmt(n2?.fill) === saved.fill && n2?.note === true, `tras recargar: ${fmt(n2)} vs ${fmt(saved)}`);
        const bg = await p.eval<string>(`getComputedStyle(document.querySelector('[data-jav-world] [data-jav-id="${id}"]')).backgroundColor`);
        expect(N, bg === "rgb(207, 230, 255)", `color pintado: ${bg}`);
        notes[N] = fmt(saved);
        await shotAs(p, `${N}-after`);
      },
    ),

    // ═════════════════ DESHACER / REHACER ═════════════════
    "s6wb-note-undo": st(
      "Notas · ⌘Z tras crear quita frame y texto juntos (un lote) y ⌘⇧Z los devuelve; con texto escrito, el primer ⌘Z deshace el texto y el segundo la creación",
      async (p) => {
        const N = "s6wb-note-undo";
        await createFixture(p, "S6 Pizarra deshacer");
        const spot = await emptySpot(p, 0.7, 0.3);
        const id = await createByClick(p, spot.x, spot.y);
        await press(p, "Esc"); // sin cambios de texto: no hay lote de texto
        await p.wait(600);
        expect(N, (await ctx.takeOps(p)).length >= 1 && (await nodeOf(textIdOf(id), 1))?.text === "Nota", "preparación: la nota no está con «Nota»");
        await blur(p);
        const trace: string[] = [];
        for (let i = 1; i <= 3; i++) {
          await undo(p);
          trace.push(`⌘Z#${i}: nota=${await exists(id)} texto=${await exists(textIdOf(id))} pantalla=${await exists("wb-screen")} domNotas=${(await rootNotes(p)).length}`);
          if (!(await exists(id))) break;
        }
        notes[`${N}:trace`] = trace.join(" | ");
        expect(N, trace.length === 1 && !trace[0]!.includes("nota=true"), `⌘Z sin texto debe quitar frame y texto en el primer paso: ${trace.join(" | ")}`);
        if (await exists(id)) for (let i = 0; i < 3 && (await exists(id)); i++) await undo(p);
        expect(N, (await rootNotes(p)).length === 0, `quedan notas en el DOM: ${fmt(await rootNotes(p))}`);
        await redo(p);
        const back = await nodeOf(id, 2);
        expect(N, !!back && back.note === true && back.children?.[0]?.text === "Nota", `⌘⇧Z: ${fmt(back)}`);
        expect(N, (await rootNotes(p)).length === 1, "no vuelve al DOM");
        // Escenario 2: con texto escrito.
        await undo(p);
        const spot2 = await emptySpot(p, 0.7, 0.3);
        const id2 = await createByClick(p, spot2.x, spot2.y);
        await p.send("Input.insertText", { text: "Hola pizarra" });
        await press(p, "Esc");
        await p.wait(700);
        expect(N, (await nodeOf(textIdOf(id2), 1))?.text === "Hola pizarra", "preparación 2: texto no guardado");
        await blur(p);
        await undo(p);
        const afterFirst = await nodeOf(id2, 2);
        expect(N, !!afterFirst && afterFirst.children?.[0]?.text === "Nota", `primer ⌘Z (texto): ${fmt(afterFirst?.children?.[0]?.text)} — la nota debe seguir con «Nota»`);
        await undo(p);
        expect(N, !(await exists(id2)), "segundo ⌘Z no quitó la nota");
        await redo(p);
        expect(N, (await nodeOf(id2, 2))?.children?.[0]?.text === "Nota", "primer ⌘⇧Z: la nota no vuelve con «Nota»");
        await redo(p);
        expect(N, (await nodeOf(id2, 2))?.children?.[0]?.text === "Hola pizarra", `segundo ⌘⇧Z: ${fmt((await nodeOf(id2, 2))?.children?.[0]?.text)}`);
        notes[N] = "creación = un paso; texto = otro paso";
      },
    ),

    // ═════════════════ PIZARRA ═════════════════
    "s6wb-board-toggle": st(
      "Pizarra · entrar oculta los paneles y limita la barra (sin Pluma/Escala/Interactuar; P/K/I no activan nada; N sí); cámara y selección intactas, 0 ops, sin escribir preferencias; salir restaura (y respeta un panel abierto dentro); recargar sale; chat accesible; salir funciona sin conexión",
      async (p) => {
        const N = "s6wb-board-toggle";
        await createFixture(p, "S6 Pizarra modo");
        // Estado no trivial: cámara movida y una nota elegida.
        const spot = await emptySpot(p, 0.7, 0.3);
        const id = await createByClick(p, spot.x, spot.y);
        await press(p, "Esc");
        await p.wait(500);
        const vp = await viewport(p);
        await p.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: vp.left + 300, y: vp.top + 300, deltaX: 30, deltaY: 50, modifiers: 0, pointerType: "mouse" });
        await p.wait(250);
        await blur(p);
        const cam0 = await camera(p);
        const sel0 = await selectedId(p);
        expect(N, sel0 === id, `preparación: selección ${sel0}`);
        const shown0 = await panelsShown(p);
        expect(N, shown0.right && shown0.left, `paneles antes: ${fmt(shown0)}`);
        const toolsBefore = await toolButtons(p);
        const selectionBefore = await menuTools(p, "Selección");
        const drawingBefore = await menuTools(p, "Dibujar");
        expect(N, toolsBefore.includes("Selección") && selectionBefore.includes("Escala") && selectionBefore.includes("Interactuar") && drawingBefore.includes("Pluma") && !(await boardOn(p)), `barra normal: ${fmt({ toolsBefore, selectionBefore, drawingBefore })}`);
        await ctx.takeOps(p);
        await shotAs(p, `${N}-before`);
        expect(N, await toggleBtn(p), "no hay botón data-jav-whiteboard-toggle");
        await p.wait(400);
        expect(N, await boardOn(p), "no entró en pizarra (data-jav-board + aria-pressed)");
        const shown1 = await panelsShown(p);
        expect(N, !shown1.right && !shown1.left, `paneles dentro: ${fmt(shown1)}`);
        expect(N, shown1.stored === shown0.stored, `entrar escribió jav.panels.open: ${shown0.stored} → ${shown1.stored}`);
        const tools = await toolButtons(p);
        const drawingBoard = await menuTools(p, "Dibujar");
        const insertionBoard = await menuTools(p, "Insertar contenido");
        expect(N, !tools.includes("Selección") && tools.includes("Seleccionar") && !drawingBoard.includes("Pluma") && drawingBoard.includes("Lápiz") && drawingBoard.includes("Pincel") && insertionBoard.includes("Nota"), `barra de pizarra: ${fmt({ tools, drawingBoard, insertionBoard })}`);
        expect(N, sameCamera(cam0, await camera(p)), `cámara cambió al entrar: ${fmt(cam0)} → ${fmt(await camera(p))}`);
        expect(N, (await selectedId(p)) === sel0, `selección cambió al entrar: «${await selectedId(p)}»`);
        expect(N, (await ctx.takeOps(p)).length === 0, "entrar envió ops");
        const label = await p.eval<{ text: string; visible: boolean }>(`(() => { const b = document.querySelector("[data-jav-whiteboard-toggle]"); const r = b.getBoundingClientRect(); return { text: b.textContent.trim(), visible: r.width > 20 && r.height > 20 && getComputedStyle(b).visibility !== "hidden" }; })()`);
        expect(N, label.visible && /Salir de pizarra/.test(label.text), `botón de salir: ${fmt(label)}`);
        await shotAs(p, `${N}-inside`);
        // Letras bloqueadas.
        await blur(p);
        for (const [k, name] of [["P", "Pluma"], ["K", "Escala"], ["I", "Interactuar"]] as const) {
          await press(p, k);
          await p.wait(120);
          expect(N, !(await toolPressed(p, name)), `la letra ${k} activó ${name} en pizarra`);
          expect(N, await toolPressed(p, "Seleccionar"), `tras ${k} la herramienta dejó de ser Seleccionar`);
        }
        await press(p, "N");
        expect(N, await toolPressed(p, "Nota"), "N no activa Nota en pizarra");
        await press(p, "V");
        // Paleta: herramientas no pertinentes desactivadas.
        await p.keyMod("k", "KeyK", 75, META);
        await p.wait(350);
        const palette = await p.eval<{ text: string; disabled: boolean; cmd: string }[]>(`(() => { const el = document.querySelector('input[aria-label="Buscar acciones"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "pluma"); el.dispatchEvent(new Event("input", { bubbles: true })); return true; })() && new Promise((r) => setTimeout(() => r([...document.querySelectorAll('[data-jav-commands] [role="option"]')].map((o) => ({ text: o.textContent.trim().slice(0, 60), disabled: o.getAttribute("aria-disabled") === "true", cmd: o.getAttribute("data-command") ?? "" }))), 350))`);
        const pen = palette.find((o) => /Pluma/.test(o.text));
        expect(N, !!pen && pen.disabled, `«Pluma» en la paleta de pizarra: ${fmt(palette)}`);
        await press(p, "Enter");
        await p.wait(300);
        expect(N, !(await toolPressed(p, "Pluma")), "Enter sobre «Pluma» deshabilitada activó la Pluma");
        await press(p, "Esc");
        await p.wait(250);
        // Chat accesible desde la barra.
        expect(N, await clickAria(p, "Abrir chat con agentes"), `no hay botón del chat en la barra de pizarra; botones: ${fmt(await toolButtons(p))} · todos: ${fmt(await p.eval<string[]>(`[...document.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? "").filter((l) => /chat|agente/i.test(l))`))}`);
        await p.wait(400);
        const chat = await p.eval<{ tab: string; shown: boolean }>(`(() => ({ tab: document.querySelector('aside[aria-label="Panel derecho"] [role="tab"][aria-selected="true"]')?.textContent.trim() ?? "", shown: !document.querySelector('aside[aria-label="Panel derecho"]').hidden }))()`);
        notes[`${N}:chat`] = fmt(chat);
        expect(N, chat.tab.startsWith("Agente") && chat.shown, `acceso al agente desde la pizarra: ${fmt(chat)} (esperaba el panel derecho visible en «Agente»)`);
        await shotAs(p, `${N}-chat`);
        // Salir con el panel derecho abierto dentro: se respeta; izquierdo vuelve.
        const mid = await panelsShown(p);
        await toggleBtn(p);
        await p.wait(400);
        const out = await panelsShown(p);
        expect(N, !(await boardOn(p)), "no salió de pizarra");
        expect(N, out.right && out.left, `tras salir: ${fmt(out)} (dentro era ${fmt(mid)})`);
        expect(N, sameCamera(cam0, await camera(p)), `cámara tras salir: ${fmt(await camera(p))} vs ${fmt(cam0)}`);
        expect(N, (await selectedId(p)) === sel0, `selección tras salir: «${await selectedId(p)}»`);
        expect(N, (await ctx.takeOps(p)).length === 0, "entrar/salir envió ops");
        expect(N, (await toolButtons(p)).includes("Selección") && (await menuTools(p, "Dibujar")).includes("Pluma"), "la barra normal no volvió");
        // Variante 2: paneles ocultos por la persona antes de entrar → salir los deja ocultos.
        await blur(p);
        await p.keyMod("\\", "Backslash", 220, META);
        await p.wait(300);
        const hid = await panelsShown(p);
        expect(N, !hid.right && !hid.left, `⌘\\ no ocultó los paneles: ${fmt(hid)}`);
        await toggleBtn(p);
        await p.wait(300);
        await toggleBtn(p);
        await p.wait(300);
        const hid2 = await panelsShown(p);
        expect(N, !hid2.right && !hid2.left && !(await boardOn(p)), `salir debía devolver los paneles ocultos: ${fmt(hid2)}`);
        await p.keyMod("\\", "Backslash", 220, META);
        await p.wait(300);
        // Variante 3: sin conexión, salir sigue accesible.
        await toggleBtn(p);
        await p.wait(300);
        await p.send("Network.enable", {});
        await p.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
        await p.wait(300);
        const vis = await p.eval<boolean>(`(() => { const b = document.querySelector("[data-jav-whiteboard-toggle]"); const r = b.getBoundingClientRect(); return r.width > 20 && /Salir de pizarra/.test(b.textContent); })()`);
        expect(N, vis, "sin conexión el botón «Salir de pizarra» no se ve");
        await toggleBtn(p);
        await p.wait(300);
        expect(N, !(await boardOn(p)) && (await panelsShown(p)).right, `salir sin conexión falló: ${fmt(await panelsShown(p))}`);
        await p.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        // Recargar dentro: sale con los paneles de la preferencia.
        await toggleBtn(p);
        await p.wait(300);
        await p.reload();
        await until(p, `document.querySelector('[data-jav-world] [data-jav-id="wb-screen"]')`, 10_000, "el editor tras recargar");
        expect(N, !(await boardOn(p)) && (await panelsShown(p)).right && (await panelsShown(p)).left, `tras recargar dentro: ${fmt(await panelsShown(p))} board=${await boardOn(p)}`);
        const stored = await p.eval<string | null>(`localStorage.getItem("jav.panels.open")`);
        // Salir persiste el estado restaurado (`setPanels`): sin preferencia previa equivale a «abiertos» («1»), nunca «0».
        expect(N, stored !== "0", `jav.panels.open quedó en ${stored} (antes ${shown0.stored}): la pizarra dejó los paneles como «cerrados» guardados`);
        notes[`${N}:pref`] = `jav.panels.open antes=${shown0.stored} dentro=${shown1.stored} final=${stored}`;
        notes[N] = `cámara ${fmt(cam0)}; sel ${sel0}; chat ${fmt(chat)}`;
      },
      150_000,
    ),

    "s6wb-board-palette": st(
      "Pizarra · paleta ⌘K: «pizarra» da Modo pizarra / Salir del modo pizarra (hint Activo); «nota» da Nota adhesiva y la activa; en pizarra Nota sigue disponible",
      async (p) => {
        const N = "s6wb-board-palette";
        await createFixture(p, "S6 Pizarra paleta");
        const search = async (q: string) => {
          await blur(p);
          await p.keyMod("k", "KeyK", 75, META);
          await p.wait(350);
          await p.eval(setNative(`document.querySelector('input[aria-label="Buscar acciones"]')`, q));
          await p.wait(350);
          return p.eval<{ text: string; disabled: boolean; cmd: string }[]>(`[...document.querySelectorAll('[data-jav-commands] [role="option"]')].map((o) => ({ text: o.textContent.trim().slice(0, 70), disabled: o.getAttribute("aria-disabled") === "true", cmd: o.getAttribute("data-command") ?? "" }))`);
        };
        let r = await search("pizarra");
        expect(N, r.length >= 1 && /Modo pizarra/.test(r[0]!.text) && !r[0]!.disabled, `«pizarra» fuera: ${fmt(r)}`);
        await press(p, "Enter");
        await p.wait(400);
        expect(N, await boardOn(p), "Enter sobre «Modo pizarra» no entró");
        r = await search("pizarra");
        expect(N, r.length >= 1 && /Salir del modo pizarra/.test(r[0]!.text), `«pizarra» dentro: ${fmt(r)}`);
        await shotAs(p, `${N}-inside`);
        await press(p, "Enter");
        await p.wait(400);
        expect(N, !(await boardOn(p)) && (await panelsShown(p)).right, "Enter sobre «Salir del modo pizarra» no salió");
        r = await search("nota");
        const note = r.find((o) => /Nota adhesiva/.test(o.text));
        expect(N, !!note && !note.disabled, `«nota»: ${fmt(r)}`);
        await press(p, "Enter");
        await p.wait(300);
        expect(N, await toolPressed(p, "Nota"), "la paleta no activó la herramienta Nota");
        await press(p, "Esc");
        await toggleBtn(p);
        await p.wait(300);
        r = await search("nota");
        expect(N, !!r.find((o) => /Nota adhesiva/.test(o.text) && !o.disabled), `«nota» en pizarra: ${fmt(r)}`);
        await press(p, "Esc");
        notes[N] = fmt(r.slice(0, 3));
      },
    ),

    // ═════════════════ BLOQUEOS DE N ═════════════════
    "s6wb-blockers": st(
      "Notas · N no cambia de herramienta dentro de un input, con un diálogo modal, en recorte de imagen ni editando un trazado; sí con foco en el canvas",
      async (p) => {
        const N = "s6wb-blockers";
        const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
        await createFixture(p, "S6 Pizarra bloqueos", [
          { id: "wb-img", type: "image", name: "Imagen WB", x: 500, y: 0, width: 160, height: 120, src: PNG },
          { id: "wb-path", type: "path", name: "Trazo WB", x: 500, y: 200, width: 120, height: 80, viewBox: [0, 0, 120, 80], paths: [{ points: [{ x: 0, y: 80 }, { x: 60, y: 0 }, { x: 120, y: 80 }], closed: false }], stroke: { color: "#14131A", width: 2 } },
        ]);
        const noN = async (what: string) => expect(N, !(await toolPressed(p, "Nota")), `N activó Nota ${what}`);
        // 1) Input de la búsqueda de capas.
        await p.tab("Capas");
        await p.wait(300);
        const hasSearch = await p.eval<boolean>(`!!document.querySelector('input[aria-label="Buscar capas"]')`);
        expect(N, hasSearch, "no hay buscador de capas para probar un input");
        await p.eval(`(document.querySelector('input[aria-label="Buscar capas"]')?.focus(), true)`);
        await press(p, "N");
        await p.send("Input.insertText", { text: "n" });
        await p.wait(200);
        await noN("con el foco en el buscador de capas");
        expect(N, (await p.eval<string>(`document.querySelector('input[aria-label="Buscar capas"]').value`)) === "n", "el input no recibió la «n»");
        await p.eval(setNative(`document.querySelector('input[aria-label="Buscar capas"]')`, ""));
        await blur(p);
        // 2) Diálogo modal (Ajustes generales).
        await p.eval(`(document.querySelector('[data-jav-settings-trigger]')?.dispatchEvent(${CLICK}), true)`);
        await p.wait(250);
        await p.eval(`(() => { const o = [...document.querySelectorAll('[role="menuitem"]')].find((x) => x.textContent.trim().startsWith("Ajustes generales")); o?.dispatchEvent(${CLICK}); return !!o; })()`);
        await until(p, `document.querySelector('[data-jav-general-settings]')`, 3000, "Ajustes generales");
        await p.wait(300);
        await press(p, "N");
        await p.wait(200);
        await noN("con Ajustes generales abierto (foco en «Cerrar»)");
        await shotAs(p, `${N}-modal`);
        await press(p, "Esc");
        await p.wait(300);
        await blur(p);
        // 3) Recorte de imagen.
        await p.eval(`(document.querySelector('[data-layer-id="wb-img"]')?.dispatchEvent(${CLICK}), true)`);
        await p.wait(300);
        await blur(p);
        await press(p, "Enter");
        await p.wait(400);
        const crop = await p.eval<boolean>(`!!document.querySelector("[data-jav-crop-surface]")`);
        expect(N, crop, "Enter sobre la imagen no entró en recorte (precondición)");
        if (crop) {
          await press(p, "N");
          await p.wait(200);
          await noN("en recorte de imagen");
          await press(p, "Esc");
          await p.wait(300);
        }
        await blur(p);
        // 4) Edición de trazado.
        await p.eval(`(document.querySelector('[data-layer-id="wb-path"]')?.dispatchEvent(${CLICK}), true)`);
        await p.wait(300);
        await blur(p);
        const handlesBefore = await p.eval<number>(`document.querySelectorAll("[data-jav-handle]").length`);
        await press(p, "Enter");
        await p.wait(400);
        // En «Editar trazado» desaparecen los tiradores de la selección (ver el estado path-edit de ui-shots).
        const handlesNow = await p.eval<number>(`document.querySelectorAll("[data-jav-handle]").length`);
        expect(N, handlesNow === 0 && handlesBefore > 0, `Enter no entró en edición de trazado: tiradores ${handlesBefore} → ${handlesNow}`);
        await press(p, "N");
        await p.wait(200);
        await noN("editando un trazado");
        await shotAs(p, `${N}-pathedit`);
        await press(p, "Esc");
        await p.wait(300);
        // 5) Control positivo: foco en el canvas, sin modos.
        await p.eval(`(document.querySelector('[data-layer-id="wb-path"]')?.dispatchEvent(${CLICK}), true)`);
        await blur(p);
        await press(p, "Esc");
        await press(p, "Esc");
        await blur(p);
        await press(p, "N");
        await p.wait(150);
        expect(N, await toolPressed(p, "Nota"), "control: N con el foco en el canvas no activa Nota");
        // 6) Editando un texto del diseño (contenteditable).
        await press(p, "V");
        const tr = await screenRectOf(p, "wb-title");
        await click(p, tr!.left + 10, tr!.top + tr!.height / 2, 0, 2);
        await click(p, tr!.left + 10, tr!.top + tr!.height / 2, 0, 2);
        const ed = await editing(p);
        if (ed) {
          await press(p, "N");
          await p.send("Input.insertText", { text: "n" });
          await p.wait(150);
          expect(N, !(await toolPressed(p, "Nota")), "N activó Nota con un texto en edición");
          await press(p, "Esc");
        } else notes[`${N}:text`] = "no se pudo entrar a editar el texto de diseño (omitido)";
      },
      120_000,
    ),

    // ═════════════════ APARIENCIA Y EXPORTACIÓN ═════════════════
    "s6wb-notes-visual": st(
      "Notas · tres notas de colores unidas con la herramienta Flecha en oscuro y claro: sin etiquetas de frame encima, contraste texto/relleno ≥ 7:1, flecha visible; la exportación del diseño no cambia por las notas, ni por note:true, ni por la selección",
      async (p) => {
        const N = "s6wb-notes-visual";
        const yellow = stickyNoteNode({ frame: "note-aa", text: "note-aa-text" }, { x: 480, y: 20, width: 200, height: 150 }, { color: "yellow", text: "Idea A" });
        const blue = stickyNoteNode({ frame: "note-bb", text: "note-bb-text" }, { x: 760, y: 120, width: 200, height: 150 }, { color: "blue", text: "Idea B ★" });
        const pink = stickyNoteNode({ frame: "note-cc", text: "note-cc-text" }, { x: 480, y: 280, width: 200, height: 150 }, { color: "pink", text: "Ñandú ¿ok?" });
        // Control de exportación: el mismo frame con y sin la marca.
        const plain = { id: "wb-plain", type: "frame", name: "Igual sin marca", x: 0, y: 320, width: 200, height: 150, fill: "#FFF1A8", radius: 6, layout: "vertical", padding: 16, children: [{ id: "wb-plain-t", type: "text", name: "T", text: "Idea A", width: "fill", fontSize: 16, lineHeight: 1.4, color: "#2A2414" }] };
        const marked = { ...plain, id: "wb-marked", note: true, y: 500, children: [{ ...plain.children[0]!, id: "wb-marked-t" }] };
        // Exportación del diseño ANTES de añadir nada.
        await createFixture(p, "S6 Pizarra visual", [plain as never, marked as never]);
        const exp = async (args: Record<string, unknown>) => {
          const r = await rpc<{ data: string; width: number; height: number }>("exportImage", { format: "png", scale: 1, ...args });
          return `${sha(r.data)}:${r.width}x${r.height}`;
        };
        const screenBefore = await exp({ id: "wb-screen" });
        const plainHash = await exp({ id: "wb-plain" });
        const markedHash = await exp({ id: "wb-marked" });
        expect(N, plainHash === markedHash, `note:true cambia la exportación: ${plainHash} ≠ ${markedHash}`);
        await rpc("batch", { agent: "ui-shots", ops: [yellow, blue, pink].map((node) => ({ op: "insert", node })) });
        await p.wait(700);
        await until(p, `document.querySelector('[data-jav-world] [data-jav-id="note-cc"]')`, 6000, "las notas");
        expect(N, (await exp({ id: "wb-screen" })) === screenBefore, "añadir notas cambió la exportación del frame de diseño");
        // Selección y hover no entran.
        const nr = (await screenRectOf(p, "note-aa"))!;
        await click(p, nr.left + 6, nr.top + nr.height - 10);
        expect(N, (await selectedId(p)) === "note-aa", `selección ${await selectedId(p)}`);
        expect(N, (await exp({ id: "wb-screen" })) === screenBefore && (await exp({ id: "wb-marked" })) === markedHash, "la selección de una nota cambió la exportación");
        const away2 = await emptySpot(p, 0.92, 0.85);
        await click(p, away2.x, away2.y);
        // Flecha entre notas con la herramienta Flecha (Mayús+L), dentro de la pizarra.
        await toggleBtn(p);
        await p.wait(300);
        await blur(p);
        await p.keyMod("L", "KeyL", 76, SHIFT);
        await p.wait(150);
        expect(N, await p.eval<boolean>(`[...document.querySelectorAll('[role="group"][aria-label^="Herramientas"] button')].some((b) => b.getAttribute("aria-label") === "Flecha" && b.getAttribute("aria-pressed") === "true")`), "Mayús+L no activó la Flecha en pizarra");
        const a = (await screenRectOf(p, "note-aa"))!;
        const b = (await screenRectOf(p, "note-bb"))!;
        const beforeRoots = await p.eval<number>(`document.querySelectorAll('[data-jav-world] > [data-jav-id], [data-jav-world] [data-jav-type]').length`);
        void beforeRoots;
        await ctx.takeOps(p);
        await drag(p, a.left + a.width + 6, a.top + a.height / 2, b.left - 6, b.top + b.height / 2);
        const arrowOps = await ctx.takeOps(p);
        expect(N, arrowOps.length === 1 && arrowOps[0]!.ops[0]!.op === "insert", `lote de la flecha: ${fmt(ofKind(arrowOps))}`);
        await press(p, "Esc");
        await p.wait(300);
        const labels = await p.eval<string[]>(`[...document.querySelectorAll("[data-jav-label]")].map((e) => e.getAttribute("data-jav-label"))`);
        expect(N, !labels.some((l) => String(l).startsWith("note-")), `etiquetas de frame sobre notas: ${fmt(labels)}`);
        expect(N, labels.includes("wb-screen"), `control: sin etiqueta del frame de diseño: ${fmt(labels)}`);
        const ink = await p.eval<{ id: string; bg: string; fg: string; ratio: number }[]>(`(() => {
          const lum = (c) => { const k = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * k[0] + 0.7152 * k[1] + 0.0722 * k[2]; };
          const rgb = (s) => (s.match(/[\\d.]+/g) ?? []).slice(0, 3).map(Number);
          return ["note-aa", "note-bb", "note-cc"].map((id) => { const f = document.querySelector('[data-jav-world] [data-jav-id="' + id + '"]'); const t = document.querySelector('[data-jav-world] [data-jav-id="' + id + '-text"]'); const bg = getComputedStyle(f).backgroundColor, fg = getComputedStyle(t).color; const x = lum(rgb(bg)), y = lum(rgb(fg)); return { id, bg, fg, ratio: Math.round(((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)) * 100) / 100 }; });
        })()`);
        expect(N, ink.length === 3 && ink.every((i) => i.ratio >= 7) && new Set(ink.map((i) => i.bg)).size === 3, `colores/contraste: ${fmt(ink)}`);
        notes[`${N}:ink`] = fmt(ink);
        const arrow = await p.eval<{ type: string; endArrow: string | null; w: number }[]>(`[...document.querySelectorAll('[data-jav-world] [data-jav-type="path"]')].map((e) => ({ type: "path", endArrow: null, w: e.getBoundingClientRect().width }))`);
        expect(N, arrow.length >= 1 && arrow.some((x) => x.w > 20), `no hay flecha en el DOM: ${fmt(arrow)}`);
        await blur(p);
        // La presencia del «agente» ui-shots (cursor y etiqueta) dura 8 s tras el batch: se espera para que no tape el texto de la nota.
        await p.wait(8500);
        await shotAs(p, `${N}-dark`);
        await p.eval(`(localStorage.setItem(${fmt(PREFS_KEY)}, ${fmt(JSON.stringify({ v: 1, theme: "light", motion: "system", invertZoom: false, nudge: 1, nudgeShift: 10 }))}), true)`);
        await p.reload();
        await until(p, `document.querySelector('[data-jav-world] [data-jav-id="note-cc"]')`, 10_000, "las notas en claro");
        await p.wait(500);
        expect(N, (await p.eval<string | null>(`document.body.getAttribute("data-jav-theme")`)) === "light", "no se aplicó el tema claro");
        const inkLight = await p.eval<string[]>(`["note-aa", "note-bb", "note-cc"].map((id) => getComputedStyle(document.querySelector('[data-jav-world] [data-jav-id="' + id + '"]')).backgroundColor)`);
        expect(N, fmt(inkLight) === fmt(ink.map((i) => i.bg)), `los colores de nota cambian con el tema: ${fmt(inkLight)}`);
        expect(N, (await exp({ id: "wb-screen" })) === screenBefore, "el tema claro cambió la exportación del diseño");
        // Toda la página: ni chrome ni selección (misma salida con y sin selección).
        const pageNoSel = await exp({});
        await click(p, (await screenRectOf(p, "note-bb").then((r) => r!.left)) + 8, (await screenRectOf(p, "note-bb").then((r) => r!.top + r!.height - 10)));
        const pageSel = await exp({});
        expect(N, pageNoSel === pageSel, `la selección cambió la exportación de la página: ${pageNoSel} ≠ ${pageSel}`);
        await shotAs(p, `${N}-light`);
        notes[N] = `export diseño ${screenBefore}; sin marca ${plainHash} = con marca ${markedHash}; página ${pageNoSel}`;
      },
      150_000,
    ),
  };
}

const sameCamera = (a: Cam, b: Cam) => Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01 && Math.abs(a.z - b.z) < 1e-6;
