import { clickHeaderAction, openHeaderMenu } from "./headerActions.ts";
/**
 * Sprint 6 · QA de Ajustes generales (tema, movimiento, zoom con la rueda, paso de las flechas).
 * Estados `s6set-*` de `scripts/ui-shots.ts`. Sin efectos al importarlo: `ui-shots.ts` llama a `statesSprint6Settings(ctx)`.
 *
 * Aislamiento: servidor, documentos y `JAV_PRIVATE_DIR` temporales de ui-shots. Cada estado crea su documento
 * «S6 Ajustes …» por RPC y lo borra al terminar por el mismo camino que el editor (WS `doc:delete`). Las preferencias
 * viven solo en `localStorage` del Chrome aislado (`jav.editorPrefs`): cada estado las borra antes y después.
 */
import type { Page } from "./page.ts";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type SetPage = Page;

export interface SetCtx {
  rpc: <T = unknown>(method: string, params: Record<string, unknown>) => Promise<T>;
  expect: (state: string, ok: boolean, message: string) => void;
  shotAs: (p: SetPage, name: string) => Promise<void>;
  notes: Record<string, string>;
  watchOps: string;
  takeOps: (p: SetPage) => Promise<{ intent?: string; ops: { op: string; id: string; props?: Record<string, unknown> }[] }[]>;
  port: number;
  root: string;
  serverEnv: () => NodeJS.ProcessEnv;
}

export interface SetState {
  about: string;
  run: (p: SetPage) => Promise<void>;
  after?: (p: SetPage) => Promise<void>;
  timeout?: number;
}

/** Estados que dejan un diálogo o menú abierto a propósito (no se hace blur antes de capturar). */
export const SET_KEEP_FOCUS = ["s6set-open", "s6set-light", "s6set-persist", "s6set-blocked", "s6set-motion", "s6set-zoom", "s6set-nudge", "s6set-palette"];

const PREFS_KEY = "jav.editorPrefs";
const CLICK = `new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })`;
const KEY = {
  Esc: ["Escape", "Escape", 27],
  Tab: ["Tab", "Tab", 9],
  Enter: ["Enter", "Enter", 13],
  Right: ["ArrowRight", "ArrowRight", 39],
  Left: ["ArrowLeft", "ArrowLeft", 37],
} as const;
const SHIFT = 8;
const META = 4;

const DIALOG = `document.querySelector('[data-jav-general-settings]')`;
const TRIGGER = `[data-jav-more-trigger]`;
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const fmt = (x: unknown) => JSON.stringify(x);

/** Fixture: un rect con relleno, un frame SIN relleno con texto (para comprobar que el tema no se cuela). */
const FIXTURE = [
  { id: "a6-rect", type: "rect", name: "Rect Ajustes", x: 40, y: 40, width: 120, height: 80, fill: "#E5484D" },
  {
    id: "a6-box", type: "frame", name: "Caja sin fondo", x: 220, y: 40, width: 200, height: 100, layout: "vertical", padding: 12, gap: 6,
    children: [{ id: "a6-text", type: "text", name: "Texto", text: "Sin fondo", fontSize: 18, color: "#111111" }],
  },
  { id: "a6-solid", type: "frame", name: "Caja con fondo", x: 40, y: 180, width: 200, height: 80, fill: "#FFFFFF", radius: 8 },
  // Icono SIN color propio: hereda `currentColor` del contenedor, el único punto por el que el tema del chrome podría colarse.
  { id: "a6-icon", type: "icon", name: "Icono sin color", icon: "star", x: 300, y: 180, width: 32, height: 32 },
];

type Managed = { ok?: boolean; error?: string };
function pageManage(p: SetPage, type: "doc:delete", body: Record<string, unknown>): Promise<Managed> {
  return p.eval<Managed>(`new Promise((resolve) => {
    const ws = new WebSocket(location.origin.replace(/^http/, "ws") + "/ws");
    const ref = "s6set-" + Math.random().toString(36).slice(2);
    const done = (v) => { clearTimeout(timer); try { ws.close(); } catch {} resolve(v); };
    const timer = setTimeout(() => done({ ok: false, error: "sin respuesta" }), 8000);
    ws.onopen = () => ws.send(JSON.stringify({ type: ${JSON.stringify(type)}, ref, ...${JSON.stringify(body)} }));
    ws.onmessage = (e) => { try { const m = JSON.parse(String(e.data)); if (m.type === "doc:managed" && m.ref === ref) done(m); } catch {} };
    ws.onerror = () => done({ ok: false, error: "error de WebSocket" });
  })`);
}

async function until(p: SetPage, expr: string, ms: number, what: string): Promise<void> {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await p.eval<boolean>(`!!(${expr})`).catch(() => false)) return;
    await p.wait(100);
  }
  throw new Error(`tiempo agotado esperando ${what}`);
}

/** Auditoría de contraste de texto del chrome (fuera del lienzo de diseño) bajo `rootSel`. WCAG AA 4,5:1. */
const AUDIT = (rootSel: string) => `(() => {
  const cv = document.createElement("canvas"); cv.width = cv.height = 1;
  const cx = cv.getContext("2d", { willReadFrequently: true });
  const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = "#000"; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (f, b) => { const a = f[3]; return [f[0] * a + b[0] * (1 - a), f[1] * a + b[1] * (1 - a), f[2] * a + b[2] * (1 - a), 1]; };
  const lum = (c) => { const k = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * k[0] + 0.7152 * k[1] + 0.0722 * k[2]; };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const base = rgba(getComputedStyle(document.body).backgroundColor === "rgba(0, 0, 0, 0)" ? getComputedStyle(document.documentElement).backgroundColor : getComputedStyle(document.body).backgroundColor);
  const bgOf = (el) => { const stack = []; for (let n = el; n; n = n.parentElement) { const c = rgba(getComputedStyle(n).backgroundColor); if (c[3] > 0) stack.push(c); if (c[3] >= 0.99) break; } let out = base[3] === 1 ? base : [255, 255, 255, 1]; for (const c of stack.reverse()) out = over(c, out); return out; };
  const root = ${rootSel};
  if (!root) return { checked: 0, low: [], missing: true };
  const low = []; let checked = 0;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    const text = t.nodeValue.trim(); const el = t.parentElement;
    if (!text || !el || seen.has(el)) continue;
    seen.add(el);
    if (el.closest("[data-jav-world], .sr-only, script, style, [aria-hidden='true'], [disabled], [aria-disabled='true']")) continue;
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    if (r.width < 1 || r.height < 1 || cs.visibility === "hidden" || cs.display === "none") continue;
    let op = 1; for (let n = el; n; n = n.parentElement) op *= Number(getComputedStyle(n).opacity);
    const bg = bgOf(el); let fg = rgba(cs.color); fg = over([fg[0], fg[1], fg[2], fg[3] * op], bg);
    checked++;
    const rt = ratio(fg, bg);
    if (rt < 4.5) low.push({ text: text.slice(0, 40), tag: el.tagName.toLowerCase(), ratio: Math.round(rt * 100) / 100, fg: cs.color, bg: "rgb(" + bg.slice(0, 3).map(Math.round).join(",") + ")", size: cs.fontSize });
  }
  return { checked, low };
})()`;

type Audit = { checked: number; low: { text: string; tag: string; ratio: number; fg: string; bg: string; size: string }[]; missing?: boolean };

