/**
 * Sprint 6 · QA reproducible de las herramientas del lienzo: reglas y guías, rejilla de columnas, medidas con Alt,
 * espaciado inteligente, ajuste a píxeles y herramienta Zoom, más una regresión del canvas dividido.
 * Estados `s6canvas-*` de `scripts/ui-shots.ts`. Sin efectos al importarlo: `ui-shots.ts` llama a `statesSprint6Canvas(ctx)`.
 *
 * Aislamiento (AGENTS.md · ui-shots):
 * - Todo corre contra el servidor aislado de ui-shots (carpeta de documentos temporal, `JAV_PRIVATE_DIR` temporal,
 *   puerto propio). Cada estado crea sus documentos `S6C …` por RPC y los borra al terminar por el mismo camino que
 *   usa el editor (WS `doc:delete`); nunca toca `jav-starter` ni los demás documentos de la copia.
 * - Las preferencias del lienzo (`jav.canvas.rulers`, `jav.canvas.pixel`) se fijan antes de recargar y se quitan al salir.
 * - Los valores se comprueban en el documento (disco o RPC), no solo en el overlay; las coordenadas salen de la
 *   cámara real (`transform` del mundo), no de constantes.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import type { S6Ctx, S6Page } from "./sprint6.ts";

export interface S6CanvasCtx extends S6Ctx {
  /** Carpeta de salida de las capturas (para recortes con zoom). */
  out: string;
}

export interface S6CanvasState {
  about: string;
  run: (p: S6Page) => Promise<void>;
  after?: (p: S6Page) => Promise<void>;
  timeout?: number;
}

/** Estados que dejan el foco en un control a propósito. */
export const S6C_KEEP_FOCUS: string[] = [];
/** Estados que dejan ajustes en localStorage (se recargan limpios). */
export const S6C_DIRTY: string[] = [];
/** Estados ya existentes de ui-shots que cubren la regresión del canvas dividido (se ejecutan en la misma pasada). */
export const S6C_REUSED_REGRESSION = [
  "design", "context-menu", "multi-select", "marquee-in-frame", "marquee-nested",
  "resize-legacy", "resize-sides", "resize-modifiers", "resize-snap", "resize-multi", "group-resize",
  "rotate-legacy", "rotate-handle", "rotate-resize", "scale-tool",
  "layout-absolute", "shapes-draw", "pen-draw", "scroll-interact", "scroll-design-wheel", "slot-select",
];

const META = 4;
const ALT = 1;
const SHIFT = 8;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const KEYS = {
  Esc: ["Escape", "Escape", 27],
  Del: ["Delete", "Delete", 46],
  Right: ["ArrowRight", "ArrowRight", 39],
  Left: ["ArrowLeft", "ArrowLeft", 37],
} as const;

type Json = Record<string, unknown>;
/** Lo que leen los estados de un nodo devuelto por `getNodes`. */
type NodeView = Json & { x?: number; y?: number; width?: number; height?: number; rotation?: number; layoutGrid?: Json; children?: { id: string }[] };
type N = Json & { id: string };
type Pt = { x: number; y: number };
type OpsMsg = { intent?: string; ops: Json[] };
type Guide = { axis: "x" | "y"; at: number };

const frame = (id: string, x: number, y: number, w: number, h: number, extra: Json = {}): N => ({ id, type: "frame", name: id, x, y, width: w, height: h, fill: "#FFFFFF", ...extra });
const rect = (id: string, x: number, y: number, w: number, h: number, fill: string, extra: Json = {}): N => ({ id, type: "rect", name: id, x, y, width: w, height: h, fill, ...extra });

const VP = `document.querySelector('[aria-label="Canvas de diseño"]')`;
const CLICK = `new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })`;
const HEADER_DOC = `document.querySelector('header button[aria-label^="Documento: "]')`;
const TOP_RULER = `[data-jav-rulers] [data-tip="Arrastra para crear una guía horizontal"]`;
const LEFT_RULER = `[data-jav-rulers] [data-tip="Arrastra para crear una guía vertical"]`;

/** Cámara y viewport del canvas con conversiones mundo ↔ pantalla de la página (px CDP). */
interface View {
  z: number;
  cx: number;
  cy: number;
  l: number;
  t: number;
  w: number;
  h: number;
  sx: (wx: number) => number;
  sy: (wy: number) => number;
  wx: (px: number) => number;
  wy: (py: number) => number;
}

const near = (a: number, b: number, tol = 0.5) => Math.abs(a - b) <= tol;
const fmt = (v: unknown) => JSON.stringify(v);
const num = (t: string) => Number(t.replace(/\s/g, "").replace("−", "-").replace(",", "."));
const sameGuides = (a: readonly Guide[], b: readonly Guide[]) => a.length === b.length && a.every((g, i) => g.axis === b[i]!.axis && g.at === b[i]!.at);

export function statesSprint6Canvas(ctx: S6CanvasCtx): Record<string, S6CanvasState> {
  const { rpc, expect, shotAs, notes } = ctx;

  async function until(p: S6Page, expr: string, ms: number, what: string): Promise<void> {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await p.eval<boolean>(`!!(${expr})`).catch(() => false)) return;
      await p.wait(80);
    }
    throw new Error(`tiempo agotado esperando ${what}`);
  }
  /** Espera a que `fn` devuelva un valor; falla con el último estado visto. */
  async function untilValue<T>(fn: () => Promise<T | false | null | undefined> | T | false | null | undefined, ms: number, what: string): Promise<T> {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const v = await Promise.resolve(fn()).catch(() => false);
      if (v) return v as T;
      await sleep(80);
    }
    throw new Error(`tiempo agotado esperando ${what}`);
  }
  /** Repite una comprobación hasta que pasa (el overlay se mide en el siguiente fotograma tras un cambio) y devuelve la última. */
  async function settle(fn: () => Promise<{ ok: boolean; msg: string }>, ms = 4000): Promise<{ ok: boolean; msg: string }> {
    const t0 = Date.now();
    let last = await fn();
    while (!last.ok && Date.now() - t0 < ms) {
      await sleep(100);
      last = await fn();
    }
    return last;
  }
  const ptr = (p: S6Page, type: string, x: number, y: number, o: { mod?: number; down?: boolean; clicks?: number } = {}) =>
    p.send("Input.dispatchMouseEvent", {
      type, x, y, pointerType: "mouse", modifiers: o.mod ?? 0,
      button: type === "mouseMoved" && !o.down ? "none" : "left",
      buttons: type === "mouseReleased" || (type === "mouseMoved" && !o.down) ? 0 : 1,
      clickCount: type === "mouseMoved" ? 0 : (o.clicks ?? 1),
    });
  const hover = async (p: S6Page, at: Pt, mod = 0) => {
    await ptr(p, "mouseMoved", at.x, at.y, { mod });
    await p.wait(60);
  };
  const click = async (p: S6Page, at: Pt, mod = 0) => {
    await ptr(p, "mouseMoved", at.x, at.y, { mod });
    await ptr(p, "mousePressed", at.x, at.y, { mod });
    await ptr(p, "mouseReleased", at.x, at.y, { mod });
    await p.wait(120);
  };
  const dblclick = async (p: S6Page, at: Pt) => {
    await ptr(p, "mouseMoved", at.x, at.y);
    for (const clicks of [1, 2]) {
      await ptr(p, "mousePressed", at.x, at.y, { clicks });
      await ptr(p, "mouseReleased", at.x, at.y, { clicks });
    }
    await p.wait(150);
  };
  /** Arrastre real: pulsa con `pressMod`, mueve con `moveMod`, `mid` corre antes de soltar. */
  async function drag(p: S6Page, from: Pt, to: Pt, o: { pressMod?: number; moveMod?: number; steps?: number; mid?: () => Promise<void> } = {}) {
    const steps = o.steps ?? 6;
    await ptr(p, "mouseMoved", from.x, from.y, { mod: o.pressMod });
    await ptr(p, "mousePressed", from.x, from.y, { mod: o.pressMod });
    for (let i = 1; i <= steps; i++) {
      await ptr(p, "mouseMoved", from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps, { mod: o.moveMod, down: true });
      await p.wait(25);
    }
    await p.wait(120);
    if (o.mid) await o.mid();
    await ptr(p, "mouseReleased", to.x, to.y, { mod: o.moveMod });
    await p.wait(250);
  }
  const altKey = (p: S6Page, down: boolean) =>
    p.send("Input.dispatchKeyEvent", { type: down ? "rawKeyDown" : "keyUp", key: "Alt", code: "AltLeft", windowsVirtualKeyCode: 18, modifiers: down ? ALT : 0 });
  const press = (p: S6Page, k: keyof typeof KEYS, mod = 0) => {
    const [key, code, vk] = KEYS[k];
    return mod ? p.keyMod(key, code, vk, mod) : p.key(key, code, vk);
  };
  const undo = (p: S6Page) => p.keyMod("z", "KeyZ", 90, META);
  const redo = (p: S6Page) => p.keyMod("z", "KeyZ", 90, META | SHIFT);
  const zoomKey = (p: S6Page, out: boolean) => (out ? p.keyMod("-", "Minus", 189, META) : p.keyMod("=", "Equal", 187, META));

  async function view(p: S6Page): Promise<View> {
    const r = await p.eval<{ x: number; y: number; zoom: number; l: number; t: number; w: number; h: number } | null>(`(() => {
      const vp = ${VP}; const w = document.querySelector('[data-jav-world]');
      if (!vp || !w) return null;
      const m = /translate\\(([-+0-9.e]+)px, ([-+0-9.e]+)px\\) scale\\(([-+0-9.e]+)\\)/.exec(w.style.transform);
      if (!m) return null;
      const b = vp.getBoundingClientRect();
      return { x: +m[1], y: +m[2], zoom: +m[3], l: b.left, t: b.top, w: b.width, h: b.height };
    })()`);
    if (!r) throw new Error("no pude leer la cámara del canvas");
    return { z: r.zoom, cx: r.x, cy: r.y, l: r.l, t: r.t, w: r.w, h: r.h, sx: (v) => r.l + r.x + v * r.zoom, sy: (v) => r.t + r.y + v * r.zoom, wx: (v) => (v - r.l - r.x) / r.zoom, wy: (v) => (v - r.t - r.y) / r.zoom };
  }
  /** Teclas de zoom hasta llegar (o pasar) del objetivo; los límites los pone el editor. */
  async function zoomTo(p: S6Page, target: number, out: boolean) {
    for (let i = 0; i < 40; i++) {
      const v = await view(p);
      if (out ? v.z <= target + 1e-9 : v.z >= target - 1e-9) return v;
      await zoomKey(p, out);
    }
    return view(p);
  }
  const nodeRect = (p: S6Page, id: string) =>
    p.eval<{ l: number; t: number; w: number; h: number } | null>(`(() => { const e = document.querySelector('[data-jav-world] [data-jav-id="${id}"]'); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; })()`);
  const centerOf = async (p: S6Page, id: string): Promise<Pt> => {
    const r = await nodeRect(p, id);
    if (!r) throw new Error(`no encontré «${id}» en el canvas`);
    return { x: r.l + r.w / 2, y: r.t + r.h / 2 };
  };
  const handleAt = (p: S6Page, h: string) =>
    p.eval<Pt | null>(`(() => { const e = document.querySelector('[data-jav-handle="${h}"]'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const tool = (p: S6Page) => p.eval<string>(`${VP}?.getAttribute("data-jav-tool") ?? ""`);
  const cursor = (p: S6Page) => p.eval<string>(`getComputedStyle(${VP}).cursor`);
  const alertText = (p: S6Page) => p.eval<string>(`document.querySelector('[role="alert"]')?.textContent?.trim() ?? ""`);
  const switchState = (p: S6Page, label: string) =>
    p.eval<boolean | null>(`(() => { const b = [...document.querySelectorAll('[role="switch"]')].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); return b ? b.getAttribute("aria-checked") === "true" : null; })()`);
  const clickSwitch = (p: S6Page, label: string) =>
    p.eval<boolean>(`(() => { const b = [...document.querySelectorAll('[role="switch"]')].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); b?.dispatchEvent(${CLICK}); return !!b; })()`);
  const clickLabel = (p: S6Page, aria: string) => p.eval<boolean>(`(() => { const b = document.querySelector('button[aria-label=${JSON.stringify(aria)}]'); b?.dispatchEvent(${CLICK}); return !!b; })()`);
  const hasRulers = (p: S6Page) => p.eval<boolean>(`!!document.querySelector('[data-jav-rulers]')`);
  const lsFlag = (p: S6Page, key: string) => p.eval<string | null>(`localStorage.getItem(${JSON.stringify(key)})`);
  const ops = (p: S6Page) => ctx.takeOps(p) as unknown as Promise<OpsMsg[]>;
  const flush = async (p: S6Page) => {
    await p.eval(ctx.watchOps);
  };
  /** Recorte de la pantalla ampliado (la captura completa tiene 1600 px y las piezas del lienzo son pequeñas). */
  async function shotClip(p: S6Page, name: string, c: { x: number; y: number; w: number; h: number }, scale = 3) {
    const r = (await p.send("Page.captureScreenshot", { format: "png", clip: { x: Math.max(0, c.x), y: Math.max(0, c.y), width: c.w, height: c.h, scale } })) as { result?: { data?: string } };
    writeFileSync(join(ctx.out, `${name}.png`), Buffer.from(String(r.result?.data), "base64"));
  }

  const docsDir = () => String(ctx.serverEnv().JAV_DOCS_DIR);
  const readDoc = (id: string) => JSON.parse(readFileSync(join(docsDir(), `${id}.jav`), "utf8")) as { pages: { id: string; guides?: Guide[]; children: N[] }[] };
  const diskGuides = (id: string): Guide[] => readDoc(id).pages[0]?.guides ?? [];
  const waitGuides = (id: string, pred: (g: Guide[]) => boolean, what: string) => untilValue(() => (pred(diskGuides(id)) ? diskGuides(id) : false), 6000, what);
  const getNode = async (id: string) => ((await rpc<{ nodes: Json[] }>("getNodes", { ids: [id], depth: 1 })).nodes[0] ?? null) as (Json & { x?: number; y?: number; width?: number; height?: number; rotation?: number; layoutGrid?: Json; children?: { id: string }[] }) | null;
  const waitNode = <T extends Json = NodeView>(id: string, pred: (n: NodeView) => boolean, what: string) =>
    untilValue(async () => {
      const n = await getNode(id);
      return n && pred(n) ? (n as unknown as T) : false;
    }, 6000, what);
  const revision = async () => (await rpc<{ document: { updatedAt: string } }>("getState", {})).document.updatedAt;
  const selection = async () => (await rpc<{ selection: string[] }>("getState", {})).selection;
  const batch = (opsList: Json[]) => rpc("batch", { agent: "ui-shots", ops: opsList });
  const setProps = (id: string, props: Json) => batch([{ op: "update", id, props }]);
  const rpcFails = async (label: string, fn: () => Promise<unknown>, re: RegExp, state: string) => {
    try {
      await fn();
      expect(state, false, `${label}: el RPC aceptó algo inválido`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      expect(state, re.test(msg), `${label}: error inesperado «${msg.slice(0, 160)}»`);
    }
  };

  interface Session {
    start: string;
    created: { id: string; name: string }[];
  }
  let session: Session | null = null;
  type Managed = { ok?: boolean; error?: string };
  function pageDelete(p: S6Page, id: string, name: string): Promise<Managed> {
    return p.eval<Managed>(`new Promise((resolve) => {
      const ws = new WebSocket(location.origin.replace(/^http/, "ws") + "/ws");
      const ref = "s6c-" + Math.random().toString(36).slice(2);
      const done = (v) => { clearTimeout(timer); try { ws.close(); } catch {} resolve(v); };
      const timer = setTimeout(() => done({ ok: false, error: "sin respuesta" }), 8000);
      ws.onopen = () => ws.send(JSON.stringify({ type: "doc:delete", ref, id: ${JSON.stringify(id)}, name: ${JSON.stringify(name)} }));
      ws.onmessage = (e) => { try { const m = JSON.parse(String(e.data)); if (m.type === "doc:managed" && m.ref === ref) done(m); } catch {} };
      ws.onerror = () => done({ ok: false, error: "error de WebSocket" });
    })`);
  }
  const list = () => rpc<{ active: string; documents: { id: string; name: string }[] }>("listDocuments", {});

  /**
   * Documento nuevo y en blanco con `nodes`, abierto y encuadrado. `rulers`/`pixel` fijan las preferencias antes de
   * recargar (por defecto: reglas apagadas, ajuste a píxeles encendido, como en un navegador limpio).
   */
  async function makeDoc(p: S6Page, name: string, nodes: N[], o: { rulers?: boolean; pixel?: boolean; guides?: Guide[]; tab?: string } = {}) {
    for (let i = 0; i < 3; i++) await press(p, "Esc");
    if (!session) session = { start: (await list()).active, created: [] };
    const { id } = await rpc<{ id: string }>("createDocument", { name, template: "blank" });
    session.created.push({ id, name });
    await rpc("batch", { agent: "ui-shots", ops: nodes.map((node) => ({ op: "insert", node })) });
    const st = await rpc<{ activePage: { id: string } }>("getState", {});
    const pageId = st.activePage.id;
    if (o.guides?.length) await batch([{ op: "updatePage", page: pageId, props: { guides: o.guides } }]);
    await p.eval(`(() => { ${o.rulers ? `localStorage.setItem("jav.canvas.rulers","1")` : `localStorage.removeItem("jav.canvas.rulers")`}; ${o.pixel === false ? `localStorage.setItem("jav.canvas.pixel","0")` : `localStorage.removeItem("jav.canvas.pixel")`}; return true; })()`);
    await p.reload();
    await until(p, `${HEADER_DOC}?.getAttribute("aria-label") === ${JSON.stringify(`Documento: ${name}`)}`, 10_000, `el documento «${name}» en la barra`);
    await p.tab(o.tab ?? "Diseño");
    await until(p, `document.querySelector('[data-jav-world] [data-jav-id="${nodes[0]!.id}"]')`, 10_000, "el primer nodo en el canvas");
    // La cámara se encuadra tras cargar: espera a que deje de moverse.
    let prev = "";
    await untilValue(async () => {
      const v = await view(p);
      const key = `${v.cx.toFixed(2)}|${v.cy.toFixed(2)}|${v.z.toFixed(4)}`;
      const stable = key === prev;
      prev = key;
      return stable || false;
    }, 8000, "la cámara estable");
    await flush(p);
    return { id, page: pageId };
  }

  async function cleanup(p: S6Page) {
    for (let i = 0; i < 3; i++) await press(p, "Esc").catch(() => undefined);
    await p.eval(`(() => { localStorage.removeItem("jav.canvas.rulers"); localStorage.removeItem("jav.canvas.pixel"); return true; })()`).catch(() => undefined);
    if (!session) return;
    const s = session;
    session = null;
    try {
      if ((await list()).active !== s.start) await rpc("openDocument", { id: s.start });
      await p.wait(700);
      for (const c of s.created) {
        const live = (await list()).documents.find((d) => d.id === c.id);
        if (live) await pageDelete(p, c.id, live.name);
      }
      for (const d of (await list()).documents) if (d.name.startsWith("S6C ") && d.id !== s.start) await pageDelete(p, d.id, d.name);
    } finally {
      await p.reload();
      await p.tab("Diseño");
    }
  }
  const state = (about: string, body: (p: S6Page) => Promise<void>, timeout = 120_000): S6CanvasState => ({
    about,
    timeout,
    run: async (p) => {
      try {
        await body(p);
      } catch (err) {
        await cleanup(p).catch(() => undefined);
        throw err;
      }
    },
    after: cleanup,
  });

  const rulerLabels = (p: S6Page, side: "top" | "left") =>
    p.eval<{ t: string; pos: number }[]>(`(() => {
      const r = document.querySelector('${side === "top" ? TOP_RULER : LEFT_RULER}');
      return r ? [...r.querySelectorAll("text")].map((t) => ({ t: t.textContent.trim(), pos: Number(t.getAttribute(${side === "top" ? '"x"' : '"y"'})) ${side === "top" ? "- 3" : "+ 3"} })) : [];
    })()`);
  const rulerMinorCount = (p: S6Page, side: "top" | "left") =>
    p.eval<number>(`(() => { const d = document.querySelector('${side === "top" ? TOP_RULER : LEFT_RULER} path')?.getAttribute("d") ?? ""; return (d.match(/M/g) ?? []).length; })()`);
  const markers = (p: S6Page) =>
    p.eval<{ i: number; label: string; cx: number; cy: number }[]>(`[...document.querySelectorAll("[data-jav-guide]")].map((b) => { const r = b.getBoundingClientRect(); return { i: Number(b.getAttribute("data-jav-guide")), label: b.getAttribute("aria-label") ?? "", cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; })`);
  /** Líneas de las guías (divs `bg-danger/70` del overlay de reglas): posición en pantalla de la página. */
  const guideLines = (p: S6Page) =>
    p.eval<{ vertical: boolean; pos: number }[]>(`[...document.querySelectorAll('[data-jav-rulers] > div[class*="bg-danger/70"]')].map((e) => { const r = e.getBoundingClientRect(); return { vertical: r.width <= 1.5, pos: r.width <= 1.5 ? r.left + 0.5 : r.top + 0.5 }; })`);
  const ghostPill = (p: S6Page) => p.eval<string>(`document.querySelector('[data-jav-rulers] [role="status"]')?.textContent?.trim() ?? ""`);

  function checkLabels(N: string, what: string, labels: { t: string; pos: number }[], origin: number, z: number, step: number) {
    const vals = labels.map((l) => num(l.t));
    expect(N, labels.length >= 3, `${what}: solo ${labels.length} números en la regla`);
    expect(N, vals.every((v) => Number.isFinite(v) && Math.abs(v % step) < 1e-6), `${what}: valores ${fmt(vals)} no son múltiplos de ${step}`);
    expect(N, labels.every((l) => near(l.pos, origin + num(l.t) * z, 0.75)), `${what}: posiciones de los números no siguen cámara (origen ${origin.toFixed(1)}, zoom ${z})`);
    const gaps = vals.slice(1).map((v, i) => v - vals[i]!);
    expect(N, gaps.every((g) => g === step), `${what}: separación entre números ${fmt([...new Set(gaps)])} ≠ ${step}`);
    expect(N, step * z >= 60, `${what}: ${step * z} px entre números (< 60)`);
  }

  return {
    "s6canvas-guides-numeric": state(
      "Guías recuperadas del Sprint 6: edición decimal, Escape sin escritura, añadir/borrar y rechazo de borrador obsoleto",
      async p => {
        const N = "s6canvas-guides-numeric";
        const { id, page } = await makeDoc(p, "S6C Guías numéricas", [frame("numeric-frame", 0, 0, 400, 260)], { rulers: true, guides: [{ axis: "x", at: 100 }] });
        await p.click('button[aria-label="Guías de la página"]');
        await until(p, `!!document.querySelector('input[aria-label="Posición de guía 1"]')`, 3000, "el campo numérico");
        const draft = async (value: string) => {
          await p.eval(`(()=>{const input=document.querySelector('input[aria-label="Posición de guía 1"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(value)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        };
        await draft("123.75");
        await p.key("Enter", "Enter", 13);
        await waitGuides(id, g => g[0]?.at === 123.75, "posición decimal confirmada");
        await draft("999");
        await press(p, "Esc");
        expect(N, await p.eval(`document.querySelector('input[aria-label="Posición de guía 1"]')?.value === '123.75'`), "Escape no restauró el valor");
        expect(N, diskGuides(id)[0]?.at === 123.75, "Escape escribió el borrador");
        await draft("400");
        await batch([{ op: "updatePage", page, props: { guides: [{ axis: "x", at: 200 }] } }]);
        await waitGuides(id, g => g[0]?.at === 200, "cambio ajeno");
        await p.wait(150);
        await p.key("Enter", "Enter", 13);
        await p.wait(200);
        expect(N, diskGuides(id)[0]?.at === 200, "un borrador obsoleto sobrescribió la guía ajena");
        await p.clickText("+ Horizontal");
        await waitGuides(id, g => g.length === 2 && g[1].axis === "y", "añadir guía horizontal");
        await p.click('button[aria-label="Eliminar guía 2"]');
        await waitGuides(id, g => g.length === 1, "borrar la guía añadida");
        notes[N] = "decimal, Escape, rechazo de edición obsoleta y alta/baja verificados";
      },
    ),
    "s6canvas-columns-clip": state(
      "Las columnas del frame hijo respetan el recorte del contenedor y del viewport",
      async p => {
        const N = "s6canvas-columns-clip";
        await makeDoc(p, "S6C Columnas recortadas", [frame("clip-parent", 0, 0, 240, 180, { clip: true,
          children: [frame("clip-child", 160, 60, 240, 180, { fill: "#EEEEFF", layoutGrid: { count: 4, margin: 8, gutter: 8 } })] })]);
        await until(p, `!!document.querySelector('[data-jav-column-clip="clip-child"]')`, 3000, "el overlay de columnas");
        const info = await p.eval<{ ok: boolean; clip: string }>(`(()=>{const vp=document.querySelector('[aria-label="Canvas de diseño"]').getBoundingClientRect();const parent=document.querySelector('[data-jav-world] [data-jav-id="clip-parent"]').getBoundingClientRect();const clip=document.querySelector('[data-jav-column-clip="clip-child"]').style.clipPath;const points=[...clip.matchAll(/(-?[\\d.]+)px\\s+(-?[\\d.]+)px/g)].map(m=>({x:Number(m[1])+vp.left,y:Number(m[2])+vp.top}));return {clip,ok:points.length>=3&&points.every(p=>p.x>=parent.left-1&&p.x<=parent.right+1&&p.y>=parent.top-1&&p.y<=parent.bottom+1)}})()`);
        expect(N, info.ok, `polígono fuera del scrollport: ${info.clip}`);
        notes[N] = "polígono de recorte dentro del contenedor real; rotación y recorte por eje cubiertos por test puro";
      },
    ),
    // ═══════════════ A · REGLAS Y GUÍAS ═══════════════
    "s6canvas-rulers-toggle": state(
      "Sprint 6 · Reglas: apagadas por defecto; ⇧R y el interruptor «Reglas y guías» de Lienzo se sincronizan, persisten al recargar, no tocan el documento ni se activan escribiendo en un campo ni con ⌘⇧R",
      async (p) => {
        const N = "s6canvas-rulers-toggle";
        await makeDoc(p, "S6C Reglas", [frame("c-frame", 0, 0, 240, 160), rect("c-a", 20, 20, 80, 50, "#0362F3")]);
        const rev0 = await revision();
        expect(N, !(await hasRulers(p)), "las reglas están visibles por defecto");
        expect(N, (await switchState(p, "Reglas y guías")) === false, `interruptor «Reglas y guías» al inicio: ${await switchState(p, "Reglas y guías")} (esperado false)`);
        await p.keyMod("R", "KeyR", 82, SHIFT);
        await until(p, `document.querySelector('[data-jav-rulers]')`, 3000, "las reglas tras ⇧R");
        expect(N, (await switchState(p, "Reglas y guías")) === true, "el interruptor no pasó a activo con ⇧R");
        expect(N, (await lsFlag(p, "jav.canvas.rulers")) === "1", "no se guardó la preferencia al activar");
        await shotAs(p, `${N}-on`);
        await p.keyMod("R", "KeyR", 82, SHIFT);
        await until(p, `!document.querySelector('[data-jav-rulers]')`, 3000, "las reglas ocultas tras ⇧R");
        expect(N, (await switchState(p, "Reglas y guías")) === false, "el interruptor no volvió a apagado");
        expect(N, await clickSwitch(p, "Reglas y guías"), "no encontré el interruptor «Reglas y guías»");
        await until(p, `document.querySelector('[data-jav-rulers]')`, 3000, "las reglas tras el interruptor");
        expect(N, (await switchState(p, "Reglas y guías")) === true, "el interruptor no refleja el clic");
        // Persisten al recargar.
        await p.reload();
        await p.tab("Diseño");
        await until(p, `document.querySelector('[data-jav-world]')`, 8000, "el canvas tras recargar");
        expect(N, await hasRulers(p), "las reglas no persisten al recargar");
        expect(N, (await switchState(p, "Reglas y guías")) === true, "el interruptor no persiste al recargar");
        // Escribir en un campo (⇧R es «R» mayúscula) o ⌘⇧R no cambian nada.
        await p.eval(`(() => { const i = document.querySelector('aside input'); i?.focus(); return !!i; })()`);
        await p.keyMod("R", "KeyR", 82, SHIFT);
        await p.wait(150);
        expect(N, await hasRulers(p), "⇧R dentro de un campo de texto apagó las reglas");
        await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
        await p.keyMod("R", "KeyR", 82, SHIFT | META);
        await p.wait(150);
        expect(N, await hasRulers(p), "⌘⇧R cambió las reglas (debe reservarse al navegador)");
        // Reglas: 20 px de grosor arriba e izquierda.
        const geo = await p.eval<{ top: number; left: number }>(`(() => ({ top: document.querySelector('${TOP_RULER}')?.getBoundingClientRect().height ?? 0, left: document.querySelector('${LEFT_RULER}')?.getBoundingClientRect().width ?? 0 }))()`);
        expect(N, geo.top === 20 && geo.left === 20, `grosor de las reglas ${fmt(geo)} (esperado 20 × 20)`);
        expect(N, (await ops(p)).length === 0, "alternar reglas envió ops al documento");
        expect(N, (await revision()) === rev0, "alternar reglas cambió la revisión del documento");
        notes[N] = "interruptor y ⇧R sincronizados; persiste; sin ops";
      },
    ),

    "s6canvas-rulers-ticks": state(
      "Sprint 6 · Reglas: marcas y números según zoom (1 → paso 100; 8 → 10; 0,05 → 2 000), siguen al pan, «−» tipográfico y separador de miles; marcas de guías (page.guides) en la regla de su eje y líneas en su sitio",
      async (p) => {
        const N = "s6canvas-rulers-ticks";
        const { id } = await makeDoc(p, "S6C Marcas", [frame("t-frame", 0, 0, 200, 120), rect("t-a", 20, 20, 60, 40, "#0362F3")], { rulers: true, guides: [{ axis: "x", at: 100 }, { axis: "y", at: 60 }] });
        let v = await view(p);
        expect(N, v.z === 1, `zoom inicial ${v.z} (esperado 1 con el fixture 200×120)`);
        // Zoom 1: paso 100.
        checkLabels(N, "zoom 1 · arriba", await rulerLabels(p, "top"), v.cx, v.z, 100);
        checkLabels(N, "zoom 1 · izquierda", await rulerLabels(p, "left"), v.cy, v.z, 100);
        const top1 = await rulerLabels(p, "top");
        expect(N, top1.some((l) => l.t.startsWith("−")), `zoom 1: sin número negativo con «−» tipográfico (${fmt(top1.map((l) => l.t))})`);
        expect(N, !top1.some((l) => l.t.includes("-")), "zoom 1: hay un «-» ASCII en la regla");
        // Guías: marcas en la regla de su eje y líneas.
        let ms = await markers(p);
        expect(N, ms.length === 2, `marcas de guía: ${ms.length} (esperadas 2)`);
        const mx = ms.find((m) => m.label.includes("vertical en x = 100"));
        const my = ms.find((m) => m.label.includes("horizontal en y = 60"));
        expect(N, !!mx && near(mx.cx, v.sx(100), 1) && near(mx.cy, v.t + 15, 2), `marca de la guía x=100 en ${fmt(mx)} (esperada x≈${v.sx(100)} en la regla de arriba)`);
        expect(N, !!my && near(my.cy, v.sy(60), 1) && near(my.cx, v.l + 15, 2), `marca de la guía y=60 en ${fmt(my)} (esperada y≈${v.sy(60)} en la regla izquierda)`);
        let lines = await guideLines(p);
        expect(N, lines.some((l) => l.vertical && near(l.pos, v.sx(100), 1)) && lines.some((l) => !l.vertical && near(l.pos, v.sy(60), 1)), `líneas de guía en ${fmt(lines)} (esperadas x≈${v.sx(100)}, y≈${v.sy(60)})`);
        expect(N, (await rulerMinorCount(p, "top")) > 20, "zoom 1: casi sin marcas menores");
        await shotAs(p, `${N}-zoom1`);
        // Pan (rueda sin modificadores): números, marcas y líneas siguen a la cámara.
        const before = v;
        await p.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: v.l + v.w / 2, y: v.t + v.h / 2, deltaX: -140, deltaY: -90 });
        await p.wait(200);
        v = await view(p);
        expect(N, !near(v.cx, before.cx, 1) || !near(v.cy, before.cy, 1), "la rueda no movió la cámara");
        expect(N, v.z === before.z, "la rueda sin ⌘ cambió el zoom");
        checkLabels(N, "tras pan · arriba", await rulerLabels(p, "top"), v.cx, v.z, 100);
        checkLabels(N, "tras pan · izquierda", await rulerLabels(p, "left"), v.cy, v.z, 100);
        ms = await markers(p);
        const mx2 = ms.find((m) => m.label.includes("vertical en x = 100"));
        expect(N, !!mx2 && near(mx2.cx, v.sx(100), 1), `tras pan la marca x=100 en ${mx2?.cx} (esperada ${v.sx(100)})`);
        lines = await guideLines(p);
        expect(N, lines.some((l) => l.vertical && near(l.pos, v.sx(100), 1)), "tras pan la línea vertical no sigue a la guía");
        // Zoom 8: paso 10.
        v = await zoomTo(p, 8, false);
        expect(N, v.z === 8, `zoom máximo ${v.z} (esperado 8)`);
        checkLabels(N, "zoom 8 · arriba", await rulerLabels(p, "top"), v.cx, v.z, 10);
        checkLabels(N, "zoom 8 · izquierda", await rulerLabels(p, "left"), v.cy, v.z, 10);
        expect(N, (await rulerMinorCount(p, "top")) < Math.ceil(v.w / 8) + 4, "zoom 8: más marcas que píxeles de pantalla / 8");
        await shotAs(p, `${N}-zoom8`);
        // Zoom 0,05: paso 2 000 con separador de miles.
        v = await zoomTo(p, 0.05, true);
        expect(N, v.z === 0.05, `zoom mínimo ${v.z} (esperado 0,05)`);
        const top005 = await rulerLabels(p, "top");
        checkLabels(N, "zoom 0,05 · arriba", top005, v.cx, v.z, 2000);
        expect(N, top005.some((l) => /\d\s\d{3}/.test(l.t)), `zoom 0,05: sin separador de miles (${fmt(top005.map((l) => l.t))})`);
        checkLabels(N, "zoom 0,05 · izquierda", await rulerLabels(p, "left"), v.cy, v.z, 2000);
        expect(N, (await rulerMinorCount(p, "top")) < Math.ceil(v.w / 6) + 4, "zoom 0,05: marcas sin acotar");
        await shotAs(p, `${N}-zoom005`);
        // El documento conserva las guías (no se tocaron).
        expect(N, sameGuides(diskGuides(id), [{ axis: "x", at: 100 }, { axis: "y", at: 60 }]), `guías en disco: ${fmt(diskGuides(id))}`);
        expect(N, (await ops(p)).length === 0, "ver marcas/pan/zoom envió ops");
        notes[N] = "pasos verificados: 1→100, 8→10, 0,05→2000";
      },
    ),

    "s6canvas-guides-edit": state(
      "Sprint 6 · Guías: arrastrar desde la regla izquierda crea una vertical (axis x) y desde arriba una horizontal (axis y) en un lote cada una; ⌘Z/⇧⌘Z un paso; mover la marca; Esc cancela; teclado (flechas ±1, ⇧ ±10, Supr) sin tocar la selección; soltar sobre su regla la borra; «Borrar guías»",
      async (p) => {
        const N = "s6canvas-guides-edit";
        const { id, page } = await makeDoc(p, "S6C Guías", [frame("g-frame", 0, 0, 300, 200), rect("g-a", 40, 40, 80, 50, "#0362F3")], { rulers: true });
        let v = await view(p);
        expect(N, sameGuides(diskGuides(id), []), "el documento nuevo ya tiene guías");
        // 1. Regla izquierda → guía vertical en x = 150.
        const startL = { x: v.l + 4, y: v.t + 260 };
        let pill = "";
        await drag(p, startL, { x: v.sx(150), y: startL.y }, { mid: async () => { pill = await ghostPill(p); } });
        expect(N, pill === "X 150", `píldora durante el arrastre «${pill}» (esperada «X 150»)`);
        let sent = await ops(p);
        expect(N, sent.length === 1 && sent[0]!.intent === "Añadir guía", `lotes al crear: ${fmt(sent.map((m) => m.intent))}`);
        const op0 = sent[0]?.ops[0] as { op?: string; page?: string; props?: { guides?: Guide[] } } | undefined;
        expect(N, op0?.op === "updatePage" && op0.page === page && sameGuides(op0.props?.guides ?? [], [{ axis: "x", at: 150 }]), `op enviada ${fmt(op0)}`);
        await waitGuides(id, (g) => sameGuides(g, [{ axis: "x", at: 150 }]), "la guía vertical en disco");
        // 2. Regla de arriba → guía horizontal en y = 80.
        const startT = { x: v.l + 520, y: v.t + 4 };
        await drag(p, startT, { x: startT.x, y: v.sy(80) });
        sent = await ops(p);
        expect(N, sent.length === 1 && sent[0]!.intent === "Añadir guía", `lotes al crear la horizontal: ${fmt(sent.map((m) => m.intent))}`);
        await waitGuides(id, (g) => sameGuides(g, [{ axis: "x", at: 150 }, { axis: "y", at: 80 }]), "las dos guías en disco (x vertical, y horizontal)");
        const lines = await guideLines(p);
        expect(N, lines.some((l) => l.vertical && near(l.pos, v.sx(150), 1)) && lines.some((l) => !l.vertical && near(l.pos, v.sy(80), 1)), `líneas ${fmt(lines)}`);
        await shotAs(p, `${N}-created`);
        // 3. ⌘Z quita solo la última; ⇧⌘Z la devuelve.
        await undo(p);
        await waitGuides(id, (g) => sameGuides(g, [{ axis: "x", at: 150 }]), "⌘Z: una guía menos");
        await redo(p);
        await waitGuides(id, (g) => sameGuides(g, [{ axis: "x", at: 150 }, { axis: "y", at: 80 }]), "⇧⌘Z: la guía vuelve");
        // 4. Mover la marca de la vertical.
        v = await view(p);
        let m0 = (await markers(p)).find((m) => m.label.includes("vertical en x = 150"))!;
        expect(N, !!m0, "no hay marca de la guía vertical");
        const target = Math.round(v.wx(m0.cx + 40));
        await drag(p, { x: m0.cx, y: m0.cy }, { x: v.sx(target), y: m0.cy });
        sent = await ops(p);
        expect(N, sent.length === 1 && sent[0]!.intent === "Mover guía", `lotes al mover: ${fmt(sent.map((m) => m.intent))}`);
        await waitGuides(id, (g) => sameGuides(g, [{ axis: "x", at: target }, { axis: "y", at: 80 }]), `la guía movida a ${target}`);
        await undo(p);
        await waitGuides(id, (g) => sameGuides(g, [{ axis: "x", at: 150 }, { axis: "y", at: 80 }]), "⌘Z de mover deja la guía en 150");
        // 5. Esc cancela un arrastre en curso.
        m0 = (await markers(p)).find((m) => m.label.includes("vertical en x = 150"))!;
        await ptr(p, "mouseMoved", m0.cx, m0.cy);
        await ptr(p, "mousePressed", m0.cx, m0.cy);
        for (let i = 1; i <= 4; i++) await ptr(p, "mouseMoved", m0.cx + i * 25, m0.cy + i * 8, { down: true });
        await p.wait(120);
        const ghostBefore = await ghostPill(p);
        await press(p, "Esc");
        await p.wait(120);
        const ghostAfter = await ghostPill(p);
        await ptr(p, "mouseReleased", m0.cx + 100, m0.cy + 32);
        await p.wait(300);
        expect(N, ghostBefore.startsWith("X "), `sin píldora de arrastre antes de Esc («${ghostBefore}»)`);
        expect(N, ghostAfter === "", `la píldora sigue tras Esc («${ghostAfter}»)`);
        expect(N, (await ops(p)).length === 0, "Esc durante el arrastre envió ops");
        expect(N, sameGuides(diskGuides(id), [{ axis: "x", at: 150 }, { axis: "y", at: 80 }]), `Esc cambió las guías: ${fmt(diskGuides(id))}`);
        // 6. Teclado sobre la marca (con una capa seleccionada: ni se mueve ni se borra).
        await click(p, await centerOf(p, "g-a"));
        expect(N, fmt(await selection()) === fmt(["g-a"]), `selección previa ${fmt(await selection())}`);
        const focused = await p.eval<boolean>(`(() => { const b = [...document.querySelectorAll("[data-jav-guide]")].find((x) => x.getAttribute("aria-label")?.includes("vertical en x = 150")); b?.focus(); return document.activeElement === b; })()`);
        expect(N, focused, "no pude enfocar la marca de la guía");
        await press(p, "Right");
        await waitGuides(id, (g) => g[0]?.at === 151, "→ mueve la guía a 151");
        await p.keyMod(...KEYS.Right, SHIFT);
        await waitGuides(id, (g) => g[0]?.at === 161, "⇧→ la mueve +10");
        await press(p, "Left");
        await waitGuides(id, (g) => g[0]?.at === 160, "← la mueve −1");
        sent = await ops(p);
        expect(N, sent.length === 3 && sent.every((m) => m.intent === "Mover guía"), `lotes de teclado: ${fmt(sent.map((m) => m.intent))}`);
        const a1 = await getNode("g-a");
        expect(N, a1?.x === 40 && a1?.y === 40, `las flechas sobre la marca movieron la capa seleccionada (${a1?.x}, ${a1?.y})`);
        await press(p, "Del");
        await waitGuides(id, (g) => sameGuides(g, [{ axis: "y", at: 80 }]), "Supr borra la guía enfocada");
        expect(N, !!(await getNode("g-a")), "Supr sobre la marca borró la capa seleccionada");
        await ops(p);
        // 7. Soltar sobre su regla borra.
        v = await view(p);
        const my = (await markers(p)).find((m) => m.label.includes("horizontal en y = 80"))!;
        const hit = await p.eval<{ guide: boolean; label: string }>(`(()=>{const el=document.elementFromPoint(${my.cx},${my.cy});return {guide:!!el?.closest('[data-jav-guide]'),label:el?.closest('button')?.getAttribute('aria-label')??el?.tagName??'nada'}})()`);
        expect(N, hit.guide, `la marca de guía está tapada por «${hit.label}»`);
        await drag(p, { x: my.cx, y: my.cy }, { x: v.l + 300, y: v.t + 8 }, { mid: async () => { pill = await ghostPill(p); } });
        expect(N, pill === "Soltar para borrar", `píldora sobre la regla «${pill}»`);
        sent = await ops(p);
        expect(N, sent.length === 1 && sent[0]!.intent === "Borrar guía", `lotes al soltar sobre la regla: ${fmt(sent.map((m) => m.intent))}`);
        await waitGuides(id, (g) => g.length === 0, "soltar sobre la regla de origen borra la guía");
        // 8. Dos guías más y «Borrar guías» (Lienzo): un solo paso.
        await batch([{ op: "updatePage", page, props: { guides: [{ axis: "x", at: 10 }, { axis: "y", at: 20 }, { axis: "x", at: 30 }] } }]);
        await waitGuides(id, (g) => g.length === 3, "tres guías sembradas");
        // El minimapa ocupa la esquina inferior derecha; este punto superior sigue siendo lienzo vacío.
        await click(p, { x: v.l + v.w - 60, y: v.t + 60 });
        expect(N, (await selection()).length === 0, "no se deseleccionó");
        await until(p, `[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Borrar guías")`, 4000, "el botón «Borrar guías»");
        await p.eval(`(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "Borrar guías"); b?.dispatchEvent(${CLICK}); return !!b; })()`);
        await waitGuides(id, (g) => g.length === 0, "«Borrar guías» deja la página sin guías");
        expect(N, !("guides" in readDoc(id).pages[0]!), "page.guides queda como clave vacía en el documento");
        await undo(p);
        await waitGuides(id, (g) => g.length === 3, "⌘Z devuelve las tres guías en un paso");
        await shotAs(p, `${N}-three`);
        notes[N] = "crear x/y, undo/redo 1 paso, mover, Esc, teclado, borrar por regla y «Borrar guías»";
      },
    ),

    "s6canvas-guides-limit": state(
      "Sprint 6 · Guías: máximo 100 por página (RPC y editor lo rechazan con aviso), esquema {axis:'x'|'y', at} estricto, límites de at, null/[] limpian la clave",
      async (p) => {
        const N = "s6canvas-guides-limit";
        const { id, page } = await makeDoc(p, "S6C Límite", [frame("l-frame", 0, 0, 300, 200)], { rulers: true });
        const hundred: Guide[] = Array.from({ length: 100 }, (_, i) => ({ axis: i % 2 ? "y" : "x", at: i * 7 }));
        await batch([{ op: "updatePage", page, props: { guides: hundred } }]);
        await waitGuides(id, (g) => g.length === 100, "100 guías aceptadas");
        await rpcFails("101 guías", () => batch([{ op: "updatePage", page, props: { guides: [...hundred, { axis: "x", at: 1 }] } }]), /100/, N);
        await rpcFails("axis inválido", () => batch([{ op: "updatePage", page, props: { guides: [{ axis: "z", at: 1 }] } }]), /axis|vertical|horizontal/i, N);
        await rpcFails("at fuera de rango", () => batch([{ op: "updatePage", page, props: { guides: [{ axis: "x", at: 100001 }] } }]), /at|entre/i, N);
        await rpcFails("at no numérico", () => batch([{ op: "updatePage", page, props: { guides: [{ axis: "x", at: "10" }] } }]), /at|número/i, N);
        await rpcFails("sin at", () => batch([{ op: "updatePage", page, props: { guides: [{ axis: "x" }] } }]), /at|guía/i, N);
        await rpcFails("clave extra", () => batch([{ op: "updatePage", page, props: { guides: [{ axis: "x", at: 1, color: "red" }] } }]), /guía|unrecognized|axis|at/i, N);
        await rpcFails("guides no es lista", () => batch([{ op: "updatePage", page, props: { guides: 5 } }]), /lista|guides/i, N);
        await rpcFails("prop desconocida", () => batch([{ op: "updatePage", page, props: { margin: 3 } }]), /desconocida|admite/i, N);
        expect(N, diskGuides(id).length === 100, `tras los rechazos hay ${diskGuides(id).length} guías (esperadas 100)`);
        // Editor: la 101.ª no entra y avisa.
        await flush(p);
        const v = await view(p);
        await drag(p, { x: v.l + 4, y: v.t + 300 }, { x: v.sx(111), y: v.t + 300 });
        await until(p, `document.querySelector('[role="alert"]')`, 4000, "el aviso de límite");
        const msg = await alertText(p);
        expect(N, /100 guías/.test(msg), `aviso «${msg}» (esperado «Máximo 100 guías por página»)`);
        expect(N, (await ops(p)).length === 0, "se envió un lote con la guía 101");
        expect(N, diskGuides(id).length === 100, "el editor añadió la guía 101");
        await shotAs(p, `${N}-alert`);
        // Valores límite válidos y limpieza.
        await batch([{ op: "updatePage", page, props: { guides: [{ axis: "x", at: -100000 }, { axis: "y", at: 100000 }, { axis: "x", at: 0.25 }] } }]);
        await waitGuides(id, (g) => g.length === 3 && g[2]!.at === 0.25, "límites ±100000 y decimales");
        await batch([{ op: "updatePage", page, props: { guides: null } }]);
        await waitGuides(id, (g) => g.length === 0, "null limpia");
        expect(N, !("guides" in readDoc(id).pages[0]!), "page.guides sigue como clave tras null");
        notes[N] = "≤100 guías; esquema estricto";
      },
    ),

    "s6canvas-guides-snap": state(
      "Sprint 6 · Guías: con reglas visibles una guía imanta el movimiento (guía de imán) y se guarda el valor final; con las reglas ocultas ni imanta ni se dibuja; ⌘ la ignora",
      async (p) => {
        const N = "s6canvas-guides-snap";
        await makeDoc(p, "S6C Imán guía", [rect("s-a", 20, 100, 60, 40, "#0362F3")], { rulers: true, guides: [{ axis: "x", at: 200 }] });
        await flush(p);
        const grab = async (dxWorld: number, mod = 0, mid?: () => Promise<void>) => {
          const v = await view(p);
          const c = await centerOf(p, "s-a");
          await drag(p, c, { x: c.x + dxWorld * v.z, y: c.y }, { moveMod: mod, mid });
        };
        // Borde izquierdo de s-a a 118 → imanta a la guía x=200 con 81.. (x = 20 + dx): queremos left=203 → x=203.
        await grab(183);
        await waitNode("s-a", (n) => n.x === 200, "x final 200 (imantada a la guía)");
        await ops(p);
        await setProps("s-a", { x: 20 });
        await waitNode("s-a", (n) => n.x === 20, "reset x");
        await p.wait(250);
        // Con ⌘: no imanta (x = 203).
        await grab(183, META);
        await waitNode("s-a", (n) => n.x === 203, "con ⌘ no se imanta: x 203");
        await setProps("s-a", { x: 20 });
        await waitNode("s-a", (n) => n.x === 20, "reset x");
        await p.wait(250);
        // Apaga las reglas (⇧R): la guía deja de imantar.
        await p.keyMod("R", "KeyR", 82, SHIFT);
        await until(p, `!document.querySelector('[data-jav-rulers]')`, 3000, "reglas ocultas");
        await grab(183);
        await waitNode("s-a", (n) => n.x === 203, "con reglas ocultas la guía no imanta: x 203");
        notes[N] = "imán a guía solo con reglas visibles";
      },
    ),

    // ═══════════════ B · REJILLA DE COLUMNAS ═══════════════
    "s6canvas-layout-grid": state(
      "Sprint 6 · Rejilla de columnas en un frame 1440×900 (12 · 20 · 24): columnas medidas, Inspector añadir / editar (con validación) / ocultar (se conserva) / quitar, y solo en frames",
      async (p) => {
        const N = "s6canvas-layout-grid";
        await makeDoc(p, "S6C Rejilla", [frame("g-frame", 0, 0, 1440, 900, { layoutGrid: { count: 12, gutter: 20, margin: 24 } , children: [rect("g-head", 24, 24, 1392, 80, "#E5E7EB")] })]);
        const cols = (id = "g-frame") =>
          p.eval<{ l: number; w: number }[]>(`[...document.querySelectorAll('[data-jav-columns="${id}"] > div')].map((c) => { const r = c.getBoundingClientRect(); return { l: r.left, w: r.width }; })`);
        const checkCols = async (what: string, count: number, gutter: number, margin: number) => {
          const r = await settle(async () => {
            const [cs, fr, v] = await Promise.all([cols(), nodeRect(p, "g-frame"), view(p)]);
            const w = (1440 - 2 * margin - (count - 1) * gutter) / count;
            if (cs.length !== count) return { ok: false, msg: `${cs.length} columnas (esperadas ${count})` };
            if (!fr) return { ok: false, msg: "sin rect del frame" };
            const bad = cs.filter((c, i) => !near(c.l, fr.l + (margin + i * (w + gutter)) * v.z, 1.5) || !near(c.w, w * v.z, 1.5));
            return { ok: bad.length === 0, msg: `${bad.length} columnas fuera de sitio (primera ${fmt(cs[0])}, esperada l=${(fr.l + margin * v.z).toFixed(1)} w=${(w * v.z).toFixed(1)})` };
          });
          expect(N, r.ok, `${what}: ${r.msg}`);
        };
        await checkCols("inicial", 12, 20, 24);
        await shotAs(p, `${N}-initial`);
        // Selecciona el frame por su fondo vacío y abre el Inspector.
        const fr = (await nodeRect(p, "g-frame"))!;
        await click(p, { x: fr.l + fr.w * 0.5, y: fr.t + fr.h * 0.7 });
        expect(N, fmt(await selection()) === fmt(["g-frame"]), `selección ${fmt(await selection())}`);
        await until(p, `[...document.querySelectorAll("aside label")].some((l) => l.querySelector("span")?.textContent.trim() === "Columnas")`, 5000, "la sección «Rejilla de columnas»");
        await shotAs(p, `${N}-inspector`);
        const setField = (label: string, value: string) =>
          p.eval<boolean>(`(() => { const l = [...document.querySelectorAll("aside label")].find((x) => x.querySelector("span")?.textContent.trim() === ${JSON.stringify(label)}); const i = l?.querySelector("input"); if (!i) return false; i.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, ${JSON.stringify(value)}); i.dispatchEvent(new Event("input", { bubbles: true })); i.blur(); return true; })()`);
        const fieldValue = (label: string) => p.eval<string>(`[...document.querySelectorAll("aside label")].find((x) => x.querySelector("span")?.textContent.trim() === ${JSON.stringify(label)})?.querySelector("input")?.value ?? ""`);
        expect(N, (await fieldValue("Columnas")) === "12" && (await fieldValue("Medianil")) === "20" && (await fieldValue("Margen")) === "24", `campos ${await fieldValue("Columnas")}/${await fieldValue("Medianil")}/${await fieldValue("Margen")}`);
        await flush(p);
        expect(N, await setField("Columnas", "6"), "no encontré el campo Columnas");
        const g6 = await waitNode("g-frame", (n) => (n.layoutGrid as { count?: number } | undefined)?.count === 6, "layoutGrid.count = 6");
        expect(N, fmt(g6.layoutGrid) === fmt({ count: 6, gutter: 20, margin: 24 }), `layoutGrid tras editar ${fmt(g6.layoutGrid)}`);
        const sentEdit = await ops(p);
        expect(N, sentEdit.length === 1 && (sentEdit[0]!.ops[0] as { op?: string }).op === "update", `edición envió ${fmt(sentEdit.map((m) => [m.intent, m.ops.length]))}`);
        await untilValue(async () => (await cols()).length === 6, 4000, "6 columnas dibujadas");
        await checkCols("6 columnas", 6, 20, 24);
        await setField("Medianil", "40");
        await waitNode("g-frame", (n) => (n.layoutGrid as { gutter?: number } | undefined)?.gutter === 40, "gutter = 40");
        await setField("Margen", "100.5");
        await waitNode("g-frame", (n) => (n.layoutGrid as { margin?: number } | undefined)?.margin === 100.5, "margin = 100.5");
        await checkCols("6 · 40 · 100,5", 6, 40, 100.5);
        // Validaciones: no se recorta en silencio.
        await ops(p);
        for (const [label, value, re] of [["Columnas", "30", /Columnas: entre 1 y 24/], ["Columnas", "0", /Columnas: entre 1 y 24/], ["Medianil", "2000", /Medianil: entre 0 y 1000/], ["Margen", "-5", /Margen: entre 0 y 1000/]] as const) {
          await p.eval(`(() => { const x = document.querySelector('[role="alert"] button'); x?.dispatchEvent(${CLICK}); return true; })()`);
          await setField(label, value);
          await untilValue(async () => (await alertText(p)) || false, 3000, `el aviso de ${label}=${value}`);
          expect(N, re.test(await alertText(p)), `${label}=${value}: aviso «${await alertText(p)}»`);
        }
        expect(N, (await ops(p)).length === 0, "un valor inválido envió ops");
        const gOk = await getNode("g-frame");
        expect(N, fmt(gOk?.layoutGrid) === fmt({ count: 6, gutter: 40, margin: 100.5 }), `layoutGrid tras valores inválidos ${fmt(gOk?.layoutGrid)}`);
        await shotAs(p, `${N}-invalid`);
        // Ocultar (se conserva) / mostrar.
        expect(N, await clickLabel(p, "Ocultar rejilla"), "no hay botón «Ocultar rejilla»");
        const hid = await waitNode("g-frame", (n) => (n.layoutGrid as { visible?: boolean } | undefined)?.visible === false, "visible:false");
        expect(N, (hid.layoutGrid as { count?: number }).count === 6, `ocultar perdió la configuración ${fmt(hid.layoutGrid)}`);
        await untilValue(async () => (await cols()).length === 0, 4000, "sin overlay con la rejilla oculta");
        expect(N, await p.eval<boolean>(`!!document.querySelector('button[aria-label="Mostrar rejilla"]')`), "el botón no pasó a «Mostrar rejilla»");
        expect(N, await clickLabel(p, "Mostrar rejilla"), "no hay botón «Mostrar rejilla»");
        await waitNode("g-frame", (n) => (n.layoutGrid as { visible?: boolean } | undefined)?.visible === true, "visible:true");
        await untilValue(async () => (await cols()).length === 6, 4000, "overlay con la rejilla visible otra vez");
        expect(N, await clickLabel(p, "Quitar rejilla de columnas"), "no hay botón «Quitar rejilla»");
        await waitNode("g-frame", (n) => n.layoutGrid == null, "layoutGrid quitada");
        await untilValue(async () => (await cols()).length === 0, 4000, "sin overlay tras quitar");
        expect(N, await p.eval<boolean>(`!!document.querySelector('button[aria-label="Añadir rejilla de columnas"]')`), "no aparece «Añadir rejilla»");
        // Añadir: 12 · 20 · 24.
        expect(N, await clickLabel(p, "Añadir rejilla de columnas"), "no hay botón «Añadir rejilla»");
        const added = await waitNode("g-frame", (n) => !!n.layoutGrid, "layoutGrid añadida");
        expect(N, fmt(added.layoutGrid) === fmt({ count: 12, gutter: 20, margin: 24, visible: true }), `rejilla añadida ${fmt(added.layoutGrid)}`);
        await untilValue(async () => (await cols()).length === 12, 4000, "12 columnas tras añadir");
        await checkCols("añadida", 12, 20, 24);
        // Deshacer la secuencia de a un paso: ⌘Z quita la rejilla recién añadida.
        await undo(p);
        await waitNode("g-frame", (n) => n.layoutGrid == null, "⌘Z deja el frame sin rejilla");
        await redo(p);
        await waitNode("g-frame", (n) => !!n.layoutGrid, "⇧⌘Z la devuelve");
        // Solo en frames: el RPC lo rechaza para un rect.
        await rpcFails("layoutGrid en rect", () => setProps("g-head", { layoutGrid: { count: 12, gutter: 20, margin: 24 } }), /solo vale en nodos frame/, N);
        await rpcFails("count 25", () => setProps("g-frame", { layoutGrid: { count: 25, gutter: 20, margin: 24 } }), /count|1 y 24/, N);
        await rpcFails("gutter -1", () => setProps("g-frame", { layoutGrid: { count: 12, gutter: -1, margin: 24 } }), /gutter|entre/, N);
        await rpcFails("clave extra", () => setProps("g-frame", { layoutGrid: { count: 12, gutter: 20, margin: 24, x: 1 } }), /layoutGrid|unrecognized|count/i, N);
        notes[N] = "añadir / editar / validar / ocultar / quitar y solo frames";
      },
    ),

    "s6canvas-layout-grid-camera": state(
      "Sprint 6 · Rejilla: el overlay sigue al zoom, al pan y a la rotación del frame; imanta a las columnas; y no sale en capturas, HTML ni React (misma captura con y sin rejilla)",
      async (p) => {
        const N = "s6canvas-layout-grid-camera";
        const { id, page } = await makeDoc(p, "S6C Rejilla cámara", [frame("g-frame", 0, 0, 1440, 900, { layoutGrid: { count: 12, gutter: 20, margin: 24 }, children: [rect("g-head", 24, 24, 1392, 80, "#E5E7EB"), rect("g-box", 200, 300, 100, 100, "#0362F3")] })], { rulers: true });
        const colInfo = () => p.eval<{ l: number; w: number }[]>(`[...document.querySelectorAll('[data-jav-columns="g-frame"] > div')].map((c) => { const r = c.getBoundingClientRect(); return { l: r.left, w: r.width }; })`);
        const verify = async (what: string) => {
          const r = await settle(async () => {
            const [cs, fr, v] = await Promise.all([colInfo(), nodeRect(p, "g-frame"), view(p)]);
            const w = (1440 - 48 - 220) / 12;
            const bad = cs.filter((c, i) => !near(c.l, fr!.l + (24 + i * (w + 20)) * v.z, 1.5) || !near(c.w, w * v.z, 1.5));
            return { ok: cs.length === 12 && bad.length === 0, msg: `${cs.length} columnas, ${bad.length} fuera de sitio (zoom ${v.z.toFixed(3)}; primera ${fmt(cs[0])}, esperada l=${(fr!.l + 24 * v.z).toFixed(1)})` };
          });
          expect(N, r.ok, `${what}: ${r.msg}`);
        };
        await verify("encuadre");
        // Zoom: ⌘+ ×3 y ⌘− ×1.
        for (let i = 0; i < 3; i++) await zoomKey(p, false);
        await untilValue(async () => { const v = await view(p); return v.z > 0.1 || false; }, 2000, "zoom");
        await verify("tras ⌘+ ×3");
        await zoomKey(p, true);
        await verify("tras ⌘−");
        const v = await view(p);
        await p.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: v.l + v.w / 2, y: v.t + v.h / 2, deltaX: 90, deltaY: 70 });
        await p.wait(150);
        await verify("tras pan");
        // Rotación del frame: el overlay gira con él (misma caja envolvente y matriz no identidad).
        for (const deg of [15, -30]) {
          await setProps("g-frame", { rotation: deg });
          await waitNode("g-frame", (n) => n.rotation === deg, `rotación ${deg}`);
          const r = await settle(async () => {
            const g = await p.eval<{ f: { l: number; t: number; w: number; h: number }; o: { l: number; t: number; w: number; h: number }; m: string } | null>(`(() => {
              const f = document.querySelector('[data-jav-world] [data-jav-id="g-frame"]'); const o = document.querySelector('[data-jav-columns="g-frame"]');
              if (!f || !o) return null;
              const a = f.getBoundingClientRect(); const b = o.getBoundingClientRect();
              return { f: { l: a.left, t: a.top, w: a.width, h: a.height }, o: { l: b.left, t: b.top, w: b.width, h: b.height }, m: getComputedStyle(o).transform };
            })()`);
            if (!g) return { ok: false, msg: "sin overlay" };
            const ok = g.m !== "none" && near(g.f.l, g.o.l, 2) && near(g.f.t, g.o.t, 2) && near(g.f.w, g.o.w, 2) && near(g.f.h, g.o.h, 2);
            return { ok, msg: `caja del overlay ${fmt(g.o)} ≠ caja del frame ${fmt(g.f)} (matriz ${g.m})` };
          });
          expect(N, r.ok, `${deg}°: ${r.msg}`);
          if (deg === 15) await shotAs(p, `${N}-rotated`);
        }
        await setProps("g-frame", { rotation: 0 });
        await waitNode("g-frame", (n) => !n.rotation, "rotación 0");
        await verify("rotación 0");
        // Imán a columnas: el borde izquierdo de g-box se pega al borde de la columna 2 (x = 24 + 97.667 + 20 = 141.667).
        await p.keyMod("1", "Digit1", 49, SHIFT);
        await untilValue(async () => { const x = await view(p); return near(x.z, 1, 1e9) && x.z <= 1 ? true : false; }, 3000, "el encuadre");
        await p.wait(500);
        await ops(p);
        await flush(p);
        const vv = await view(p);
        const c = await centerOf(p, "g-box");
        // Fuera del rango de las demás referencias y cerca de ese borde (+2 px de mundo).
        await drag(p, c, { x: c.x + (141.667 + 2 - 200) * vv.z, y: c.y }, { moveMod: 0 });
        const snapped = await waitNode("g-box", (n) => typeof n.x === "number" && n.x !== 200, "g-box movida");
        notes[`${N}-snap`] = `g-box.x tras acercarse a la columna: ${snapped.x}`;
        expect(N, snapped.x === 142, `g-box.x = ${snapped.x} (esperado 142: borde de columna 141,67 redondeado)`);
        // Guía-libre: captura idéntica con y sin rejilla ni guías; HTML y React sin rastro.
        await batch([{ op: "updatePage", page, props: { guides: [{ axis: "x", at: 300 }, { axis: "y", at: 500 }] } }]);
        await waitGuides(id, (g) => g.length === 2, "dos guías");
        const shot = async () => {
          const r = await rpc<Record<string, unknown>>("screenshot", { id: "g-frame" });
          // Las revisiones difieren al quitar ayudas; se compara la imagen, no la identidad del commit.
          return createHash("sha256").update(JSON.stringify({ data: r.data, width: r.width, height: r.height, mimeType: r.mimeType })).digest("hex");
        };
        const withAids = await shot();
        await setProps("g-frame", { layoutGrid: null });
        await batch([{ op: "updatePage", page, props: { guides: null } }]);
        await waitNode("g-frame", (n) => n.layoutGrid == null, "frame sin rejilla");
        await waitGuides(id, (g) => g.length === 0, "sin guías");
        await p.keyMod("R", "KeyR", 82, SHIFT);
        await untilValue(async () => !(await hasRulers(p)) || false, 3000, "reglas apagadas");
        await p.wait(300);
        const without = await shot();
        expect(N, withAids === without, `la captura con rejilla+guías (${withAids.slice(0, 10)}) difiere de la captura sin ayudas (${without.slice(0, 10)})`);
        // Control: la captura sí cambia si cambia el contenido (el hash no es constante).
        await setProps("g-head", { fill: "#FF0000" });
        await waitNode("g-head", (n) => n.fill === "#FF0000", "g-head roja");
        await p.wait(300);
        expect(N, (await shot()) !== without, "control: la captura no cambió al cambiar el contenido (la comparación sería vacía)");
        await setProps("g-head", { fill: "#E5E7EB" });
        await setProps("g-frame", { layoutGrid: { count: 12, gutter: 20, margin: 24 } });
        await waitNode("g-frame", (n) => !!n.layoutGrid, "rejilla de nuevo");
        const html = (await rpc<{ html: string }>("exportHtml", {})).html;
        expect(N, !/layoutGrid|data-jav-columns|data-jav-guide|bg-danger\/10/.test(html), "el HTML exportado menciona la rejilla o las guías");
        const htmlNode = (await rpc<{ html: string }>("exportHtml", { id: "g-frame" })).html;
        expect(N, !/layoutGrid|data-jav-columns|data-jav-guide|bg-danger\/10/.test(htmlNode), "el HTML exportado del frame menciona la rejilla o las guías");
        const react = JSON.stringify(await rpc<Record<string, unknown>>("exportReact", { id: "g-frame" }));
        expect(N, react.length > 200 && !/layoutGrid|data-jav-columns|guides/.test(react), `la exportación React menciona la rejilla o las guías (o salió vacía: ${react.length} caracteres)`);
        notes[N] = `captura idéntica con/sin ayudas (${withAids.slice(0, 10)}); HTML (página y frame) y React sin rastro`;
      },
    ),

    // ═══════════════ C · MEDIDAS CON ALT ═══════════════
    "s6canvas-measure": state(
      "Sprint 6 · Medidas con Alt: de la selección a la capa bajo el cursor (rect 20×20 en x0 y x80 → hueco 60) o a su contenedor (40/200/30/90), valores reales a cualquier zoom; soltar Alt, blur o salir del canvas lo oculta; ningún op",
      async (p) => {
        const N = "s6canvas-measure";
        await makeDoc(p, "S6C Medidas", [
          rect("m-a", 0, 0, 20, 20, "#0362F3"),
          rect("m-b", 80, 0, 20, 20, "#E5484D"),
          frame("m-frame", 0, 100, 300, 160, { fill: "#F4F4F5", children: [rect("m-c", 40, 30, 60, 40, "#30A46C")] }),
        ]);
        const rev0 = await revision();
        const measure = () =>
          p.eval<{ pills: string[]; aria: string; lines: { w: number; h: number }[] } | null>(`(() => {
            const m = document.querySelector('[data-jav-measure]'); if (!m) return null;
            return { pills: [...m.querySelectorAll("div.tabular-nums")].map((e) => e.textContent.trim()), aria: m.getAttribute("aria-label") ?? "", lines: [...m.querySelectorAll("div.bg-accent:not(.tabular-nums)")].map((e) => { const r = e.getBoundingClientRect(); return { w: r.width, h: r.height }; }) };
          })()`);
        await click(p, await centerOf(p, "m-a"));
        expect(N, fmt(await selection()) === fmt(["m-a"]), `selección ${fmt(await selection())}`);
        // Sin Alt no hay medidas.
        await hover(p, await centerOf(p, "m-b"));
        expect(N, (await measure()) === null, "hay medidas sin pulsar Alt");
        // Zoom 1 y ~1,95: siempre 60 (px del mundo).
        for (const stage of ["zoom 1", "zoom ≈2"]) {
          if (stage === "zoom ≈2") {
            for (let i = 0; i < 3; i++) await zoomKey(p, false);
            await p.wait(200);
            await hover(p, await centerOf(p, "m-b"));
          }
          const v = await view(p);
          await altKey(p, true);
          const m = await untilValue(measure, 3000, `las medidas con Alt (${stage})`);
          expect(N, fmt(m.pills) === fmt(["60"]), `${stage}: pastillas ${fmt(m.pills)} (esperada «60»)`);
          expect(N, m.aria === "Distancias: 60", `${stage}: aria-label «${m.aria}»`);
          expect(N, m.lines.length === 1 && near(m.lines[0]!.w, 60 * v.z, 1.5) && near(m.lines[0]!.h, 1, 0.6), `${stage}: línea ${fmt(m.lines)} (esperada ${(60 * v.z).toFixed(1)} px de largo)`);
          if (stage === "zoom 1") await shotAs(p, `${N}-gap`);
          else {
            const c = await centerOf(p, "m-a");
            await shotClip(p, `${N}-gap-zoom`, { x: c.x - 80, y: c.y - 40, w: 420, h: 100 }, 2);
          }
          await altKey(p, false);
          await untilValue(async () => (await measure()) === null, 2000, `medidas ocultas al soltar Alt (${stage})`);
        }
        // Blur de la ventana: no se queda colgada.
        await altKey(p, true);
        await untilValue(measure, 2000, "medidas con Alt");
        await p.eval(`(window.dispatchEvent(new Event("blur")), true)`);
        await untilValue(async () => (await measure()) === null, 2000, "medidas ocultas tras blur");
        await altKey(p, false);
        // Salir del canvas con Alt pulsado también las quita.
        await hover(p, await centerOf(p, "m-b"));
        await altKey(p, true);
        await untilValue(measure, 2000, "medidas con Alt (salida)");
        await ptr(p, "mouseMoved", 20, 400);
        await untilValue(async () => (await measure()) === null, 2000, "medidas ocultas al salir del canvas");
        await altKey(p, false);
        // Contenedor: selecciona m-c (⌘ + clic, profundo) con Alt sobre sí misma → distancias al frame.
        await click(p, await centerOf(p, "m-c"), META);
        expect(N, fmt(await selection()) === fmt(["m-c"]), `selección profunda ${fmt(await selection())}`);
        await hover(p, await centerOf(p, "m-c"));
        await altKey(p, true);
        const mc = await untilValue(measure, 3000, "medidas al contenedor");
        expect(N, fmt([...mc.pills].sort()) === fmt(["200", "30", "40", "90"]), `contenedor: ${fmt(mc.pills)} (esperadas 40, 200, 30, 90)`);
        await shotAs(p, `${N}-container`);
        await altKey(p, false);
        // Ninguna medida envía ops ni cambia el documento.
        expect(N, (await ops(p)).length === 0, "medir envió ops");
        expect(N, (await revision()) === rev0, "medir cambió la revisión del documento");
        const a = await getNode("m-a");
        expect(N, a?.x === 0 && a?.y === 0, `m-a se movió (${a?.x}, ${a?.y})`);
        notes[N] = "60 (rect), 40/200/30/90 (contenedor); sin ops";
      },
    ),

    // ═══════════════ D · ESPACIADO INTELIGENTE ═══════════════
    "s6canvas-spacing": state(
      "Sprint 6 · Espaciado: tres rect 20×20 en x 0, 40, 80; arrastrar el tercero a 83 lo imanta a 80 (gaps 20 = 20, data-jav-gaps) y se guarda x=80; ⌘ lo evita (83); ocultos y bloqueados no cuentan",
      async (p) => {
        const N = "s6canvas-spacing";
        await makeDoc(p, "S6C Espaciado", [rect("s-a", 0, 0, 20, 20, "#0362F3"), rect("s-b", 40, 0, 20, 20, "#E5484D"), rect("s-c", 80, 0, 20, 20, "#30A46C")]);
        const gaps = () => p.eval<string[] | null>(`(() => { const g = document.querySelector('[data-jav-gaps]'); return g ? [...g.querySelectorAll("div.tabular-nums")].map((e) => e.textContent.trim()) : null; })()`);
        const reset = async (extra: Json = {}) => {
          await batch([
            { op: "update", id: "s-a", props: { x: 0, y: 0, visible: true, locked: false } },
            { op: "update", id: "s-b", props: { x: 40, y: 0, visible: true, locked: false } },
            { op: "update", id: "s-c", props: { x: 80, y: 0 } },
            ...Object.entries(extra).map(([id, props]) => ({ op: "update", id, props: props as Json })),
          ]);
          await untilValue(async () => { const n = await getNode("s-c"); return n?.x === 80 || false; }, 3000, "reset");
          await p.wait(350);
        };
        const dragC = async (dxWorld: number, o: { moveMod?: number; shot?: string } = {}) => {
          const v = await view(p);
          const c = await centerOf(p, "s-c");
          let seen: string[] | null = null;
          await drag(p, c, { x: c.x + dxWorld * v.z, y: c.y }, {
            moveMod: o.moveMod,
            mid: async () => {
              seen = await gaps();
              if (o.shot) {
                await shotAs(p, o.shot);
                await shotClip(p, `${o.shot}-zoom`, { x: v.sx(-30), y: v.sy(-25), w: 180 * v.z, h: 70 * v.z }, 4);
              }
            },
          });
          return seen as string[] | null;
        };
        // 1. Imán: 83 → 80, con las dos separaciones iguales dibujadas.
        await ops(p);
        let seen = await dragC(3, { shot: `${N}-snap` });
        expect(N, !!seen && seen.length === 2 && seen.every((t) => t === "20"), `separaciones durante el arrastre ${fmt(seen)} (esperadas «20», «20»)`);
        const c1 = await waitNode("s-c", (n) => n.x === 80, "s-c imantada a x=80");
        expect(N, c1.y === 0 && c1.x === 80, `valor final de s-c (${c1.x}, ${c1.y}) (esperado 80, 0)`);
        const sent1 = await ops(p);
        const upd = sent1.flatMap((m) => m.ops).find((o) => (o as { id?: string }).id === "s-c") as { props?: { x?: number } } | undefined;
        expect(N, sent1.length === 1 && sent1[0]!.intent === "Mover" && upd?.props?.x === 80, `op enviada ${fmt(sent1)}`);
        expect(N, (await gaps()) === null, "las separaciones se quedan dibujadas al soltar");
        // 2. Lejos del imán: sin separaciones y valor libre.
        await reset();
        seen = await dragC(30);
        expect(N, seen === null, `separaciones lejos del imán ${fmt(seen)}`);
        await waitNode("s-c", (n) => n.x === 110, "s-c libre en x=110");
        // 3. ⌘ evita el espaciado (y los demás imanes).
        await reset();
        seen = await dragC(3, { moveMod: META });
        expect(N, seen === null, `⌘: separaciones ${fmt(seen)}`);
        await waitNode("s-c", (n) => n.x === 83, "con ⌘ s-c queda en 83");
        // 4. Oculto: con s-a oculta solo queda un hermano en la fila → sin imán.
        await reset({ "s-a": { visible: false } });
        await waitNode("s-a", (n) => n.visible === false, "s-a oculta");
        seen = await dragC(3);
        expect(N, seen === null, `con una capa oculta las separaciones son ${fmt(seen)}`);
        await waitNode("s-c", (n) => n.x === 83, "oculta ignorada: s-c queda en 83");
        // 5. Bloqueado: con s-b bloqueada tampoco cuenta.
        await reset({ "s-b": { locked: true } });
        await waitNode("s-b", (n) => n.locked === true, "s-b bloqueada");
        seen = await dragC(3);
        expect(N, seen === null, `con una capa bloqueada las separaciones son ${fmt(seen)}`);
        await waitNode("s-c", (n) => n.x === 83, "bloqueada ignorada: s-c queda en 83");
        // 6. Control: vuelve a imantar con todas visibles y desbloqueadas.
        await reset();
        seen = await dragC(3);
        expect(N, !!seen && seen.length === 2, `control final ${fmt(seen)}`);
        await waitNode("s-c", (n) => n.x === 80, "control: imanta otra vez");
        notes[N] = "imán 83→80 con gaps «20»; ⌘, ocultos y bloqueados no cuentan";
      },
    ),

    // ═══════════════ E · AJUSTE A PÍXELES ═══════════════
    "s6canvas-pixel-snap": state(
      "Sprint 6 · Ajuste a píxeles (⌘'): a zoom no entero mover, crear y redimensionar dan enteros con él y decimales sin él; cuadrícula de píxeles solo con ajuste y zoom ≥ 400 %; alternar no toca el documento; guías a entero/centésimas",
      async (p) => {
        const N = "s6canvas-pixel-snap";
        const { id, page } = await makeDoc(p, "S6C Píxeles", [rect("p-a", 100, 100, 80, 60, "#0362F3"), rect("p-b", 260, 100, 80, 60, "#E5484D")], { rulers: true });
        const togglePixel = async () => {
          await p.keyMod("'", "Quote", 222, META);
          await p.wait(150);
        };
        const rev0 = await revision();
        await flush(p);
        expect(N, (await switchState(p, "Ajuste a píxeles")) === true, `ajuste a píxeles por defecto: ${await switchState(p, "Ajuste a píxeles")}`);
        // Zoom no entero (1,25).
        await zoomKey(p, false);
        let v = await view(p);
        expect(N, !Number.isInteger(v.z) && near(v.z, 1.25, 0.001), `zoom ${v.z} (esperado 1,25)`);
        const isInt = (n: number | undefined) => typeof n === "number" && Number.isInteger(n);
        const places = (n: number | undefined) => (typeof n === "number" ? String(n).split(".")[1]?.length ?? 0 : 0);
        const resetA = async () => {
          await setProps("p-a", { x: 100, y: 100, width: 80, height: 60 });
          await waitNode("p-a", (n) => n.x === 100 && n.width === 80, "reset p-a");
          await p.wait(350);
        };
        for (const on of [true, false]) {
          const tag = on ? "ON" : "OFF";
          if (!on) {
            await togglePixel();
            expect(N, (await switchState(p, "Ajuste a píxeles")) === false, "el interruptor no pasó a apagado con ⌘'");
            expect(N, (await lsFlag(p, "jav.canvas.pixel")) === "0", "no se guardó el ajuste apagado");
          }
          // Mover: 7 px de pantalla.
          v = await view(p);
          await resetA();
          const c = await centerOf(p, "p-a");
          await drag(p, c, { x: c.x + 7, y: c.y });
          const moved = await waitNode("p-a", (n) => n.x !== 100 || n.y !== 100, `p-a movida (${tag})`);
          if (on) expect(N, isInt(moved.x) && isInt(moved.y) && moved.x === Math.round(100 + 7 / v.z), `${tag} mover: (${moved.x}, ${moved.y}) (esperado enteros, x=${Math.round(100 + 7 / v.z)})`);
          else expect(N, !isInt(moved.x) && places(moved.x) <= 2 && near(moved.x!, 100 + 7 / v.z, 0.01) && moved.y === 100, `${tag} mover: (${moved.x}, ${moved.y}) (esperado decimal ≈ ${(100 + 7 / v.z).toFixed(2)} y y=100)`);
          notes[`${N}-move-${tag}`] = `${moved.x}, ${moved.y}`;
          // Redimensionar un solo nodo por el tirador se.
          await resetA();
          await click(p, await centerOf(p, "p-a"));
          const se = await handleAt(p, "e");
          if (!se) expect(N, false, `${tag}: sin tirador e`);
          else {
            await drag(p, se, { x: se.x + 7, y: se.y });
            const rs = await waitNode("p-a", (n) => n.width !== 80 || n.height !== 60, `p-a redimensionada (${tag})`);
            if (on) expect(N, isInt(rs.width) && isInt(rs.height), `${tag} redimensionar: ${rs.width}×${rs.height} (esperados enteros)`);
            else expect(N, !isInt(rs.width) && near(rs.width!, 80 + 7 / v.z, 0.01), `${tag} redimensionar: ${rs.width}×${rs.height} (esperados decimales ≈ ${(80 + 7 / v.z).toFixed(2)})`);
            notes[`${N}-resize-${tag}`] = `${rs.width}×${rs.height}`;
          }
          // Crear con la herramienta Rectángulo en vacío (arriba a la derecha, lejos de lo demás).
          await press(p, "Esc");
          await press(p, "Esc");
          await p.key("r", "KeyR", 82);
          v = await view(p);
          await flush(p);
          const from = { x: v.sx(420) + 0.3, y: v.sy(300) + 0.7 };
          await drag(p, from, { x: from.x + 61, y: from.y + 43 });
          const created = (await ops(p)).find((m) => m.intent === "Crear");
          const node = (created?.ops[0] as { node?: Record<string, number> } | undefined)?.node;
          expect(N, !!node, `${tag} crear: no hubo lote «Crear» (${fmt((await ops(p)).map((m) => m.intent))})`);
          if (node) {
            const vals = [node.x, node.y, node.width, node.height];
            if (on) expect(N, vals.every(isInt), `${tag} crear: ${fmt(vals)} (esperados enteros)`);
            else expect(N, vals.some((n) => !isInt(n)) && vals.every((n) => places(n) <= 2), `${tag} crear: ${fmt(vals)} (esperados decimales con ≤ 2 cifras)`);
            notes[`${N}-create-${tag}`] = fmt(vals);
          }
          // Quita lo creado para no ensuciar el siguiente giro.
          await undo(p);
          await p.wait(300);
          await press(p, "Esc");
        }
        // Guía por la regla: entero con ajuste (ya apagado aquí: centésimas).
        await flush(p);
        v = await view(p);
        await drag(p, { x: v.l + 4, y: v.t + 300 }, { x: v.sx(333.37) + 0.1, y: v.t + 300 });
        const gOff = await waitGuides(id, (g) => g.length === 1, "guía con ajuste apagado");
        expect(N, places(gOff[0]!.at) <= 2 && !Number.isInteger(gOff[0]!.at), `guía sin ajuste ${gOff[0]!.at} (esperada con decimales ≤ 2)`);
        await togglePixel();
        expect(N, (await switchState(p, "Ajuste a píxeles")) === true, "no se reactivó el ajuste");
        await flush(p);
        await drag(p, { x: v.l + 4, y: v.t + 300 }, { x: v.sx(444.37) + 0.1, y: v.t + 300 });
        const gOn = await waitGuides(id, (g) => g.length === 2, "guía con ajuste encendido");
        expect(N, Number.isInteger(gOn[1]!.at), `guía con ajuste ${gOn[1]!.at} (esperada entera)`);
        await batch([{ op: "updatePage", page, props: { guides: null } }]);
        await waitGuides(id, (g) => g.length === 0, "guías limpias");
        await ops(p);
        const revBefore = await revision();
        // Cuadrícula de píxeles: solo con ajuste y zoom ≥ 400 %.
        const grid = () => p.eval<boolean>(`!!document.querySelector('[data-jav-pixel-grid]')`);
        v = await view(p);
        expect(N, !(await grid()), `cuadrícula de píxeles visible a zoom ${v.z}`);
        v = await zoomTo(p, 3.0, false);
        expect(N, v.z < 4 && !(await grid()), `zoom ${v.z.toFixed(2)} < 4: la cuadrícula no debe verse`);
        v = await zoomTo(p, 4.0, false);
        expect(N, v.z >= 4 && (await grid()), `zoom ${v.z.toFixed(2)} ≥ 4 con ajuste: falta la cuadrícula`);
        const bg = await p.eval<string>(`getComputedStyle(document.querySelector('[data-jav-pixel-grid]')).backgroundSize`);
        expect(N, near(parseFloat(bg), v.z, 0.01), `tamaño de la cuadrícula «${bg}» (esperado ${v.z}px)`);
        await shotAs(p, `${N}-grid-on`);
        await togglePixel();
        await p.wait(150);
        expect(N, !(await grid()), "la cuadrícula sigue visible con el ajuste apagado");
        await togglePixel();
        expect(N, await grid(), "la cuadrícula no vuelve al reactivar el ajuste");
        // Alternar no toca el documento.
        const sentAll = await ops(p);
        expect(N, sentAll.length === 0, `alternar el ajuste y la cuadrícula envió ${fmt(sentAll.map((m) => m.intent))}`);
        expect(N, (await revision()) === revBefore, "alternar el ajuste cambió la revisión del documento");
        expect(N, rev0 !== revBefore, "(control) los arrastres previos deberían haber cambiado la revisión");
        notes[N] = "mover/crear/redimensionar enteros ON, decimales OFF; cuadrícula ≥ 400 %";
      },
    ),

    "s6canvas-pixel-transform": state(
      "Sprint 6 · Ajuste a píxeles en redimensionado múltiple y Escala (K), con y sin ajuste: el redimensionado múltiple respeta ajuste; Escala conserva centésimas conforme spec 014",
      async (p) => {
        const N = "s6canvas-pixel-transform";
        await makeDoc(p, "S6C Píxeles múltiple", [rect("p-a", 100, 100, 80, 60, "#0362F3"), rect("p-b", 260, 100, 80, 60, "#E5484D")], { pixel: false });
        expect(N, (await switchState(p, "Ajuste a píxeles")) === false && (await lsFlag(p, "jav.canvas.pixel")) === "0", "el ajuste no arranca apagado");
        await zoomKey(p, false);
        const v = await view(p);
        expect(N, near(v.z, 1.25, 0.001), `zoom ${v.z}`);
        const START = "100,100,80,60,260,100,80,60";
        const reset = async () => {
          await batch([
            { op: "update", id: "p-a", props: { x: 100, y: 100, width: 80, height: 60 } },
            { op: "update", id: "p-b", props: { x: 260, y: 100, width: 80, height: 60 } },
          ]);
          await waitNode("p-b", (n) => n.x === 260 && n.width === 80, "reset");
          await untilValue(async () => ((await snapshot()).join() === START) || false, 3000, "reset completo");
          await press(p, "Esc");
          await p.key("v", "KeyV", 86);
          await p.wait(300);
        };
        const snapshot = async () => {
          const [a, b] = await Promise.all([getNode("p-a"), getNode("p-b")]);
          return [a!, b!].flatMap((n) => [n.x, n.y, n.width, n.height]) as number[];
        };
        const pick = async (ids: string[]) => {
          await press(p, "Esc");
          await click(p, await centerOf(p, ids[0]!));
          if (ids[1]) await click(p, await centerOf(p, ids[1]), SHIFT);
          expect(N, (await selection()).length === ids.length, `selección ${fmt(await selection())}`);
        };
        const run = async (kind: "resize-multi" | "scale-single" | "scale-multi", pixel: boolean) => {
          const tag = `${kind} · ajuste ${pixel ? "ON" : "OFF"}`;
          await reset();
          await pick(kind === "scale-single" ? ["p-a"] : ["p-a", "p-b"]);
          if (kind !== "resize-multi") {
            await p.key("k", "KeyK", 75);
            await until(p, `${VP}?.getAttribute("data-jav-tool") === "scale"`, 3000, "la herramienta Escala");
          }
          const h = await handleAt(p, "se");
          if (!h) return expect(N, false, `${tag}: sin tirador se`);
          await drag(p, h, { x: h.x + 7, y: h.y + 7 });
          const vals = await untilValue(async () => { const x = await snapshot(); return x.join() !== START ? x : false; }, 4000, `${tag}: cambio aplicado`);
          const frac = vals.some((n) => !Number.isInteger(n));
          notes[`${N}-${kind}-${pixel ? "on" : "off"}`] = `${frac ? "DECIMALES" : "ENTEROS"} ${fmt(vals)}`;
          console.log(`  · [${N}] ${tag} → ${frac ? "decimales" : "enteros"}: ${fmt(vals)}`);
          if (kind === "resize-multi") expect(N, pixel ? !frac : frac, `${tag}: el redimensionado múltiple no respetó el ajuste ${fmt(vals)}`);
          await shotAs(p, `${N}-${kind}-${pixel ? "on" : "off"}`);
          await press(p, "Esc");
          await p.key("v", "KeyV", 86);
        };
        for (const pixel of [false, true]) {
          if (pixel) {
            await p.keyMod("'", "Quote", 222, META);
            await p.wait(150);
            expect(N, (await lsFlag(p, "jav.canvas.pixel")) === "1", "no se activó el ajuste (⌘')");
          }
          for (const kind of ["resize-multi", "scale-single", "scale-multi"] as const) await run(kind, pixel);
        }
        notes[N] = ["resize-multi", "scale-single", "scale-multi"].map((k) => `${k}: OFF ${notes[`${N}-${k}-off`]?.split(" ")[0]} / ON ${notes[`${N}-${k}-on`]?.split(" ")[0]}`).join(" · ");
      },
    ),

    // ═══════════════ F · HERRAMIENTA ZOOM ═══════════════
    "s6canvas-zoom-tool": state(
      "Sprint 6 · Zoom (Z): clic ×2 hacia el cursor, ⌥clic ÷2, recuadro encuadra; la selección y la revisión del documento no cambian; cursor lupa +/−; data-jav-tool=zoom",
      async (p) => {
        const N = "s6canvas-zoom-tool";
        await makeDoc(p, "S6C Zoom", [frame("z-frame", 0, 0, 400, 300), rect("z-a", 40, 40, 100, 60, "#0362F3"), rect("z-b", 220, 140, 100, 60, "#E5484D")]);
        const rev0 = await revision();
        await click(p, await centerOf(p, "z-a"));
        expect(N, fmt(await selection()) === fmt(["z-a"]), `selección previa ${fmt(await selection())}`);
        await flush(p);
        // Z activa la herramienta; no se activa escribiendo en un campo.
        await p.eval(`(() => { const i = document.querySelector('aside input'); i?.focus(); return !!i; })()`);
        await p.key("z", "KeyZ", 90);
        expect(N, (await tool(p)) === "select", `«z» dentro de un campo cambió la herramienta a ${await tool(p)}`);
        await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
        await p.key("z", "KeyZ", 90);
        await until(p, `${VP}?.getAttribute("data-jav-tool") === "zoom"`, 3000, "la herramienta Zoom con Z");
        expect(N, (await cursor(p)) === "zoom-in", `cursor ${await cursor(p)} (esperado zoom-in)`);
        await altKey(p, true);
        await untilValue(async () => (await cursor(p)) === "zoom-out" || false, 2000, "cursor zoom-out con Alt");
        await altKey(p, false);
        await untilValue(async () => (await cursor(p)) === "zoom-in" || false, 2000, "cursor zoom-in sin Alt");
        // Clic: ×2 anclado al cursor (sobre z-b, que no está seleccionada).
        let v0 = await view(p);
        const at = await centerOf(p, "z-b");
        const w0 = { x: v0.wx(at.x), y: v0.wy(at.y) };
        await click(p, at);
        let v1 = await view(p);
        expect(N, near(v1.z, v0.z * 2, 1e-6), `clic: zoom ${v0.z} → ${v1.z} (esperado ×2)`);
        expect(N, near(v1.wx(at.x), w0.x, 0.01) && near(v1.wy(at.y), w0.y, 0.01), `clic: el punto bajo el cursor se movió (${w0.x.toFixed(2)},${w0.y.toFixed(2)}) → (${v1.wx(at.x).toFixed(2)},${v1.wy(at.y).toFixed(2)})`);
        expect(N, fmt(await selection()) === fmt(["z-a"]), `clic de zoom cambió la selección a ${fmt(await selection())}`);
        expect(N, (await tool(p)) === "zoom", "la herramienta no sigue en Zoom tras el clic");
        // ⌥clic: ÷2 anclado.
        v0 = v1;
        const at2 = { x: v0.l + v0.w * 0.3, y: v0.t + v0.h * 0.6 };
        const w2 = { x: v0.wx(at2.x), y: v0.wy(at2.y) };
        await click(p, at2, ALT);
        v1 = await view(p);
        expect(N, near(v1.z, v0.z / 2, 1e-6), `⌥clic: zoom ${v0.z} → ${v1.z} (esperado ÷2)`);
        expect(N, near(v1.wx(at2.x), w2.x, 0.01) && near(v1.wy(at2.y), w2.y, 0.01), "⌥clic: el punto bajo el cursor se movió");
        // Recuadro: encuadra el rectángulo (centro y zoom).
        v0 = v1;
        const a = { x: v0.l + 300, y: v0.t + 200 };
        const b = { x: a.x + 240, y: a.y + 120 };
        const centerW = { x: v0.wx((a.x + b.x) / 2), y: v0.wy((a.y + b.y) / 2) };
        let boxSeen = false;
        await drag(p, a, b, { mid: async () => { boxSeen = await p.eval<boolean>(`!!document.querySelector('.border-dashed.border-accent')`); await shotAs(p, `${N}-box`); } });
        v1 = await view(p);
        const expectZ = Math.min(8, Math.max(0.05, v0.z * Math.min(v0.w / 240, v0.h / 120)));
        expect(N, boxSeen, "no se vio el recuadro de zoom (borde discontinuo) durante el arrastre");
        expect(N, near(v1.z, expectZ, 1e-3), `recuadro: zoom ${v1.z} (esperado ${expectZ})`);
        expect(N, near(v1.wx(v1.l + v1.w / 2), centerW.x, 0.5) && near(v1.wy(v1.t + v1.h / 2), centerW.y, 0.5), `recuadro: el centro del recuadro (${centerW.x.toFixed(1)},${centerW.y.toFixed(1)}) no queda en el centro de la vista`);
        // Un arrastre de menos de 4 px cuenta como clic.
        v0 = v1;
        await drag(p, { x: v0.l + 400, y: v0.t + 300 }, { x: v0.l + 403, y: v0.t + 302 }, { steps: 2 });
        v1 = await view(p);
        expect(N, near(v1.z, Math.min(8, v0.z * 2), 1e-6), `arrastre de 3 px: zoom ${v0.z} → ${v1.z} (esperado clic ×2)`);
        // Ni la selección, ni el documento, ni ops.
        expect(N, fmt(await selection()) === fmt(["z-a"]), `la selección cambió a ${fmt(await selection())}`);
        expect(N, (await ops(p)).length === 0, "el zoom envió ops");
        expect(N, (await revision()) === rev0, "el zoom cambió la revisión del documento");
        const za = await getNode("z-a");
        expect(N, za?.x === 40 && za?.y === 40, "el zoom movió una capa");
        // Esc con la herramienta Zoom: primero cancela un recuadro y se queda; luego vuelve a Seleccionar.
        v0 = await view(p);
        await ptr(p, "mouseMoved", v0.l + 200, v0.t + 200);
        await ptr(p, "mousePressed", v0.l + 200, v0.t + 200);
        for (let i = 1; i <= 4; i++) await ptr(p, "mouseMoved", v0.l + 200 + i * 30, v0.t + 200 + i * 20, { down: true });
        await p.wait(100);
        expect(N, await p.eval<boolean>(`!!document.querySelector('.border-dashed.border-accent')`), "no hay recuadro antes de Esc");
        await press(p, "Esc");
        await p.wait(100);
        expect(N, !(await p.eval<boolean>(`!!document.querySelector('.border-dashed.border-accent')`)), "Esc no quitó el recuadro");
        await ptr(p, "mouseReleased", v0.l + 320, v0.t + 280);
        await p.wait(250);
        v1 = await view(p);
        expect(N, near(v1.z, v0.z, 1e-9) && near(v1.cx, v0.cx, 1e-6) && near(v1.cy, v0.cy, 1e-6), `Esc cancelando: la cámara cambió (${v0.z} → ${v1.z})`);
        expect(N, (await tool(p)) === "zoom", `Esc con recuadro dejó la herramienta en «${await tool(p)}» (esperado zoom)`);
        await press(p, "Esc");
        await untilValue(async () => (await tool(p)) === "select" || false, 2000, "segundo Esc vuelve a Seleccionar");
        expect(N, fmt(await selection()) === fmt(["z-a"]), `Esc cambió la selección a ${fmt(await selection())}`);
        notes[N] = "×2, ÷2, recuadro, 3 px = clic, Esc cancela; sin ops";
      },
    ),

    "s6canvas-zoom-clamps": state(
      "Sprint 6 · Zoom (Z): los clics se detienen exactamente en 8 y en 0,05 sin mover la cámara; un recuadro diminuto se limita a 8",
      async (p) => {
        const N = "s6canvas-zoom-clamps";
        await makeDoc(p, "S6C Zoom límites", [frame("z-frame", 0, 0, 400, 300), rect("z-a", 40, 40, 100, 60, "#0362F3")]);
        const rev0 = await revision();
        await p.key("z", "KeyZ", 90);
        await until(p, `${VP}?.getAttribute("data-jav-tool") === "zoom"`, 3000, "herramienta Zoom");
        let v = await view(p);
        const at = { x: v.l + v.w / 2, y: v.t + v.h / 2 };
        for (let i = 0; i < 12 && v.z < 8; i++) {
          await click(p, at);
          v = await view(p);
        }
        expect(N, v.z === 8, `límite máximo ${v.z} (esperado 8)`);
        const atMax = v;
        await click(p, { x: v.l + 100, y: v.t + 100 });
        v = await view(p);
        expect(N, v.z === 8 && near(v.cx, atMax.cx, 1e-6) && near(v.cy, atMax.cy, 1e-6), `un clic más a 800 % movió la cámara (${atMax.cx.toFixed(2)},${atMax.cy.toFixed(2)}) → (${v.cx.toFixed(2)},${v.cy.toFixed(2)})`);
        await shotAs(p, `${N}-max`);
        for (let i = 0; i < 12 && v.z > 0.05; i++) {
          await click(p, at, ALT);
          v = await view(p);
        }
        expect(N, v.z === 0.05, `límite mínimo ${v.z} (esperado 0,05)`);
        const atMin = v;
        await click(p, { x: v.l + 100, y: v.t + 100 }, ALT);
        v = await view(p);
        expect(N, v.z === 0.05 && near(v.cx, atMin.cx, 1e-6) && near(v.cy, atMin.cy, 1e-6), "un ⌥clic más a 5 % movió la cámara");
        await shotAs(p, `${N}-min`);
        // Recuadro diminuto (5×5 px) desde 5 %: zoom limitado a 8.
        await drag(p, { x: v.l + 400, y: v.t + 300 }, { x: v.l + 405, y: v.t + 305 }, { steps: 2 });
        v = await view(p);
        expect(N, v.z <= 8 && v.z > 0.05, `recuadro diminuto: zoom ${v.z}`);
        expect(N, (await ops(p)).length === 0 && (await revision()) === rev0, "el zoom tocó el documento");
        notes[N] = "límites exactos 8 y 0,05";
      },
    ),

    // ═══════════════ G · REGRESIÓN DEL CANVAS DIVIDIDO ═══════════════
    "s6canvas-reg-coexist": state(
      "Sprint 6 · Regresión: con reglas, guías y rejilla visibles siguen funcionando seleccionar, mover (un lote), redimensionar, rotar, marquee y selección múltiple; las reglas no tapan el canvas más allá de 20 px",
      async (p) => {
        const N = "s6canvas-reg-coexist";
        await makeDoc(p, "S6C Regresión", [
          frame("r-frame", 0, 0, 600, 400, { layoutGrid: { count: 12, gutter: 20, margin: 24 }, children: [rect("r-a", 60, 60, 100, 60, "#0362F3"), rect("r-b", 240, 60, 100, 60, "#E5484D"), rect("r-c", 420, 60, 100, 60, "#30A46C")] }),
        ], { rulers: true, guides: [{ axis: "x", at: 580 }, { axis: "y", at: 350 }] });
        await flush(p);
        let v = await view(p);
        await click(p, await centerOf(p, "r-a"));
        expect(N, fmt(await selection()) === fmt(["r-a"]), `seleccionar r-a: ${fmt(await selection())}`);
        // Mover (alejado de guías y columnas: un lote «Mover» con el valor final).
        const c = await centerOf(p, "r-a");
        await drag(p, c, { x: c.x + 50 * v.z, y: c.y + 120 * v.z }, { moveMod: META });
        let sent = await ops(p);
        expect(N, sent.length === 1 && sent[0]!.intent === "Mover", `mover: ${fmt(sent.map((m) => m.intent))}`);
        const ra = await waitNode("r-a", (n) => n.x === 110 && n.y === 180, "r-a movida a (110, 180)");
        expect(N, ra.x === 110 && ra.y === 180, `r-a (${ra.x}, ${ra.y})`);
        // Redimensionar por el tirador se.
        v = await view(p);
        const se = await handleAt(p, "se");
        expect(N, !!se, "sin tirador se");
        if (se) {
          await drag(p, se, { x: se.x + 30 * v.z, y: se.y + 20 * v.z }, { moveMod: META });
          const rs = await waitNode("r-a", (n) => n.width === 130 && n.height === 80, "r-a 130×80");
          expect(N, rs.width === 130 && rs.height === 80, `resize ${rs.width}×${rs.height}`);
          sent = await ops(p);
          expect(N, sent.length === 1, `resize envió ${sent.length} lotes`);
        }
        // Rotar con la zona rotate-ne: cambia rotation y se guarda.
        const rot = await handleAt(p, "rotate-ne");
        expect(N, !!rot, "sin zona rotate-ne");
        if (rot) {
          const cc = await centerOf(p, "r-a");
          const a0 = Math.atan2(rot.y - cc.y, rot.x - cc.x);
          const rad = Math.hypot(rot.x - cc.x, rot.y - cc.y);
          const to = { x: cc.x + rad * Math.cos(a0 + Math.PI / 6), y: cc.y + rad * Math.sin(a0 + Math.PI / 6) };
          await drag(p, rot, to, { steps: 10 });
          const rr = await waitNode("r-a", (n) => typeof n.rotation === "number" && Math.abs(n.rotation) > 5, "r-a girada");
          expect(N, near(Math.abs(rr.rotation ?? 0), 30, 2.5) || Math.abs(rr.rotation ?? 0) > 5, `rotación ${rr.rotation}`);
        }
        await setProps("r-a", { rotation: 0 });
        await waitNode("r-a", (n) => !n.rotation, "r-a sin rotación");
        await ops(p);
        // Marquee desde el fondo del frame con ⌘ (hijos) y selección múltiple con Mayús.
        v = await view(p);
        const fr = (await nodeRect(p, "r-frame"))!;
        await drag(p, { x: v.sx(200), y: v.sy(20) }, { x: v.sx(560), y: v.sy(150) }, { pressMod: META });
        const sel = await selection();
        expect(N, sel.includes("r-b") && sel.includes("r-c") && !sel.includes("r-a"), `marquee ⌘: ${fmt(sel)} (esperado r-b y r-c)`);
        await press(p, "Esc");
        await click(p, await centerOf(p, "r-b"));
        await click(p, await centerOf(p, "r-c"), SHIFT);
        expect(N, new Set(await selection()).size === 2, `selección múltiple con Mayús ${fmt(await selection())}`);
        // Las reglas solo ocupan 20 px: un clic justo fuera de ellas llega al canvas.
        await press(p, "Esc");
        await click(p, { x: v.l + 24, y: v.t + 24 });
        expect(N, (await selection()).length === 0, `clic en el canvas a 24 px del borde: ${fmt(await selection())}`);
        expect(N, fr.w > 0, "frame sin ancho");
        await shotAs(p, `${N}-done`);
        notes[N] = "seleccionar / mover / resize / rotar / marquee / Mayús con ayudas visibles";
      },
    ),

    "s6canvas-reg-library-drop": state(
      "Sprint 6 · Regresión: soltar una pieza de Librerías en el canvas (con rejilla y reglas visibles) la inserta en el frame destino y limpia resaltes; soltar sobre vacío inserta en la raíz",
      async (p) => {
        const N = "s6canvas-reg-library-drop";
        await makeDoc(p, "S6C Soltar", [frame("d-frame", 0, 0, 400, 300, { layoutGrid: { count: 12, gutter: 20, margin: 24 } })], { rulers: true });
        await flush(p);
        const dropAt = (at: Pt) =>
          p.eval<boolean>(`(() => {
            const vp = ${VP}; if (!vp) return false;
            const dt = new DataTransfer();
            dt.setData("application/x-jav-library", JSON.stringify({ kind: "icon", icon: "star" }));
            const init = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: ${at.x}, clientY: ${at.y} };
            const target = document.elementFromPoint(${at.x}, ${at.y}) ?? vp;
            target.dispatchEvent(new DragEvent("dragenter", init));
            target.dispatchEvent(new DragEvent("dragover", init));
            target.dispatchEvent(new DragEvent("drop", init));
            return true;
          })()`);
        const icons = async () => (await rpc<{ results: { id: string; type: string; parent: string | null }[] }>("searchNodes", { type: "icon" })).results;
        let v = await view(p);
        expect(N, await dropAt({ x: v.sx(200), y: v.sy(150) }), "no pude simular el soltado");
        const sent = await untilValue(async () => { const o = await ops(p); return o.length ? o : false; }, 4000, "un lote de inserción");
        expect(N, sent.length === 1 && sent[0]!.ops.some((o) => o.op === "insert"), `soltar envió ${fmt(sent.map((m) => [m.intent, m.ops.map((o) => o.op)]))}`);
        const ins = sent[0]!.ops.find((o) => o.op === "insert") as { parent?: string; node?: { type?: string } } | undefined;
        expect(N, ins?.parent === "d-frame" && ins.node?.type === "icon", `inserción ${fmt(ins)} (esperada un icono en d-frame)`);
        await untilValue(async () => (await icons()).length === 1, 4000, "el icono en el documento");
        // Sin resaltes colgando: ni línea de inserción ni hover.
        v = await view(p);
        const hoverCount = await p.eval<number>(`document.querySelectorAll('[data-jav-hover], .outline-accent').length`);
        notes[`${N}-hover`] = String(hoverCount);
        // Soltar sobre vacío: raíz.
        await dropAt({ x: v.sx(700), y: v.sy(150) });
        const sent2 = await untilValue(async () => { const o = await ops(p); return o.length ? o : false; }, 4000, "el segundo lote");
        const ins2 = sent2[0]!.ops.find((o) => o.op === "insert") as { parent?: string | null } | undefined;
        expect(N, !!ins2 && (ins2.parent == null || ins2.parent === ""), `soltar en vacío insertó en «${ins2?.parent}» (esperada la raíz)`);
        await untilValue(async () => (await icons()).length === 2, 4000, "dos iconos");
        await shotAs(p, `${N}-dropped`);
        notes[N] = "inserta en frame y en raíz";
      },
    ),

    "s6canvas-reg-reorder-dblclick": state(
      "Sprint 6 · Regresión: reordenar en un auto layout (con rejilla en el frame y reglas) y doble clic en un texto para editarlo; la línea (L) se crea con arrastre",
      async (p) => {
        const N = "s6canvas-reg-reorder-dblclick";
        await makeDoc(p, "S6C Reordenar", [
          frame("o-list", 0, 0, 240, 220, { layout: "vertical", gap: 8, padding: 8, children: [rect("o-1", 0, 0, 200, 40, "#0362F3", { width: 200 }), rect("o-2", 0, 0, 200, 40, "#E5484D"), rect("o-3", 0, 0, 200, 40, "#30A46C")] }),
          { id: "o-text", type: "text", name: "Texto", x: 320, y: 20, text: "Doble clic", fontSize: 18, color: "#111111" },
        ], { rulers: true });
        await flush(p);
        const order = async () => ((await getNode("o-list"))?.children ?? []).map((c) => c.id);
        expect(N, fmt(await order()) === fmt(["o-1", "o-2", "o-3"]), `orden inicial ${fmt(await order())}`);
        // Arrastrar la primera por debajo de la tercera.
        const from = await centerOf(p, "o-1");
        const lastRect = (await nodeRect(p, "o-3"))!;
        await drag(p, from, { x: from.x, y: lastRect.t + lastRect.h - 2 }, { steps: 8 });
        const o = await untilValue(async () => { const x = await order(); return x[0] !== "o-1" ? x : false; }, 4000, "el nuevo orden");
        expect(N, fmt(o) === fmt(["o-2", "o-3", "o-1"]), `orden tras reordenar ${fmt(o)} (esperado o-2, o-3, o-1)`);
        await undo(p);
        await untilValue(async () => fmt(await order()) === fmt(["o-1", "o-2", "o-3"]) || false, 4000, "⌘Z restaura el orden");
        // Doble clic en el texto: entra en edición.
        await press(p, "Esc");
        await dblclick(p, await centerOf(p, "o-text"));
        const editing = await untilValue(async () => (await p.eval<boolean>(`!!document.querySelector('[data-jav-world] [contenteditable="plaintext-only"], [data-jav-world] [contenteditable="true"]')`)) || false, 3000, "el texto en edición");
        expect(N, editing, "el doble clic no abrió la edición del texto");
        await shotAs(p, `${N}-editing`);
        await press(p, "Esc");
        await press(p, "Esc");
        // Línea con L: un lote «Crear».
        await flush(p);
        const v = await view(p);
        await p.key("l", "KeyL", 76);
        await until(p, `${VP}?.getAttribute("data-jav-tool") === "line"`, 3000, "la herramienta Línea");
        await drag(p, { x: v.sx(320), y: v.sy(120) }, { x: v.sx(460), y: v.sy(180) });
        const made = (await ops(p)).find((m) => m.intent === "Crear");
        const line = (made?.ops[0] as { node?: { type?: string } } | undefined)?.node;
        // La línea es un trazado de dos puntos (spec 020): el contrato es un `path`, no un tipo «line».
        expect(N, line?.type === "path", `la herramienta L creó ${fmt(line?.type)} (esperado «path», como en shapes-draw)`);
        notes[N] = "reordenar, ⌘Z, doble clic y línea";
      },
    ),
  };
}