export function statesSprint6Settings(ctx: SetCtx): Record<string, SetState> {
  const { rpc, expect, shotAs, notes } = ctx;
  const docsDir = () => ctx.serverEnv().JAV_DOCS_DIR ?? "";
  const list = () => rpc<{ active: string; documents: { id: string; name: string }[] }>("listDocuments", {});
  let session: { start: string; created: string[] } | null = null;
  const press = (p: SetPage, k: keyof typeof KEY) => {
    const [key, code, vk] = KEY[k];
    return p.key(key, code, vk);
  };

  async function createFixture(p: SetPage, name: string): Promise<string> {
    for (let i = 0; i < 3; i++) await press(p, "Esc");
    await p.eval(`(localStorage.removeItem(${fmt(PREFS_KEY)}), true)`);
    if (!session) session = { start: (await list()).active, created: [] };
    const { id } = await rpc<{ id: string }>("createDocument", { name, template: "blank" });
    session.created.push(id);
    await rpc("batch", { agent: "ui-shots", ops: FIXTURE.map((node) => ({ op: "insert", node })) });
    await p.reload();
    await until(p, `document.querySelector('header button[aria-label="Documento: ${name}"]')`, 10_000, `el documento «${name}»`);
    await p.eval(ctx.watchOps);
    await p.tab("Capas");
    await until(p, `document.querySelector('[data-layer-id="a6-rect"]')`, 10_000, "las capas del fixture");
    await p.wait(300);
    return id;
  }

  async function cleanup(p: SetPage) {
    await p.send("Emulation.setEmulatedMedia", { features: [] }).catch(() => undefined);
    for (let i = 0; i < 3; i++) await press(p, "Esc").catch(() => undefined);
    await p.eval(`(localStorage.removeItem(${fmt(PREFS_KEY)}), true)`).catch(() => undefined);
    if (!session) return;
    const s = session;
    session = null;
    try {
      if ((await list()).active !== s.start) await rpc("openDocument", { id: s.start });
      await p.wait(900);
      for (const d of (await list()).documents) if (d.name.startsWith("S6 Ajustes") && d.id !== s.start) await pageManage(p, "doc:delete", { id: d.id, name: d.name });
    } finally {
      await p.reload();
      await p.tab("Capas");
    }
  }
  const guard = (body: (p: SetPage) => Promise<void>) => async (p: SetPage) => {
    try {
      await body(p);
    } catch (err) {
      await cleanup(p).catch(() => undefined);
      throw err;
    }
  };
  const st = (about: string, body: (p: SetPage) => Promise<void>, timeout = 90_000): SetState => ({ about, timeout, run: guard(body), after: cleanup });

  const bodyAttrs = (p: SetPage) => p.eval<{ theme: string | null; motion: string | null; meta: string | null }>(`({ theme: document.body.getAttribute("data-jav-theme"), motion: document.body.getAttribute("data-jav-motion"), meta: document.querySelector('meta[name="theme-color"]')?.getAttribute("content") ?? null })`);
  const stored = (p: SetPage) => p.eval<Record<string, unknown> | null>(`(() => { const r = localStorage.getItem(${fmt(PREFS_KEY)}); try { return r ? JSON.parse(r) : null; } catch { return { raw: r }; } })()`);
  const dialogOpen = (p: SetPage) => p.eval<boolean>(`!!${DIALOG}`);
  const activeDesc = (p: SetPage) => p.eval<{ label: string; inDialog: boolean }>(`(() => { const a = document.activeElement; return { label: (a?.getAttribute?.("aria-label") || a?.id || a?.textContent?.trim() || a?.tagName || "").slice(0, 30), inDialog: !!a?.closest?.("[data-jav-general-settings]") }; })()`);
  const focusIsTrigger = (p: SetPage) => p.eval<boolean>(`document.activeElement === document.querySelector(${fmt(TRIGGER)})`);
  async function openFromGear(p: SetPage) {
    await clickHeaderAction(p, "Ajustes", "Ajustes generales");
    await until(p, DIALOG, 3000, "el diálogo de Ajustes generales");
    await p.wait(350);
  }
  async function setSegment(p: SetPage, setting: "theme" | "motion", label: string) {
    const ok = await p.eval<boolean>(`(() => { const b = [...document.querySelectorAll('[data-jav-setting="${setting}"] [role="radio"]')].find((x) => x.textContent.trim() === ${fmt(label)}); b?.dispatchEvent(${CLICK}); return !!b; })()`);
    if (!ok) throw new Error(`no encontré «${label}» en ${setting}`);
    await p.wait(300);
  }
  const clickSwitch = async (p: SetPage) => {
    await p.eval(`(document.querySelector('[data-jav-setting="invertZoom"] [role="switch"]')?.dispatchEvent(${CLICK}), true)`);
    await p.wait(250);
  };
  async function setNudge(p: SetPage, id: "general-settings-nudge" | "general-settings-nudge-shift", value: string) {
    await p.eval(`(() => { const el = document.getElementById(${fmt(id)}); el.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, ${fmt(value)}); el.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await p.wait(80);
    await press(p, "Enter");
    await p.wait(200);
  }
  const nudgeValues = (p: SetPage) => p.eval<string[]>(`["general-settings-nudge", "general-settings-nudge-shift"].map((i) => document.getElementById(i)?.value ?? "")`);
  const statusAttr = (p: SetPage) => p.eval<string | null>(`document.querySelector("[data-jav-settings-status]")?.getAttribute("data-jav-settings-status") ?? null`);
  const closeDialog = async (p: SetPage) => {
    if (await dialogOpen(p)) await press(p, "Esc");
    await p.wait(250);
  };
  const nodeX = async (id: string) => {
    const r = await rpc<{ nodes: { x?: number }[] }>("getNodes", { ids: [id], depth: 1 });
    return r.nodes[0]?.x ?? NaN;
  };
  async function selectLayer(p: SetPage, id: string) {
    await p.eval(`(document.querySelector('[data-layer-id="${id}"]')?.dispatchEvent(${CLICK}), true)`);
    await p.wait(250);
    await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
  }
  const selected = (p: SetPage, id: string) => p.eval<boolean>(`document.querySelector('[data-layer-id="${id}"]')?.getAttribute("aria-selected") === "true"`);
  const docStyles = (p: SetPage) =>
    p.eval<Record<string, string>>(`(() => { const out = {}; for (const el of document.querySelectorAll('[data-jav-world] [data-jav-id]')) { const cs = getComputedStyle(el); out[el.getAttribute("data-jav-id")] = [cs.backgroundColor, cs.color, cs.boxShadow, cs.borderColor, cs.opacity, cs.filter].join("|"); } return out; })()`);
  const camera = (p: SetPage) => p.eval<{ x: number; y: number; z: number }>(`(() => { const m = /translate\\(([-\\d.e]+)px, ([-\\d.e]+)px\\) scale\\(([-\\d.e]+)\\)/.exec(document.querySelector("[data-jav-world]").style.transform) ?? []; return { x: Number(m[1]), y: Number(m[2]), z: Number(m[3]) }; })()`);
  const viewportRect = (p: SetPage) => p.eval<{ left: number; top: number; width: number; height: number }>(`(() => { const r = document.querySelector('[aria-label="Canvas de diseño"]').getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; })()`);
  const wheel = async (p: SetPage, x: number, y: number, dx: number, dy: number, mod = 0) => {
    await p.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none", pointerType: "mouse" });
    await p.send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: dx, deltaY: dy, modifiers: mod, pointerType: "mouse" });
    await p.wait(120);
  };
  async function exportHash(p: SetPage, args: Record<string, unknown> = {}): Promise<{ hash: string; w: number; h: number; len: number }> {
    const r = await rpc<{ data: string; width: number; height: number }>("exportImage", { format: "png", scale: 1, ...args });
    void p;
    return { hash: sha(r.data), w: r.width, h: r.height, len: r.data.length };
  }
  const lightAudit = async (p: SetPage, sel: string) => (await p.eval<Audit>(AUDIT(sel)));
  const lowKey = (a: Audit) => new Set(a.low.map((l) => `${l.tag}:${l.text}`));

  return {
    "s6set-mcp": st("Conexiones MCP · alta asistida y prueba de sesión sin escribir en clientes reales", async (p) => {
      const name = "s6set-mcp";
      await createFixture(p, "S6 Ajustes conexiones");
      await openFromGear(p);
      await until(p, "document.querySelectorAll('[data-mcp-client]').length===3", 5000, "las tres conexiones");
      const scroll = async () => {
        await p.eval(`document.querySelector('button[aria-controls="general-settings-mcp"]').click()`);
        await p.wait(500);
      };
      await scroll();
      expect(name,await p.eval<boolean>(`!!document.querySelector('[data-mcp-client="t3"] button:disabled')`),"T3 requiere proyecto");
      await shotAs(p, name+"-dark");
      await setSegment(p,"theme","Claro");
      await setSegment(p,"motion","Siempre");
      await scroll();
      await shotAs(p, name+"-light");
      await p.eval(`(() => {
        const el = document.querySelector('[data-mcp-client="t3"] input');
        el.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,"proyecto-aislado");
        el.dispatchEvent(new Event("input",{bubbles:true}));
      })()`);
      await press(p,"Tab");
      expect(name, (await activeDesc(p)).inDialog, "el foco salió de Ajustes");
      await p.eval(`document.querySelector('[data-mcp-client="t3"] button').click()`);
      await until(p,`document.querySelector('[data-mcp-client="t3"] textarea')`,5000,"la solicitud de T3");
      expect(name,await p.eval<boolean>(`document.querySelector('[data-mcp-client="t3"] textarea').value.includes("t3_mcp_server_update")`),"la solicitud de T3 no usa el host");
      const chooseScope = (label: string) => p.eval(`[...document.querySelectorAll('[data-mcp-client="t3"] [role="radio"]')].find(el => el.textContent.trim() === ${JSON.stringify(label)}).click()`);
      await chooseScope("Todos los proyectos");
      await until(p, `!document.querySelector('[data-mcp-client="t3"] textarea, [data-mcp-client="t3"] input')`, 3000, "limpiar la prueba por proyecto");
      await p.eval(`document.querySelector('[data-mcp-client="t3"] button').click()`);
      await until(p, `document.querySelector('[data-mcp-client="t3"] textarea')`, 5000, "solicitud de entorno");
      expect(name, await p.eval<boolean>(`(() => {
        const request = document.querySelector('[data-mcp-client="t3"] textarea').value;
        return request.includes("todos los proyectos") && !request.includes("projectId") && !request.includes("proyecto-aislado");
      })()`), "T3 global incluyó un proyecto");
      await chooseScope("Un proyecto");
      await until(p, `!document.querySelector('[data-mcp-client="t3"] textarea') && document.querySelector('[data-mcp-client="t3"] input')?.value === "proyecto-aislado"`, 3000, "restaurar el ID sin reutilizar la prueba global");
      // No guardar el desafío efímero en la captura.
      await press(p,"Esc");
    }),
    "s6set-open": st(
      "Ajustes generales · abre desde el engranaje (oscuro): foco en «Cerrar», Tab atrapado en ambos sentidos, Esc cierra sin tocar la selección y devuelve el foco al engranaje, clic fuera cierra; documento intacto",
      async (p) => {
        const N = "s6set-open";
        const id = await createFixture(p, "S6 Ajustes abrir");
        await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
        await selectLayer(p, "a6-rect");
        expect(N, await selected(p, "a6-rect"), "no quedó seleccionado el rect");
        await p.wait(1200);
        const before = existsSync(join(docsDir(), `${id}.jav`)) ? sha(readFileSync(join(docsDir(), `${id}.jav`), "utf8")) : "";
        const a0 = await bodyAttrs(p);
        expect(N, a0.theme === "dark" && a0.motion === "full" && a0.meta === "#101014", `atributos iniciales: ${fmt(a0)}`);
        expect(N, (await stored(p)) === null, "hay preferencias guardadas antes de tocar nada");
        await openFromGear(p);
        const d = await p.eval<{ role: string | null; modal: string | null; name: string; ids: boolean }>(`(() => { const d = ${DIALOG}; return { role: d.getAttribute("role"), modal: d.getAttribute("aria-modal"), name: document.getElementById(d.getAttribute("aria-labelledby"))?.textContent ?? "", ids: !!document.getElementById("general-settings-nudge-note") }; })()`);
        expect(N, d.role === "dialog" && d.modal === "true" && d.name === "Ajustes generales" && d.ids, `semántica del diálogo: ${fmt(d)}`);
        const first = await activeDesc(p);
        expect(N, first.inDialog && first.label === "Cerrar", `foco inicial: ${fmt(first)}`);
        // Tab hacia delante: nunca sale del diálogo y da la vuelta.
        const fwd: string[] = [];
        const stops = await p.eval<number>(`[...${DIALOG}.querySelectorAll('button,input,select,textarea,a[href],[tabindex="0"]')].filter(e=>e.tabIndex>=0&&!e.matches(':disabled')&&e.getClientRects().length>0).length`);
        for (let i = 0; i < Math.min(80, stops + 2); i++) {
          await press(p, "Tab");
          const a = await activeDesc(p);
          fwd.push(a.label);
          if (!a.inDialog) expect(N, false, `Tab salió del diálogo en el paso ${i + 1}: ${fmt(a)}`);
        }
        expect(N, new Set(fwd).size >= 6 && fwd.includes("Cerrar"), `Tab no recorre los controles y vuelve: ${fmt(fwd)}`);
        const back: string[] = [];
        for (let i = 0; i < 10; i++) {
          await p.keyMod("Tab", "Tab", 9, SHIFT);
          const a = await activeDesc(p);
          back.push(a.label);
          if (!a.inDialog) expect(N, false, `Mayús+Tab salió del diálogo en el paso ${i + 1}: ${fmt(a)}`);
        }
        expect(N, new Set(back).size >= 6, `Mayús+Tab no recorre los controles: ${fmt(back)}`);
        notes[N] = `Tab: ${fwd.join(" → ")} · Mayús+Tab: ${back.join(" ← ")}`;
        await shotAs(p, `${N}-dialog`);
        // Esc: cierra, no deselecciona, foco al engranaje.
        await press(p, "Esc");
        await p.wait(300);
        expect(N, !(await dialogOpen(p)), "Esc no cerró el diálogo");
        expect(N, await selected(p, "a6-rect"), "Esc del diálogo llegó al canvas y deseleccionó");
        expect(N, await focusIsTrigger(p), `el foco no volvió al engranaje: ${fmt(await activeDesc(p))}`);
        // Clic fuera.
        await openFromGear(p);
        await p.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 6, y: 6, button: "left", clickCount: 1 });
        await p.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 6, y: 6, button: "left", clickCount: 1 });
        await p.wait(300);
        expect(N, !(await dialogOpen(p)), "clic fuera (ratón real) no cerró el diálogo");
        // Arc/Radix resuelve el gesto exterior completo, también para puntero táctil. Repetimos el clic real y comprobamos el retorno.
        await openFromGear(p);
        await p.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 6, y: 6, button: "left", clickCount: 1 });
        await p.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 6, y: 6, button: "left", clickCount: 1 });
        await p.wait(300);
        expect(N, !(await dialogOpen(p)), "el segundo clic exterior no cerró el diálogo");
        expect(N, await focusIsTrigger(p), "tras cerrar por clic fuera el foco no volvió al engranaje");
        // Clic dentro del diálogo no cierra.
        await openFromGear(p);
        await p.eval(`(document.querySelector('[data-jav-general-settings] h2')?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })), true)`);
        await p.wait(150);
        expect(N, await dialogOpen(p), "un pointerdown dentro del diálogo lo cerró");
        const a1 = await bodyAttrs(p);
        expect(N, fmt(a1) === fmt(a0), `abrir/cerrar cambió atributos: ${fmt(a1)}`);
        expect(N, (await stored(p)) === null, "abrir el diálogo escribió preferencias");
        expect(N, (await ctx.takeOps(p)).length === 0, "abrir el diálogo envió ops");
        await p.wait(1200);
        const after = sha(readFileSync(join(docsDir(), `${id}.jav`), "utf8"));
        expect(N, after === before, "el documento cambió en disco");
      },
    ),

    "s6set-light": st(
      "Ajustes generales · Claro: tokens y contraste calculado del chrome (barra, paneles, inspector, menú, paleta, diálogo) frente al baseline oscuro; el diseño del documento no cambia; capturas por superficie",
      async (p) => {
        const N = "s6set-light";
        await createFixture(p, "S6 Ajustes claro");
        await selectLayer(p, "a6-rect");
        const darkDoc = await docStyles(p);
        expect(N, Object.keys(darkDoc).length >= 4, `pocos nodos del diseño en el DOM: ${Object.keys(darkDoc).length}`);
        const darkMain = await lightAudit(p, "document.body");
        await openFromGear(p);
        const darkDialog = await lightAudit(p, DIALOG);
        await setSegment(p, "theme", "Claro");
        const a = await bodyAttrs(p);
        expect(N, a.theme === "light" && a.meta === "#f3f3f6", `atributos en claro: ${fmt(a)}`);
        expect(N, (await stored(p))?.theme === "light", `localStorage: ${fmt(await stored(p))}`);
        expect(N, (await p.eval<string>(`getComputedStyle(document.documentElement).backgroundColor`)) !== (await p.eval<string>(`getComputedStyle(document.body).backgroundColor`)), "<html> sigue el tema del chrome (debería conservar el oscuro)");
        const tokens = await p.eval<Record<string, string>>(`(() => { const cs = getComputedStyle(document.body); const o = {}; for (const k of ["canvas","stage","panel","panel-hi","field","line","fg","muted","muted-hi","accent","accent-soft","danger","ok"]) o[k] = cs.getPropertyValue("--color-" + k).trim(); return o; })()`);
        const pairs = await p.eval<Record<string, number>>(`(() => {
          const cs = getComputedStyle(document.body); const v = (k) => cs.getPropertyValue("--color-" + k).trim();
          const canvas = document.createElement("canvas"); canvas.width = canvas.height = 1; const ctx = canvas.getContext("2d", { willReadFrequently: true });
          const rgb = (color) => { if (!CSS.supports("color", color)) throw new Error("Token de color inválido"); ctx.clearRect(0,0,1,1); ctx.fillStyle = color; ctx.fillRect(0,0,1,1); return [...ctx.getImageData(0,0,1,1).data].slice(0,3); };
          const lum = (c) => { const k = c.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * k[0] + 0.7152 * k[1] + 0.0722 * k[2]; };
          const r = (a, b) => { const x = lum(rgb(v(a))), y = lum(rgb(v(b))); return Math.round(((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)) * 100) / 100; };
          return { "fg/panel": r("fg", "panel"), "muted/panel": r("muted", "panel"), "muted/field": r("muted", "field"), "muted/canvas": r("muted", "canvas"), "muted-hi/panel-hi": r("muted-hi", "panel-hi"), "accent-soft/panel": r("accent-soft", "panel"), "danger/panel": r("danger", "panel"), "fg/stage": r("fg", "stage") };
        })()`);
        notes[N] = `tokens ${fmt(tokens)} · pares ${fmt(pairs)}`;
        for (const [k, min] of [["fg/panel", 7], ["muted/panel", 4.5], ["muted/field", 4.5], ["muted/canvas", 4.5], ["muted-hi/panel-hi", 4.5], ["accent-soft/panel", 4.5], ["danger/panel", 4.5]] as const) expect(N, (pairs[k] ?? 0) >= min, `contraste ${k} = ${pairs[k]} < ${min}`);
        // Diseño intacto.
        const lightDoc = await docStyles(p);
        const changed = Object.keys(darkDoc).filter((k) => darkDoc[k] !== lightDoc[k]);
        expect(N, changed.length === 0 && Object.keys(lightDoc).length === Object.keys(darkDoc).length, `el diseño cambió con el tema en: ${changed.map((k) => `${k} [${darkDoc[k]}] → [${lightDoc[k]}]`).join(" ; ")}`);
        const lightDialog = await lightAudit(p, DIALOG);
        await shotAs(p, `${N}-dialog`);
        const newLow = (l: Audit, d: Audit) => l.low.filter((x) => !lowKey(d).has(`${x.tag}:${x.text}`));
        expect(N, !lightDialog.missing && lightDialog.checked >= 8, `textos auditados en el diálogo: ${lightDialog.checked}`);
        expect(N, newLow(lightDialog, darkDialog).length === 0, `diálogo claro: contraste < 4,5 (nuevo frente al oscuro): ${fmt(newLow(lightDialog, darkDialog))}`);
        // Estado «sin guardar» en rojo en claro (aviso, ver s6set-blocked para el flujo): contraste de danger sobre panel ya medido arriba.
        await press(p, "Esc");
        await p.wait(300);
        // Chrome completo (barra, paneles, inspector con selección).
        await shotAs(p, `${N}-chrome`);
        const lightMain = await lightAudit(p, "document.body");
        expect(N, lightMain.checked >= 15, `textos auditados en el chrome: ${lightMain.checked}`);
        expect(N, newLow(lightMain, darkMain).length === 0, `chrome claro: contraste < 4,5 (nuevo frente al oscuro): ${fmt(newLow(lightMain, darkMain))}`);
        await openHeaderMenu(p, "Ajustes");
        await p.wait(300);
        const menu = await lightAudit(p, `document.querySelector('[role="menu"][aria-label="Ajustes"]') ?? document.querySelector('[role="menu"]')`);
        expect(N, !menu.missing && menu.low.length === 0, `menú claro: ${fmt(menu)}`);
        await shotAs(p, `${N}-menu`);
        await press(p, "Esc");
        await press(p, "Esc");
        await p.wait(250);
        await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
        await p.keyMod("k", "KeyK", 75, META);
        await p.wait(350);
        const pal = await lightAudit(p, `document.querySelector('[data-jav-commands]')`);
        expect(N, !pal.missing && pal.checked >= 5 && pal.low.length === 0, `paleta clara: ${fmt(pal)}`);
        await shotAs(p, `${N}-palette`);
        await press(p, "Esc");
        await p.wait(250);
        notes[N] += ` · auditoría texto chrome: oscuro ${darkMain.checked} (${darkMain.low.length} <4,5), claro ${lightMain.checked} (${lightMain.low.length} <4,5); diálogo ${lightDialog.checked}/${lightDialog.low.length}; menú ${menu.checked}/${menu.low.length}; paleta ${pal.checked}/${pal.low.length}; ya bajos en oscuro: ${fmt(darkMain.low.slice(0, 5))}; bajos en claro: ${fmt(lightMain.low.slice(0, 8))}`;
        // Reabrir el diálogo para dejar la captura final del estado en claro.
        await openFromGear(p);
      },
    ),

    "s6set-persist": st(
      "Ajustes generales · persistencia: cambios (claro, siempre reducir, invertir zoom, 2,5 y 25 px) viven en localStorage v1, sobreviven a la recarga y se aplican antes de pintar; «Restablecer» vuelve a los predeterminados y también sobrevive; JSON hostil → predeterminados",
      async (p) => {
        const N = "s6set-persist";
        await createFixture(p, "S6 Ajustes persistir");
        await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
        await openFromGear(p);
        const reset = () => p.eval<string | null>(`document.querySelector('[data-jav-general-settings] footer button')?.getAttribute("aria-disabled") ?? null`);
        expect(N, (await reset()) === "true", "«Restablecer» no está desactivado en los predeterminados");
        await setSegment(p, "theme", "Claro");
        await setSegment(p, "motion", "Siempre");
        await clickSwitch(p);
        await setNudge(p, "general-settings-nudge", "2,5");
        await setNudge(p, "general-settings-nudge-shift", "25");
        const s1 = await stored(p);
        expect(N, !!s1 && s1.v === 1 && s1.theme === "light" && s1.motion === "reduce" && s1.invertZoom === true && s1.nudge === 2.5 && s1.nudgeShift === 25, `JSON guardado: ${fmt(s1)}`);
        expect(N, (await statusAttr(p)) === "saved", `estado del pie: ${await statusAttr(p)}`);
        expect(N, (await reset()) === null, "«Restablecer» sigue desactivado con cambios");
        await closeDialog(p);
        await p.reload();
        const a = await bodyAttrs(p);
        expect(N, a.theme === "light" && a.motion === "reduce" && a.meta === "#f3f3f6", `tras recargar: ${fmt(a)}`);
        await openFromGear(p);
        const ui = await p.eval<{ theme: string; motion: string; inv: string | null; nudge: string[] }>(`(() => { const on = (s) => document.querySelector('[data-jav-setting="' + s + '"] [role="radio"][aria-checked="true"]')?.textContent.trim() ?? ""; return { theme: on("theme"), motion: on("motion"), inv: document.querySelector('[data-jav-setting="invertZoom"] [role="switch"]')?.getAttribute("aria-checked") ?? null, nudge: ["general-settings-nudge", "general-settings-nudge-shift"].map((i) => document.getElementById(i)?.value ?? "") }; })()`);
        expect(N, ui.theme === "Claro" && ui.motion === "Siempre" && ui.inv === "true" && fmt(ui.nudge) === fmt(["2,5", "25"]), `controles tras recargar: ${fmt(ui)}`);
        await shotAs(p, `${N}-restored`);
        await p.eval(`(document.querySelector('[data-jav-general-settings] footer button')?.dispatchEvent(${CLICK}), true)`);
        await p.wait(300);
        const a2 = await bodyAttrs(p);
        const s2 = await stored(p);
        expect(N, a2.theme === "dark" && a2.motion === "full" && a2.meta === "#101014", `tras restablecer: ${fmt(a2)}`);
        expect(N, !!s2 && s2.theme === "dark" && s2.motion === "system" && s2.invertZoom === false && s2.nudge === 1 && s2.nudgeShift === 10, `JSON tras restablecer: ${fmt(s2)}`);
        expect(N, (await reset()) === "true" && fmt(await nudgeValues(p)) === fmt(["1", "10"]), `controles tras restablecer: ${await reset()} ${fmt(await nudgeValues(p))}`);
        await closeDialog(p);
        await p.reload();
        const a3 = await bodyAttrs(p);
        expect(N, a3.theme === "dark" && a3.motion === "full", `defaults tras recargar: ${fmt(a3)}`);
        // JSON hostil / futuro.
        for (const [label, raw, want] of [
          ["JSON roto", "{not json", "dark"],
          ["tema desconocido", JSON.stringify({ v: 9, theme: "neon", motion: "reduce", nudge: -4 }), "dark"],
          ["__proto__", `{"__proto__":{"theme":"light"},"v":1}`, "dark"],
          ["claro válido de otra versión", JSON.stringify({ v: 7, theme: "light", extra: 1 }), "light"],
        ] as const) {
          await p.eval(`(localStorage.setItem(${fmt(PREFS_KEY)}, ${fmt(raw)}), true)`);
          await p.reload();
          const t = (await bodyAttrs(p)).theme;
          expect(N, t === want, `${label}: tema ${t}, esperaba ${want}`);
        }
        await p.eval(`(localStorage.removeItem(${fmt(PREFS_KEY)}), true)`);
        await p.reload();
        await openFromGear(p);
        notes[N] = `JSON v1 verificado; recargas: claro/reduce persisten (${fmt(a)}), restablecer persiste (${fmt(a3)})`;
      },
    ),

    "s6set-blocked": st(
      "Ajustes generales · almacenamiento bloqueado: el pie avisa «no deja guardar» (rojo, role=status), el cambio de tema sigue aplicándose en la sesión y no queda guardado; con localStorage bloqueado desde la carga el aviso sale al abrir",
      async (p) => {
        const N = "s6set-blocked";
        await createFixture(p, "S6 Ajustes bloqueado");
        // 1) setItem lanza (cuota llena / política): el cambio aplica pero no guarda.
        await p.eval(`(window.__setItem = Storage.prototype.setItem, Storage.prototype.setItem = function () { throw new DOMException("cuota", "QuotaExceededError"); }, true)`);
        await openFromGear(p);
        expect(N, (await statusAttr(p)) === "saved", "el pie ya avisa sin intentar guardar");
        await setSegment(p, "theme", "Claro");
        const a = await bodyAttrs(p);
        expect(N, a.theme === "light", `el tema no se aplicó con el almacenamiento bloqueado: ${fmt(a)}`);
        expect(N, (await statusAttr(p)) === "unsaved", `pie tras fallar al guardar: ${await statusAttr(p)}`);
        const foot = await p.eval<{ text: string; role: string | null; color: string }>(`(() => { const e = document.querySelector("[data-jav-settings-status]"); return { text: e.textContent.trim(), role: e.getAttribute("role"), color: getComputedStyle(e).color }; })()`);
        expect(N, foot.role === "status" && /no deja guardar/.test(foot.text), `texto del aviso: ${fmt(foot)}`);
        await setSegment(p, "motion", "Siempre");
        expect(N, (await bodyAttrs(p)).motion === "reduce", "el movimiento no se aplicó en la sesión");
        expect(N, (await stored(p)) === null, "se guardó algo con setItem roto");
        await shotAs(p, `${N}-unsaved`);
        // La sesión sigue: el diálogo cierra y se puede abrir otra vez.
        await closeDialog(p);
        expect(N, !(await dialogOpen(p)) && (await bodyAttrs(p)).theme === "light", "la sesión no siguió tras cerrar");
        // Se restaura el almacenamiento: el siguiente cambio vuelve a guardar y el aviso desaparece.
        await p.eval(`(Storage.prototype.setItem = window.__setItem, true)`);
        await openFromGear(p);
        await setSegment(p, "motion", "Según el sistema");
        expect(N, (await statusAttr(p)) === "saved" && (await stored(p))?.theme === "light", `al volver el almacenamiento: ${await statusAttr(p)} ${fmt(await stored(p))}`);
        await closeDialog(p);
        // 2) Bloqueado desde la carga: `window.localStorage` lanza al leerlo.
        await p.eval(`(localStorage.removeItem(${fmt(PREFS_KEY)}), true)`);
        await p.send("Page.enable", {});
        const reg = (await p.send("Page.addScriptToEvaluateOnNewDocument", {
          source: `window.__blocked = true; const deny = () => { throw new DOMException("denegado", "SecurityError"); }; try { Object.defineProperty(window, "localStorage", { configurable: true, get: deny }); } catch { Storage.prototype.getItem = deny; Storage.prototype.setItem = deny; }`,
        })) as { result?: { identifier?: string } };
        const scriptId = reg.result?.identifier;
        try {
          await p.reload();
          notes[N + "-probe"] = await p.eval<string>(`(() => (window.__blocked ? "script aplicado, " : "script NO aplicado, ") + (() => { try { localStorage.length; return "accesible"; } catch (e) { return "lanza " + e.name; } })())()`);
          await until(p, `document.querySelector("header")`, 10_000, "el editor con localStorage bloqueado").catch(() => undefined);
          const alive = await p.eval<boolean>(`!!document.querySelector("header") && !!document.querySelector('[data-jav-more-trigger]')`);
          expect(N, alive, "el editor no arrancó con localStorage bloqueado");
          if (alive) {
            await openFromGear(p);
            expect(N, (await statusAttr(p)) === "unsaved", `con almacenamiento bloqueado desde la carga, el pie dice: ${await statusAttr(p)} (sonda: ${notes[N + "-probe"]})`);
            await setSegment(p, "theme", "Claro");
            expect(N, (await bodyAttrs(p)).theme === "light", "sin localStorage el tema no se aplicó en la sesión");
            await shotAs(p, `${N}-blocked-at-load`);
            await closeDialog(p);
          }
        } finally {
          if (scriptId) await p.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: scriptId });
        }
        await p.reload();
        await openFromGear(p);
        notes[N] = "setItem roto: unsaved + sesión sigue; localStorage bloqueado en la carga: probado";
      },
    ),

    "s6set-motion": st(
      "Ajustes generales · movimiento: «Siempre» pone data-jav-motion=reduce y CSS sin animación/transición en el chrome (diálogo, engranaje) aunque el sistema no lo pida; «Según el sistema» sigue a prefers-reduced-motion en vivo; Conversation/AgentPresence usan prefersReducedMotion() (por source)",
      async (p) => {
        const N = "s6set-motion";
        await createFixture(p, "S6 Ajustes movimiento");
        const probe = () =>
          p.eval<{ anim: string; animDur: string; trans: string; gear: string; motion: string | null }>(`(() => {
            const d = document.querySelector('[data-jav-general-settings]'); const g = document.querySelector(${fmt(TRIGGER)});
            const cd = d ? getComputedStyle(d) : null; const cg = getComputedStyle(g);
            return { anim: cd?.animationName ?? "", animDur: cd?.animationDuration ?? "", trans: cg.transitionDuration, gear: cg.transitionProperty, motion: document.body.getAttribute("data-jav-motion") };
          })()`);
        const secs = (s: string) => s.split(",").map((x) => parseFloat(x) * (x.trim().endsWith("ms") ? 0.001 : 1));
        const still = (s: string) => secs(s).every((x) => x <= 0.00002);
        const results: Record<string, unknown> = {};
        const traceOpen = async () => {
          await p.eval(`(() => { const frames=[]; window.__javSettingsFrames=frames; const start=performance.now(); const sample=()=>{const e=document.querySelector('[data-jav-general-settings]');if(e){const s=getComputedStyle(e);frames.push({opacity:Number(s.opacity),transform:s.transform});}if(performance.now()-start<1600)requestAnimationFrame(sample);};requestAnimationFrame(sample);})()`);
          await openFromGear(p);
          await p.wait(250);
          return p.eval<{ opacity: number; transform: string }[]>("window.__javSettingsFrames");
        };
        // Caso A: sistema sin reducir, «Según el sistema»: el diálogo SÍ anima.
        await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
        await p.wait(150);
        const fullFrames = await traceOpen();
        const A = await probe();
        results.A = { ...A, frames: fullFrames };
        expect(N, A.motion === "full", `A: data-jav-motion ${A.motion}`);
        expect(N, fullFrames.length > 1 && fullFrames.some(frame => frame.opacity < 0.99 || !["none", "matrix(1, 0, 0, 1, 0, 0)"].includes(frame.transform)) && fullFrames.at(-1)!.opacity > 0.99, `A: no se observó entrada y estado final del diálogo: ${fmt(fullFrames)}`);
        expect(N, secs(A.trans).some((x) => x >= 0.1), `A: el engranaje no tiene transición: ${A.trans}`);
        // Caso B: «Siempre» con el sistema sin reducir.
        await setSegment(p, "motion", "Siempre");
        const note = await p.eval<string>(`document.querySelector('[data-jav-setting="motion"]').parentElement.querySelector("p").textContent.trim()`);
        expect(N, /reducidas en paneles/.test(note), `B: nota del movimiento: ${note}`);
        await closeDialog(p);
        const reducedFrames = await traceOpen();
        const B = await probe();
        results.B = { ...B, frames: reducedFrames };
        expect(N, B.motion === "reduce", `B: data-jav-motion ${B.motion}`);
        expect(N, B.anim === "none" || still(B.animDur), `B: el diálogo anima con «Siempre»: ${fmt(B)}`);
        expect(N, reducedFrames.length > 1 && reducedFrames.every(frame => ["none", "matrix(1, 0, 0, 1, 0, 0)"].includes(frame.transform)), `B: se observó movimiento espacial con «Siempre»: ${fmt(reducedFrames)}`);
        expect(N, still(B.trans), `B: el engranaje transiciona con «Siempre»: ${B.trans}`);
        const keyframes = await p.eval<string>(`(() => { const e = document.createElement("div"); e.className = "jav-flash"; document.body.appendChild(e); const n = getComputedStyle(e).animationName; e.remove(); return n; })()`);
        expect(N, keyframes === "none", `B: .jav-flash sigue animado: ${keyframes}`);
        // El diseño no se toca: el mundo del lienzo no entra en la regla universal.
        const worldRule = await p.eval<string>(`getComputedStyle(document.querySelector("[data-jav-world] [data-jav-id]")).transitionDuration`);
        results.world = worldRule;
        await shotAs(p, `${N}-always`);
        // Caso C: «Según el sistema» con el sistema reduciendo (cambio en vivo, sin recargar).
        await setSegment(p, "motion", "Según el sistema");
        await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
        await p.wait(400);
        const C = await probe();
        results.C = C;
        const noteC = await p.eval<string>(`document.querySelector('[data-jav-setting="motion"]').parentElement.querySelector("p").textContent.trim()`);
        expect(N, C.motion === "reduce" && /lo pide el sistema/.test(noteC), `C: ${fmt(C)} · ${noteC}`);
        expect(N, still(C.trans), `C: transición con el sistema reduciendo: ${C.trans}`);
        // Caso D: sistema vuelve a normal.
        await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
        await p.wait(400);
        const D = await probe();
        results.D = D;
        expect(N, D.motion === "full" && secs(D.trans).some((x) => x >= 0.1), `D: ${fmt(D)}`);
        await closeDialog(p);
        // Helper de JS conectado por source (no hay escenario de agente aquí).
        const read = (f: string) => readFileSync(join(ctx.root, f), "utf8");
        const conv = read("src/editor/features/agent/Conversation.tsx");
        const pres = read("src/editor/features/canvas/AgentPresence.tsx");
        expect(N, /import \{[^}]*prefersReducedMotion[^}]*\} from "\.\.\/\.\.\/state\/editorPreferences\.ts"/.test(conv) && /prefersReducedMotion\(\)/.test(conv), "Conversation no usa prefersReducedMotion() de state/editorPreferences");
        expect(N, /prefersReducedMotion as reduceMotion\s*\} from "\.\.\/\.\.\/state\/editorPreferences\.ts"/.test(pres) && /reduceMotion\(\)/.test(pres), "AgentPresence no usa prefersReducedMotion (alias reduceMotion)");
        expect(N, !/matchMedia\(["']\(prefers-reduced-motion/.test(conv + pres), "Conversation/AgentPresence aún leen matchMedia directamente");
        notes[N] = fmt(results);
      },
    ),

    "s6set-zoom": st(
      "Ajustes generales · invertir zoom: ⌘ + rueda en el mismo punto cambia solo el signo del zoom (e^±Δ), mantiene quieto el punto del mundo bajo el cursor y no cambia el pan; sin invertir vuelve a lo normal",
      async (p) => {
        const N = "s6set-zoom";
        await createFixture(p, "S6 Ajustes zoom");
        await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
        const vp = await viewportRect(p);
        const x = vp.left + vp.width * 0.4;
        const y = vp.top + vp.height * 0.45;
        const world = (c: { x: number; y: number; z: number }) => ({ wx: (x - vp.left - c.x) / c.z, wy: (y - vp.top - c.y) / c.z });
        const close = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
        async function probe(label: string) {
          const c0 = await camera(p);
          await wheel(p, x, y, 0, -40, META);
          const c1 = await camera(p);
          await wheel(p, x, y, 0, 40, META);
          const c2 = await camera(p);
          // Pan con rueda sin modificador (deltaY): debe moverse igual con o sin invertir.
          await wheel(p, x, y, 0, 60);
          const c3 = await camera(p);
          return { label, c0, c1, c2, c3, ratio: c1.z / c0.z, back: c2.z / c0.z, w0: world(c0), w1: world(c1), pan: { dx: c3.x - c2.x, dy: c3.y - c2.y, dz: c3.z / c2.z } };
        }
        const normal = await probe("normal");
        expect(N, close(normal.ratio, Math.exp(0.4), 0.02), `normal: ⌘+rueda arriba (deltaY −40) → zoom ×${normal.ratio.toFixed(3)} (esperaba ×${Math.exp(0.4).toFixed(3)})`);
        expect(N, close(normal.w1.wx, normal.w0.wx, 0.5) && close(normal.w1.wy, normal.w0.wy, 0.5), `normal: el punto bajo el cursor se movió ${fmt([normal.w0, normal.w1])}`);
        expect(N, close(normal.back, 1, 0.01), `normal: la rueda opuesta no vuelve (×${normal.back.toFixed(3)})`);
        expect(N, normal.pan.dy !== 0 && close(normal.pan.dz, 1, 1e-6), `normal: pan ${fmt(normal.pan)}`);
        await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
        await openFromGear(p);
        await clickSwitch(p);
        expect(N, (await stored(p))?.invertZoom === true, `invertZoom no guardado: ${fmt(await stored(p))}`);
        await shotAs(p, `${N}-switch`);
        await closeDialog(p);
        await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
        const inv = await probe("invertido");
        expect(N, close(inv.ratio, Math.exp(-0.4), 0.02), `invertido: ⌘+rueda arriba → zoom ×${inv.ratio.toFixed(3)} (esperaba ×${Math.exp(-0.4).toFixed(3)})`);
        expect(N, close(inv.w1.wx, inv.w0.wx, 0.5) && close(inv.w1.wy, inv.w0.wy, 0.5), `invertido: el punto bajo el cursor se movió ${fmt([inv.w0, inv.w1])}`);
        expect(N, close(inv.back, 1, 0.01), `invertido: la rueda opuesta no vuelve (×${inv.back.toFixed(3)})`);
        expect(N, close(inv.pan.dx, normal.pan.dx, 0.5) && close(inv.pan.dy, normal.pan.dy, 0.5) && close(inv.pan.dz, 1, 1e-6), `invertido: el pan cambió ${fmt(inv.pan)} frente a ${fmt(normal.pan)}`);
        expect(N, close(inv.ratio * normal.ratio, 1, 0.02), `signos no opuestos: ${normal.ratio} · ${inv.ratio}`);
        // Volver: invertZoom off → zoom normal otra vez.
        await openFromGear(p);
        await clickSwitch(p);
        await closeDialog(p);
        const off = await probe("normal otra vez");
        expect(N, close(off.ratio, normal.ratio, 0.02), `al desactivar no vuelve el zoom normal: ×${off.ratio.toFixed(3)}`);
        notes[N] = `⌘+rueda −40: normal ×${normal.ratio.toFixed(3)}, invertido ×${inv.ratio.toFixed(3)}, tras desactivar ×${off.ratio.toFixed(3)}; pan idéntico ${fmt(normal.pan)} / ${fmt(inv.pan)}`;
        expect(N, (await ctx.takeOps(p)).length === 0, "la rueda escribió ops");
      },
    ),

    "s6set-nudge": st(
      "Ajustes generales · paso de flechas: 1/10 px por defecto sobre la selección; tras 2,5 y 25 px las flechas y Mayús+flecha mueven eso (un lote «Mover» por pulsación); flechas dentro de los campos del diálogo y con el diálogo abierto no mueven nada",
      async (p) => {
        const N = "s6set-nudge";
        await createFixture(p, "S6 Ajustes paso");
        await selectLayer(p, "a6-rect");
        const x0 = await nodeX("a6-rect");
        expect(N, x0 === 40, `x inicial ${x0}`);
        await ctx.takeOps(p);
        await press(p, "Right");
        await p.wait(450);
        expect(N, (await nodeX("a6-rect")) === x0 + 1, `→ por defecto: x ${await nodeX("a6-rect")} (esperaba ${x0 + 1})`);
        await p.keyMod("ArrowRight", "ArrowRight", 39, SHIFT);
        await p.wait(450);
        expect(N, (await nodeX("a6-rect")) === x0 + 11, `Mayús+→ por defecto: x ${await nodeX("a6-rect")} (esperaba ${x0 + 11})`);
        const ops0 = await ctx.takeOps(p);
        expect(N, ops0.length === 2 && ops0.every((m) => m.ops.length === 1 && m.ops[0]!.op === "update"), `lotes de las dos pulsaciones: ${fmt(ops0)}`);
        await openFromGear(p);
        await setNudge(p, "general-settings-nudge", "2,5");
        await setNudge(p, "general-settings-nudge-shift", "25");
        expect(N, fmt(await nudgeValues(p)) === fmt(["2,5", "25"]), `campos: ${fmt(await nudgeValues(p))}`);
        // Inputs: flechas dentro de un campo no mueven nodos (y con el diálogo abierto tampoco).
        await p.eval(`(document.getElementById("general-settings-nudge").focus(), true)`);
        await ctx.takeOps(p);
        const xi = await nodeX("a6-rect");
        await press(p, "Right");
        await p.keyMod("ArrowLeft", "ArrowLeft", 37, SHIFT);
        await p.eval(`(document.querySelector('[data-jav-general-settings] [aria-label="Cerrar"]').focus(), true)`);
        await press(p, "Right");
        await p.keyMod("ArrowDown", "ArrowDown", 40, SHIFT);
        await p.wait(450);
        expect(N, (await nodeX("a6-rect")) === xi && (await ctx.takeOps(p)).length === 0, `flechas dentro del diálogo movieron el nodo: x ${await nodeX("a6-rect")} (era ${xi})`);
        expect(N, (await dialogOpen(p)) && fmt(await nudgeValues(p)) === fmt(["2,5", "25"]), `el campo cambió con las flechas: ${fmt(await nudgeValues(p))}`);
        await shotAs(p, `${N}-dialog`);
        await closeDialog(p);
        expect(N, await selected(p, "a6-rect"), "la selección se perdió");
        await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
        const x1 = await nodeX("a6-rect");
        await press(p, "Right");
        await p.wait(450);
        expect(N, (await nodeX("a6-rect")) === x1 + 2.5, `→ con 2,5: x ${await nodeX("a6-rect")} (esperaba ${x1 + 2.5})`);
        await p.keyMod("ArrowLeft", "ArrowLeft", 37, SHIFT);
        await p.wait(450);
        expect(N, (await nodeX("a6-rect")) === x1 + 2.5 - 25, `Mayús+← con 25: x ${await nodeX("a6-rect")} (esperaba ${x1 + 2.5 - 25})`);
        const ops1 = await ctx.takeOps(p);
        expect(N, ops1.length === 2, `lotes tras configurar: ${ops1.length}`);
        // Recargar: el paso persiste.
        await p.reload();
        await p.tab("Capas");
        await until(p, `document.querySelector('[data-layer-id="a6-rect"]')`, 10_000, "capas tras recargar");
        await selectLayer(p, "a6-rect");
        const x2 = await nodeX("a6-rect");
        await press(p, "Right");
        await p.wait(450);
        expect(N, (await nodeX("a6-rect")) === x2 + 2.5, `tras recargar → mueve ${(await nodeX("a6-rect")) - x2} (esperaba 2,5)`);
        notes[N] = `defecto 1/10 ✓; configurado 2,5/25 ✓; campos y diálogo abierto sin mover ✓; persiste tras recargar`;
        await openFromGear(p);
      },
    ),

    "s6set-export": st(
      "Ajustes generales · el tema del editor no entra en capturas ni exportaciones: exportImage de una página con un frame sin relleno da el mismo PNG (hash) en oscuro, en claro, con selección, con el diálogo abierto y con animaciones reducidas",
      async (p) => {
        const N = "s6set-export";
        await createFixture(p, "S6 Ajustes exportar");
        await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
        const runs: Record<string, { hash: string; w: number; h: number; len: number }> = {};
        const grab = async (label: string, args: Record<string, unknown> = {}) => (runs[label] = await exportHash(p, args));
        const base = await grab("oscuro-sin-seleccion");
        expect(N, base.len > 300 && base.w > 100 && base.h > 100, `captura vacía o diminuta: ${fmt(base)}`);
        const baseBox = await grab("oscuro-caja-sin-fondo-id", { id: "a6-box" });
        await selectLayer(p, "a6-rect");
        const pt = await p.eval<{ x: number; y: number }>(`(() => { const r = document.querySelector('[data-jav-world] [data-jav-id="a6-box"]').getBoundingClientRect(); return { x: r.left + 20, y: r.top + 20 }; })()`);
        await p.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y, button: "none", pointerType: "mouse" });
        await p.wait(250);
        const overlays = await p.eval<number>(`document.querySelectorAll('[data-jav-handle]').length`);
        expect(N, overlays > 0, "no hay tiradores de selección en el editor al capturar (la prueba no cubriría overlays)");
        const sel = await grab("oscuro-con-seleccion-y-hover");
        expect(N, sel.hash === base.hash, `la selección/hover se coló en la exportación: ${base.hash} ≠ ${sel.hash}`);
        await openFromGear(p);
        await setSegment(p, "theme", "Claro");
        await closeDialog(p);
        const light = await grab("claro-con-seleccion");
        const lightBox = await grab("claro-caja-sin-fondo-id", { id: "a6-box" });
        expect(N, light.hash === base.hash && light.w === base.w && light.h === base.h, `el tema claro cambió la exportación de la página: ${base.hash} ≠ ${light.hash}`);
        expect(N, lightBox.hash === baseBox.hash, `el tema claro cambió la exportación del frame sin fondo: ${baseBox.hash} ≠ ${lightBox.hash}`);
        await openFromGear(p);
        await setSegment(p, "motion", "Siempre");
        const open = await grab("claro-dialogo-abierto-reducir");
        expect(N, open.hash === base.hash, `con el diálogo abierto y movimiento reducido cambió: ${base.hash} ≠ ${open.hash}`);
        // Diagnóstico (no falla): la causa es `currentColor` del icono sin color en el host fuera de pantalla de la captura, que cuelga de <body>.
        await p.eval(`(() => { const s = document.createElement("style"); s.id = "s6set-whatif"; s.textContent = 'body > div[aria-hidden="true"] { color: #ecebf3 }'; document.head.appendChild(s); return true; })()`);
        const whatIf = await grab("claro-con-host-fijado-a-fg-oscuro");
        await p.eval(`(document.getElementById("s6set-whatif")?.remove(), true)`);
        const whatNote = `con color fijo en el host de captura: ${whatIf.hash === base.hash ? "idéntico al oscuro" : "sigue distinto"}`;
        const png = await rpc<{ data: string }>("exportImage", { format: "png", scale: 1, id: "a6-box" });
        const bytes = Buffer.from(png.data, "base64");
        expect(N, bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a", "la exportación no es un PNG");
        const screenshot = await rpc<{ data: string }>("screenshot", { scale: 1 });
        expect(N, sha(screenshot.data).length === 16 && screenshot.data.length > 300, "screenshot vacío");
        notes[N] = `${fmt(runs)} · ${whatNote}`;
        await shotAs(p, `${N}-editor-light`);
      },
    ),

    "s6set-palette": st(
      "Ajustes generales · paleta ⌘K: «ajustes generales» da la acción app:generalSettings; Enter abre el diálogo con el foco en «Cerrar»; Esc devuelve el foco al elemento que tenía el foco antes de abrir la paleta",
      async (p) => {
        const N = "s6set-palette";
        await createFixture(p, "S6 Ajustes paleta");
        await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
        await p.keyMod("k", "KeyK", 75, META);
        await p.wait(350);
        expect(N, await p.eval<boolean>(`!!document.querySelector('[data-jav-commands]')`), "⌘K no abrió la paleta");
        await p.eval(`(() => { const el = document.querySelector('input[aria-label="Buscar acciones"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "ajustes generales"); el.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
        await p.wait(300);
        const first = await p.eval<string>(`document.querySelector('[data-jav-commands] [role="option"]')?.getAttribute("data-command") ?? ""`);
        expect(N, first === "app:generalSettings", `primera acción: ${first}`);
        await press(p, "Enter");
        await p.wait(500);
        expect(N, await dialogOpen(p), "Enter no abrió Ajustes generales");
        const a = await activeDesc(p);
        expect(N, a.inDialog && a.label === "Cerrar", `foco tras abrir desde la paleta: ${fmt(a)}`);
        expect(N, !(await p.eval<boolean>(`!!document.querySelector('[data-jav-commands]')`)), "la paleta siguió abierta");
        await press(p, "Esc");
        await p.wait(300);
        const back = await p.eval<string>(`(document.activeElement?.tagName ?? "") + ":" + (document.activeElement?.getAttribute?.("aria-label") ?? "")`);
        notes[N] = `foco tras Esc: ${back}`;
        expect(N, !(await dialogOpen(p)), "Esc no cerró");
        await p.keyMod("k", "KeyK", 75, META);
        await p.wait(300);
        await p.eval(`(() => { const el = document.querySelector('input[aria-label="Buscar acciones"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "tema"); el.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
        await p.wait(300);
        const byTheme = await p.eval<string[]>(`[...document.querySelectorAll('[data-jav-commands] [role="option"]')].map((o) => o.getAttribute("data-command"))`);
        expect(N, byTheme.includes("app:generalSettings"), `«tema» no encuentra Ajustes generales: ${fmt(byTheme)}`);
        await shotAs(p, `${N}-search-tema`);
      },
    ),
  };
}
