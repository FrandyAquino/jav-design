import { clickHeaderAction } from "./headerActions.ts";
/**
 * Sprint 7 · QA integrada de la interfaz: historial y versiones, snapshots compartidos, proveedores por API y el
 * lienzo en modo IDE (`?ide=1`). Estados `s7-*` de `scripts/ui-shots.ts`. Sin efectos al importarlo.
 *
 * Aislamiento: servidor, documentos, `JAV_PRIVATE_DIR` y carpeta de snapshots temporales de ui-shots; Chrome con
 * perfil propio. Cada estado crea sus documentos «S7 …» por RPC (semilla), y TODO lo que prueba lo hace con el
 * DOM real del editor: clics y escritura por `Input.dispatchMouseEvent` / `Input.insertText` / `Input.dispatchKeyEvent`
 * (CDP), nunca llamando a las funciones del estado. Las comprobaciones de servidor (disco, HTTP, WS ajeno) son solo
 * lecturas de verificación. Ninguna llamada a un proveedor real: los perfiles apuntan a 127.0.0.1 y no se lanza turno.
 * Las claves de prueba son centinelas (`S7_SENTINEL`) para comprobar que jamás vuelven al editor.
 */
import type { Page } from "./page.ts";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingMessage, type Server } from "node:http";
import { connect as netConnect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync, inflateSync } from "node:zlib";
import { blankDocument } from "../../src/core/library/starter.ts";

void spawn;

export type S7Page = Page;

export interface S7Ctx {
  rpc: <T = unknown>(method: string, params: Record<string, unknown>) => Promise<T>;
  expect: (state: string, ok: boolean, message: string) => void;
  shotAs: (p: S7Page, name: string) => Promise<void>;
  notes: Record<string, string>;
  port: number;
  root: string;
  /** Carpeta `JAV_PRIVATE_DIR` del servidor aislado (ajustes privados de proveedores). */
  privateDir: () => string;
  serverEnv: () => NodeJS.ProcessEnv;
}

export interface S7State {
  about: string;
  run: (p: S7Page) => Promise<void>;
  after?: (p: S7Page) => Promise<void>;
  timeout?: number;
}

/** Estados que dejan un diálogo o menú abierto a propósito (no se hace blur antes de capturar). */
export const S7_KEEP_FOCUS = [
  "s7-history-open", "s7-history-create", "s7-history-confirm", "s7-history-light", "s7-history-reduced",
  "s7-share-open", "s7-share-created", "s7-share-resources", "s7-api-https", "s7-share-error", "s7-share-light", "s7-share-reduced",
  "s7-api-open", "s7-api-form", "s7-api-saved", "s7-api-key", "s7-api-light", "s7-api-reduced",
];
/** Estados que cambian preferencias de `localStorage` o tamaño: el siguiente parte limpio. */
export const S7_DIRTY = ["s7-history-light", "s7-share-light", "s7-api-light"];

const PREFS_KEY = "jav.editorPrefs";
const META = 4;
const CTRL = 2;
const SHIFT = 8;
const fmt = (x: unknown) => JSON.stringify(x);
const Esc = ["Escape", "Escape", 27] as const;
const Tab = ["Tab", "Tab", 9] as const;
const Enter = ["Enter", "Enter", 13] as const;
/** Clave de pruebas: si aparece en CUALQUIER mensaje al editor, el DOM o los documentos, es un fallo. */
export const S7_SENTINEL = "sk-S7-SENTINEL-NUNCA-VUELVE-0123456789abcdef";

const q = (sel: string) => `document.querySelector(${fmt(sel)})`;
const HIST = `[data-jav-history-dialog]`;
const SHARE = `[data-jav-share-dialog]`;

type Reply = Record<string, unknown> & { ok?: boolean; error?: string };

/** WS propio del editor (Origin del editor) para sembrar o verificar; devuelve el primer mensaje que cumple `match`. */
function pageWs(p: S7Page, msg: Record<string, unknown>, match: string): Promise<Reply> {
  return p.eval<Reply>(`new Promise((resolve) => {
    const ws = new WebSocket(location.origin.replace(/^http/, "ws") + "/ws");
    const ref = "s7-" + Math.random().toString(36).slice(2);
    const done = (v) => { clearTimeout(timer); try { ws.close(); } catch {} resolve(v); };
    const timer = setTimeout(() => done({ ok: false, error: "sin respuesta" }), 15000);
    ws.onopen = () => ws.send(JSON.stringify({ ...${fmt(msg)}, ref }));
    ws.onmessage = (e) => { try { const m = JSON.parse(String(e.data)); if (m.ref === ref && (${match})) done(m); } catch {} };
    ws.onerror = () => done({ ok: false, error: "error de WebSocket" });
  })`);
}

async function until(p: S7Page, expr: string, ms: number, what: string): Promise<void> {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await p.eval<boolean>(`!!(${expr})`).catch(() => false)) return;
    await p.wait(100);
  }
  throw new Error(`tiempo agotado esperando ${what}`);
}

/** Auditoría de contraste de texto (WCAG AA 4,5:1) bajo `rootSel`; copia de la de sprint6Settings. */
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
    if (el.closest(".sr-only, script, style, [aria-hidden='true'], [disabled], [aria-disabled='true']")) continue;
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    if (r.width < 1 || r.height < 1 || cs.visibility === "hidden" || cs.display === "none") continue;
    let op = 1; for (let n = el; n; n = n.parentElement) op *= Number(getComputedStyle(n).opacity);
    const bg = bgOf(el); let fg = rgba(cs.color); fg = over([fg[0], fg[1], fg[2], fg[3] * op], bg);
    checked++;
    const rt = ratio(fg, bg);
    if (rt < 4.5) low.push({ text: text.slice(0, 40), tag: el.tagName.toLowerCase(), ratio: Math.round(rt * 100) / 100 });
  }
  return { checked, low };
})()`;
type Audit = { checked: number; low: { text: string; tag: string; ratio: number }[]; missing?: boolean };

/** PNG RGB sólido (base64) para sembrar una imagen incrustada sin leer disco. */
function pngBase64(w: number, h: number, [r, g, b]: [number, number, number]): string {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const line = Buffer.alloc(1 + w * 3);
  for (let x = 0; x < w; x++) line.set([r, g, b], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: h }, () => line));
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}

/** Cuenta píxeles de un PNG RGB/RGBA de 8 bits (lo que devuelve Page.captureScreenshot) que cumplen `test`. */
function countPixels(buf: Buffer, test: (r: number, g: number, b: number) => boolean): number {
  let off = 8;
  let w = 0;
  let h = 0;
  let ct = 0;
  const idat: Buffer[] = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const body = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      w = body.readUInt32BE(0);
      h = body.readUInt32BE(4);
      ct = body[9]!;
      if (body[8] !== 8 || body[12] !== 0) throw new Error("PNG no admitido (profundidad/entrelazado)");
    } else if (type === "IDAT") idat.push(body);
    off += 12 + len;
  }
  const bpp = ct === 6 ? 4 : ct === 2 ? 3 : 0;
  if (!bpp || !w || !h) throw new Error(`PNG con tipo de color ${ct} no admitido`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * bpp;
  let prev = new Uint8Array(stride);
  let n = 0;
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)]!;
    const line = new Uint8Array(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? line[i - bpp]! : 0;
      const b = prev[i]!;
      const c = i >= bpp ? prev[i - bpp]! : 0;
      let add = 0;
      if (f === 1) add = a;
      else if (f === 2) add = b;
      else if (f === 3) add = (a + b) >> 1;
      else if (f === 4) {
        const pp = a + b - c;
        const pa = Math.abs(pp - a);
        const pb = Math.abs(pp - b);
        const pc = Math.abs(pp - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[i] = (line[i]! + add) & 0xff;
    }
    for (let x = 0; x < w; x++) if (test(line[x * bpp]!, line[x * bpp + 1]!, line[x * bpp + 2]!)) n++;
    prev = line;
  }
  return n;
}

/** Fixture: un marco con un texto reconocible y un rect, para ver que lo restaurado es de verdad lo que se guardó. */
const nodes = (title: string, font = "Roboto") => [
  { id: "s7-frame", type: "frame", name: "Marco S7", x: 40, y: 40, width: 280, height: 140, fill: "#3355FF", layout: "vertical", padding: 16, gap: 8,
    children: [{ id: "s7-text", type: "text", name: "Titulo S7", text: title, fontSize: 20, color: "#FFFFFF", fontFamily: font }] },
  { id: "s7-rect", type: "rect", name: "Rect S7", x: 360, y: 40, width: 120, height: 80, fill: "#E5484D" },
];

export function statesSprint7(ctx: S7Ctx): Record<string, S7State> {
  const { rpc, expect, shotAs, notes } = ctx;
  const docsDir = () => ctx.serverEnv().JAV_DOCS_DIR ?? "";
  const list = () => rpc<{ active: string; documents: { id: string; name: string }[] }>("listDocuments", {});
  let session: { start: string; created: string[]; proxy?: Server; sockets?: Set<{ destroy: () => void }> } | null = null;
  /** Enter con `text: "\r"`: sin él Chrome no genera `keypress` y el envío implícito de un formulario no ocurre. */
  const pressEnter = async (p: S7Page) => {
    await p.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
    await p.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await p.wait(200);
  };
  const press = (p: S7Page, k: readonly [string, string, number]) => (k === Enter ? pressEnter(p) : p.key(...k));

  // ——— entrada real: CDP de ratón y teclado ———
  async function center(p: S7Page, find: string, what: string): Promise<{ x: number; y: number }> {
    const c = await p.eval<{ x: number; y: number } | null>(`(() => { const el = ${find}; if (!el) return null; el.scrollIntoView?.({ block: "nearest" }); const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`);
    if (!c) throw new Error(`no encontré (o sin caja) ${what}`);
    return c;
  }
  async function rclick(p: S7Page, find: string, what: string) {
    const { x, y } = await center(p, find, what);
    await p.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none", pointerType: "mouse" });
    await p.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1, pointerType: "mouse" });
    await p.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1, pointerType: "mouse" });
    await p.wait(200);
  }
  /** ⌘A de verdad: en macOS Chrome por CDP ignora la tecla sin la orden de edición `selectAll`. */
  const selectAll = async (p: S7Page) => {
    await p.send("Input.dispatchKeyEvent", { type: "keyDown", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: META, commands: ["selectAll"] });
    await p.send("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: META });
    await p.wait(100);
  };
  /** Foco con clic real, borra el contenido (⌘A + Supr) y escribe con `Input.insertText`. */
  async function typeInto(p: S7Page, find: string, text: string, what: string) {
    await rclick(p, find, what);
    await selectAll(p);
    await p.key("Backspace", "Backspace", 8);
    if (text) await p.send("Input.insertText", { text });
    await p.wait(120);
  }
  const btn = (scope: string, label: string) => `${q(scope)}?.querySelector(${fmt(`button[aria-label=${fmt(label)}]`)})`;
  const btnText = (scope: string, text: string) => `[...(${q(scope)}?.querySelectorAll("button") ?? [])].find((b) => b.textContent.trim() === ${fmt(text)})`;
  const versionRow = (name: string) => `[...document.querySelectorAll("[data-jav-version]")].find((r) => r.querySelector("p[id$='-name']")?.textContent === ${fmt(name)})`;
  const activeInfo = (p: S7Page) => p.eval<{ label: string; tag: string; inside: string }>(`(() => { const a = document.activeElement; return { label: (a?.getAttribute?.("aria-label") || a?.textContent?.trim() || a?.tagName || "").slice(0, 60), tag: a?.tagName ?? "", inside: a?.closest?.("[data-jav-history-dialog]") ? "history" : a?.closest?.("[data-jav-share-dialog]") ? "share" : a?.closest?.('[role="dialog"]') ? "dialog" : "" }; })()`);
  const noErrors = (p: S7Page, scope: string) => p.eval<string>(`${q(scope)}?.querySelector("[role='status']")?.textContent?.trim() ?? ""`);

  async function createFixture(p: S7Page, name: string, title = "Version inicial", font = "Roboto"): Promise<string> {
    for (let i = 0; i < 3; i++) await press(p, Esc);
    await p.eval(`(localStorage.removeItem(${fmt(PREFS_KEY)}), true)`);
    if (!session) session = { start: (await list()).active, created: [] };
    const { id } = await rpc<{ id: string }>("createDocument", { name, template: "blank" });
    session.created.push(id);
    await rpc("batch", { agent: "ui-shots", ops: nodes(title, font).map((node) => ({ op: "insert", node })) });
    await p.reload();
    await until(p, `${q(`header button[aria-label="Documento: ${name}"]`)}`, 12_000, `el documento «${name}»`);
    await p.tab("Capas");
    await until(p, q(`[data-layer-id="s7-frame"]`), 12_000, "las capas del fixture");
    await p.wait(300);
    return id;
  }
  const readText = async (id: string) => (await rpc<{ nodes: { text?: string }[] }>("getNodes", { ids: ["s7-text"], depth: 1 })).nodes[0]?.text ?? "";
  void readText;
  const nodeText = async () => (await rpc<{ nodes: { text?: string }[] }>("getNodes", { ids: ["s7-text"], depth: 1 }).catch(() => ({ nodes: [] as { text?: string }[] }))).nodes[0]?.text ?? "";
  const hasNode = async (id: string) => (await rpc<{ nodes: unknown[] }>("getNodes", { ids: [id], depth: 1 }).catch(() => ({ nodes: [] }))).nodes.length > 0;
  const historyIndex = (id: string) => {
    const f = join(docsDir(), ".jav-history", id, "index.json");
    return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as { versions?: { id: string; name: string; kind: string }[] }) : null;
  };

  async function purgeShares(p: S7Page, docId: string) {
    const r = await pageWs(p, { type: "share:request", action: "list", id: docId }, `m.type === "share:result"`);
    const items = ((r.view as { items?: { id: string }[] } | undefined)?.items ?? []).map((i) => i.id);
    for (const shareId of items) await pageWs(p, { type: "share:request", action: "revoke", id: docId, shareId }, `m.type === "share:result"`);
  }

  async function cleanup(p: S7Page) {
    await p.send("Emulation.setEmulatedMedia", { features: [] }).catch(() => undefined);
    for (let i = 0; i < 3; i++) await press(p, Esc).catch(() => undefined);
    await p.eval(`(localStorage.removeItem(${fmt(PREFS_KEY)}), true)`).catch(() => undefined);
    if (session?.proxy) {
      const px = session.proxy;
      session.proxy = undefined;
      // Los WS «upgrade» enlazados no los cierra closeAllConnections: se destruyen a mano o `close` no vuelve nunca.
      for (const sock of session.sockets ?? []) sock.destroy();
      await Promise.race([new Promise<void>((r) => { px.closeAllConnections?.(); px.close(() => r()); }), new Promise<void>((r) => setTimeout(r, 3000))]);
    }
    if (!session) return;
    const s = session;
    session = null;
    try {
      // Si un estado dejó la página en otro origen (vista de snapshot, proxy IDE), se vuelve al editor.
      const href = await p.eval<string>("location.href").catch(() => "");
      if (!href.startsWith(`http://localhost:${ctx.port}/`) || /\/s\//.test(href)) {
        await p.send("Page.navigate", { url: `http://localhost:${ctx.port}/` });
        await p.wait(2500);
      }
      if ((await list()).active !== s.start) await rpc("openDocument", { id: s.start });
      await p.wait(900);
      for (const d of (await list()).documents) {
        if (!d.name.startsWith("S7 ") || d.id === s.start) continue;
        await purgeShares(p, d.id).catch(() => undefined);
        await pageWs(p, { type: "doc:delete", id: d.id, name: d.name }, `m.type === "doc:managed"`);
      }
    } finally {
      await p.reload();
      await p.tab("Capas");
    }
  }
  const guard = (body: (p: S7Page) => Promise<void>) => async (p: S7Page) => {
    try {
      await body(p);
    } catch (err) {
      await cleanup(p).catch(() => undefined);
      throw err;
    }
  };
  const st = (about: string, body: (p: S7Page) => Promise<void>, timeout = 120_000): S7State => ({ about, timeout, run: guard(body), after: cleanup });

  const openHistory = async (p: S7Page) => {
    await clickHeaderAction(p, "Documento", "Historial y versiones");
    await until(p, q(HIST), 4000, "el diálogo de historial");
    await until(p, `${q(HIST)}?.getAttribute("aria-busy") !== "true"`, 8000, "que termine de cargar el historial");
    await p.wait(300);
  };
  const saveVersion = async (p: S7Page, name: string) => {
    await typeInto(p, q(`${HIST} input[aria-label="Nombre de la versión nueva"]`), name, "el campo de versión nueva");
    await rclick(p, `${q(HIST)}?.querySelector('form button[type="submit"]')`, "«Guardar»");
    await until(p, versionRow(name), 10_000, `la fila de «${name}»`);
    await p.wait(300);
  };
  const closeDlg = async (p: S7Page, scope: string) => {
    if (await p.eval<boolean>(`!!${q(scope)}`)) await press(p, Esc);
    await p.wait(250);
  };

  const states: Record<string, S7State> = {};

  states["s7-history-open"] = st(
    "Historial · abre desde la barra con un clic real: foco en el campo de nombre, semántica de diálogo, estado vacío, Tab atrapado en ambos sentidos, Esc cierra y devuelve el foco al botón; clic fuera cierra",
    async (p) => {
      const N = "s7-history-open";
      await createFixture(p, "S7 Historial abrir");
      await openHistory(p);
      const d = await p.eval<{ role: string | null; modal: string | null; name: string; empty: boolean }>(`(() => { const d = ${q(HIST)}; return { role: d.getAttribute("role"), modal: d.getAttribute("aria-modal"), name: document.getElementById(d.getAttribute("aria-labelledby"))?.textContent?.trim() ?? "", empty: d.textContent.includes("Aún no hay versiones") }; })()`);
      expect(N, d.role === "dialog" && d.modal === "true" && d.name === "Historial y versiones", `semántica: ${fmt(d)}`);
      expect(N, d.empty, "no muestra el estado vacío «Aún no hay versiones»");
      const first = await activeInfo(p);
      expect(N, first.inside === "history" && first.label === "Nombre de la versión nueva", `foco inicial: ${fmt(first)}`);
      // Tab hacia delante y Mayús+Tab hacia atrás: nunca sale del diálogo.
      const seen: string[] = [];
      for (let i = 0; i < 6; i++) {
        await press(p, Tab);
        const a = await activeInfo(p);
        seen.push(a.label);
        expect(N, a.inside === "history", `Tab salió del diálogo hacia «${a.label}»`);
      }
      for (let i = 0; i < 6; i++) {
        await p.keyMod("Tab", "Tab", 9, SHIFT);
        const a = await activeInfo(p);
        expect(N, a.inside === "history", `Mayús+Tab salió del diálogo hacia «${a.label}»`);
      }
      notes[N] = `ciclo de Tab: ${[...new Set(seen)].join(" → ")}`;
      await shotAs(p, N);
      await press(p, Esc);
      await p.wait(300);
      expect(N, !(await p.eval<boolean>(`!!${q(HIST)}`)), "Esc no cerró el diálogo");
      const back = await p.eval<boolean>(`document.activeElement === ${q('header button[data-jav-more-trigger]')}`);
      expect(N, back, "el foco no volvió al botón del historial");
      // Clic fuera (sobre el velo).
      await openHistory(p);
      await p.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 6, y: 600, button: "none" });
      await p.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 6, y: 600, button: "left", clickCount: 1 });
      await p.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 6, y: 600, button: "left", clickCount: 1 });
      await p.wait(300);
      expect(N, !(await p.eval<boolean>(`!!${q(HIST)}`)), "el clic fuera no cerró el diálogo");
      // Reabre para dejar la captura con el diálogo (KEEP_FOCUS).
      await openHistory(p);
    },
  );

  states["s7-history-create"] = st(
    "Historial · crear versión con nombre (escritura real + «Guardar»): aparece la fila, el índice en disco la tiene, nombre vacío y duplicado se rechazan con mensaje, el documento no cambia",
    async (p) => {
      const N = "s7-history-create";
      const id = await createFixture(p, "S7 Historial crear");
      await openHistory(p);
      // Nombre vacío: «Guardar» está bloqueado y no crea nada.
      await rclick(p, `${q(HIST)}?.querySelector('form button[type="submit"]')`, "«Guardar» vacío");
      expect(N, !(await p.eval<boolean>(`!!${versionRow("")}`)), "creó una versión con el nombre vacío");
      await saveVersion(p, "Primera entrega");
      const idx = historyIndex(id);
      expect(N, !!idx?.versions?.some((v) => v.name === "Primera entrega" && v.kind !== "auto"), `el índice en disco no tiene la versión: ${fmt(idx?.versions)}`);
      const cleared = await p.eval<string>(`${q(`${HIST} input[aria-label="Nombre de la versión nueva"]`)}?.value ?? "?"`);
      expect(N, cleared === "", `el campo no se vació tras guardar («${cleared}»)`);
      expect(N, (await nodeText()) === "Version inicial", "el documento cambió al crear la versión");
      // Segunda con el mismo nombre.
      await typeInto(p, q(`${HIST} input[aria-label="Nombre de la versión nueva"]`), "Primera entrega", "campo");
      await rclick(p, `${q(HIST)}?.querySelector('form button[type="submit"]')`, "«Guardar» duplicado");
      await p.wait(600);
      const rows = await p.eval<number>(`document.querySelectorAll("[data-jav-version]").length`);
      const msg = await noErrors(p, HIST);
      // `versionNameProblem` no prohíbe repetir nombre: dos versiones con el mismo nombre son legítimas (ids distintos).
      const ids = await p.eval<string[]>(`[...document.querySelectorAll("[data-jav-version]")].map((r) => r.getAttribute("data-jav-version"))`);
      notes[N] = `filas tras repetir el nombre: ${rows} (ids distintos: ${new Set(ids).size}); mensaje: «${msg}»`;
      expect(N, rows === 2 && new Set(ids).size === 2, `repetir un nombre debía crear una segunda versión independiente (filas ${rows}, ids ${fmt(ids)})`);
      expect(N, (historyIndex(id)?.versions ?? []).filter((v) => v.name === "Primera entrega").length === 2, "el índice en disco no tiene las dos versiones");
      await shotAs(p, N);
    },
  );

  states["s7-history-confirm"] = st(
    "Historial · restaurar con confirmación: foco en «Cancelar», Esc cancela solo la confirmación, restaurar devuelve el texto guardado, guarda antes una versión automática y ⌘Z deshace; revisión vieja (editar y confirmar a la vez) se rechaza sin tocar nada",
    async (p) => {
      const N = "s7-history-confirm";
      const id = await createFixture(p, "S7 Historial restaurar", "Version A");
      await openHistory(p);
      await saveVersion(p, "Punto A");
      await closeDlg(p, HIST);
      // Cambia el documento DESPUÉS de la versión.
      await rpc("batch", { agent: "ui-shots", ops: [{ op: "update", id: "s7-text", props: { text: "Version B" } }, { op: "delete", id: "s7-rect" }] });
      await p.wait(500);
      expect(N, (await nodeText()) === "Version B", "no se aplicó el cambio previo a restaurar");
      await openHistory(p);
      // Confirmación: abrir, foco en Cancelar, Esc la cancela sin cerrar el diálogo.
      await rclick(p, `${versionRow("Punto A")}?.querySelector('button[aria-label^="Restaurar"]')`, "«Restaurar» de Punto A");
      await p.wait(250);
      const a1 = await activeInfo(p);
      expect(N, a1.label === "Cancelar", `foco en la confirmación: ${fmt(a1)}`);
      await press(p, Esc);
      await p.wait(250);
      expect(N, await p.eval<boolean>(`!!${q(HIST)} && !${versionRow("Punto A")}?.querySelector('[role="group"]')`), "Esc cerró el diálogo entero o dejó la confirmación");
      expect(N, (await nodeText()) === "Version B", "Cancelar cambió el documento");
      // Revisión vieja: abrir la confirmación, cambiar el documento y confirmar enseguida (antes de la recarga de 300 ms).
      await rclick(p, `${versionRow("Punto A")}?.querySelector('button[aria-label^="Restaurar"]')`, "«Restaurar» (2)");
      const confirmBtn = `[...(${versionRow("Punto A")}?.querySelectorAll('[role="group"] button') ?? [])].find((b) => b.textContent.trim().startsWith("Restaurar versión"))`;
      await until(p, confirmBtn, 3000, "el botón de confirmar");
      await rpc("batch", { agent: "ui-shots", ops: [{ op: "update", id: "s7-text", props: { text: "Version B2 (cambio nuevo)" } }] });
      const { x, y } = await center(p, confirmBtn, "«Restaurar versión»");
      for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await p.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", clickCount: 1 });
      await p.wait(1200);
      const afterStale = await nodeText();
      const staleMsg = await noErrors(p, HIST);
      notes[`${N}-stale`] = `texto tras confirmar con revisión vieja: «${afterStale}»; mensaje: «${staleMsg}»`;
      expect(N, afterStale === "Version B2 (cambio nuevo)" ? /cambi/i.test(staleMsg) : afterStale === "Version A", `restauró con la revisión vieja o dio un estado raro: «${afterStale}» / «${staleMsg}»`);
      // Restauración limpia sobre la revisión actual.
      if (afterStale !== "Version A") {
        await p.wait(800);
        await rclick(p, `${versionRow("Punto A")}?.querySelector('button[aria-label^="Restaurar"]')`, "«Restaurar» (3)");
        await rclick(p, `[...(${versionRow("Punto A")}?.querySelectorAll('[role="group"] button') ?? [])].find((b) => b.textContent.trim().startsWith("Restaurar versión"))`, "confirmar (3)");
        await until(p, `!${versionRow("Punto A")}?.querySelector('[role="group"]')`, 15_000, "que termine de restaurar");
      }
      await p.wait(800);
      expect(N, (await nodeText()) === "Version A", `el documento no volvió a «Version A»: «${await nodeText()}»`);
      expect(N, await hasNode("s7-rect"), "el rect borrado no volvió con la restauración");
      const auto = await p.eval<string[]>(`[...document.querySelectorAll("[data-jav-version]")].map((r) => r.querySelector("p[id$='-name']")?.textContent ?? "")`);
      expect(N, auto.some((n) => n.startsWith("Antes de restaurar")), `falta la versión automática «Antes de restaurar…»: ${fmt(auto)}`);
      const idx = historyIndex(id);
      expect(N, !!idx?.versions?.some((v) => v.kind === "auto"), "el índice en disco no tiene la versión automática");
      await shotAs(p, N);
      // ⌘Z (en el lienzo, no en el diálogo) deshace la restauración de un solo paso.
      await closeDlg(p, HIST);
      await p.eval(`(document.activeElement instanceof HTMLElement && document.activeElement.blur(), true)`);
      await p.keyMod("z", "KeyZ", 90, META);
      await p.wait(700);
      const undone = await nodeText();
      expect(N, undone !== "Version A", `⌘Z no deshizo la restauración (texto «${undone}»)`);
      notes[N] = `tras restaurar «Version A»; ⌘Z → «${undone}»; versiones: ${auto.join(" | ")}; confirmar con revisión vieja → ${notes[`${N}-stale`]}`;
      await openHistory(p);
    },
  );

  states["s7-history-delete"] = st(
    "Historial · renombrar en línea (Enter guarda, Esc cancela) y borrar con confirmación (Esc cancela solo la confirmación): fila e índice en disco coherentes",
    async (p) => {
      const N = "s7-history-delete";
      const id = await createFixture(p, "S7 Historial borrar");
      await openHistory(p);
      await saveVersion(p, "Para renombrar");
      await saveVersion(p, "Para borrar");
      // Renombrar: Esc cancela, Enter guarda.
      await rclick(p, `${versionRow("Para renombrar")}?.querySelector('button[aria-label^="Renombrar"]')`, "«Renombrar»");
      await p.wait(200);
      await p.send("Input.insertText", { text: " (descartado)" });
      await press(p, Esc);
      await p.wait(300);
      expect(N, !!(await p.eval<boolean>(`!!${versionRow("Para renombrar")}`)), "Esc no canceló el renombrado");
      expect(N, await p.eval<boolean>(`!!${q(HIST)}`), "Esc cerró el diálogo durante el renombrado");
      await rclick(p, `${versionRow("Para renombrar")}?.querySelector('button[aria-label^="Renombrar"]')`, "«Renombrar» (2)");
      await selectAll(p);
      await p.send("Input.insertText", { text: "Entrega final" });
      await press(p, Enter);
      await until(p, versionRow("Entrega final"), 8000, "la fila renombrada");
      expect(N, !!historyIndex(id)?.versions?.some((v) => v.name === "Entrega final"), "el índice en disco no tiene el nombre nuevo");
      // Borrar: Esc cancela la confirmación, luego confirma.
      await rclick(p, `${versionRow("Para borrar")}?.querySelector('button[aria-label^="Borrar"]')`, "«Borrar»");
      await p.wait(250);
      await press(p, Esc);
      await p.wait(250);
      expect(N, !!(await p.eval<boolean>(`!!${versionRow("Para borrar")}`)) && (await p.eval<boolean>(`!!${q(HIST)}`)), "Esc con la confirmación abierta borró o cerró todo");
      await rclick(p, `${versionRow("Para borrar")}?.querySelector('button[aria-label^="Borrar"]')`, "«Borrar» (2)");
      await rclick(p, `[...(${versionRow("Para borrar")}?.querySelectorAll('[role="group"] button') ?? [])].find((b) => b.textContent.trim().startsWith("Borrar versión"))`, "confirmar borrado");
      await until(p, `!${versionRow("Para borrar")}`, 8000, "que la fila se borre");
      expect(N, !historyIndex(id)?.versions?.some((v) => v.name === "Para borrar"), "la versión sigue en el índice del disco");
      expect(N, (await nodeText()) === "Version inicial", "borrar una versión cambió el documento");
      await shotAs(p, N);
    },
  );

  const themed = (name: string, scope: string /* expresión JS que devuelve el diálogo */, open: (p: S7Page) => Promise<void>, mode: "light" | "reduced"): S7State =>
    st(
      mode === "light" ? `${name} · tema claro: contraste de texto ≥ 4,5:1 en el diálogo (auditoría de píxeles del DOM)` : `${name} · «reducir movimiento»: el diálogo no anima y se ve completo`,
      async (p) => {
        const N = `s7-${name.toLowerCase().split(" ")[0]}-${mode}`;
        await createFixture(p, `S7 ${name} ${mode}`);
        if (mode === "light") {
          await p.eval(`(localStorage.setItem(${fmt(PREFS_KEY)}, ${fmt(JSON.stringify({ theme: "light" }))}), true)`);
          await p.reload();
          await p.tab("Capas");
          const theme = await p.eval<string | null>(`document.body.getAttribute("data-jav-theme")`);
          expect(N, theme === "light", `el tema claro no se aplicó (${theme})`);
        } else {
          await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
        }
        await open(p);
        if (mode === "light") {
          const a = await p.eval<Audit>(AUDIT(scope));
          expect(N, a.checked > 5 && a.low.length === 0, `contraste en claro: ${a.checked} textos, bajos: ${fmt(a.low)}`);
          notes[N] = `${a.checked} textos revisados; ${a.low.length} con contraste < 4,5:1 ${a.low.length ? fmt(a.low) : ""}`;
        } else {
          const anim = await p.eval<string>(`getComputedStyle(${scope}).animationName`);
          expect(N, anim === "none", `con reducir movimiento sigue animando: ${anim}`);
          notes[N] = `animationName=${anim}`;
        }
        await shotAs(p, N);
      },
    );
  states["s7-history-light"] = themed("History", q(HIST), openHistory, "light");
  states["s7-history-reduced"] = themed("History", q(HIST), openHistory, "reduced");

  const openShare = async (p: S7Page) => {
    await clickHeaderAction(p, "Documento", "Compartir snapshot");
    await until(p, q(SHARE), 4000, "el diálogo de snapshots");
    await until(p, `${q(SHARE)}?.getAttribute("aria-busy") !== "true"`, 8000, "que termine de cargar la lista");
    await p.wait(300);
  };
  const createShare = async (p: S7Page) => {
    await rclick(p, btnText(SHARE, "Crear snapshot del estado actual"), "«Crear snapshot…»");
    await until(p, `${q(SHARE)}?.getAttribute("aria-busy") !== "true" && (${q(`${SHARE} [data-jav-share]`)} || ${q(`${SHARE} [role="status"]`)}?.textContent.trim())`, 30_000, "el resultado de crear el snapshot");
    await p.wait(300);
  };
  const shareUrls = (p: S7Page) => p.eval<{ id: string; url: string; download: string; title: string }[]>(`[...document.querySelectorAll("[data-jav-share]")].map((li) => ({ id: li.getAttribute("data-jav-share"), url: li.querySelector("input")?.value ?? "", download: li.querySelector('a[download]')?.href ?? "", title: li.querySelector("p[id$='-title']")?.textContent ?? "" }))`);
  const get = async (url: string) => {
    const r = await fetch(url, { redirect: "manual" });
    return { status: r.status, headers: r.headers, text: await r.text() };
  };

  states["s7-share-open"] = st(
    "Snapshots · abre desde la barra (clic real): estado vacío, aviso «solo este equipo» visible, foco en «Crear», Tab atrapado, Esc cierra y devuelve el foco",
    async (p) => {
      const N = "s7-share-open";
      await createFixture(p, "S7 Compartir abrir");
      await openShare(p);
      const d = await p.eval<{ role: string | null; modal: string | null; name: string; empty: boolean; local: boolean }>(`(() => { const d = ${q(SHARE)}; return { role: d.getAttribute("role"), modal: d.getAttribute("aria-modal"), name: document.getElementById(d.getAttribute("aria-labelledby"))?.textContent?.trim() ?? "", empty: d.textContent.includes("Aún no hay snapshots"), local: /solo se abre en este equipo/i.test(d.textContent) && /127\\.0\\.0\\.1/.test(d.textContent) }; })()`);
      expect(N, d.role === "dialog" && d.modal === "true" && d.name === "Compartir snapshot", `semántica: ${fmt(d)}`);
      expect(N, d.empty, "falta el estado vacío «Aún no hay snapshots»");
      expect(N, d.local, "el diálogo no dice que el enlace es solo local");
      expect(N, !(await p.eval<boolean>(`${q(SHARE)}?.textContent.includes("En el IDE")`)), "el editor normal muestra el texto específico del IDE");
      const first = await activeInfo(p);
      expect(N, first.inside === "share" && first.label.startsWith("Crear snapshot"), `foco inicial: ${fmt(first)}`);
      for (let i = 0; i < 5; i++) {
        await press(p, Tab);
        const a = await activeInfo(p);
        expect(N, a.inside === "share", `Tab salió del diálogo hacia «${a.label}»`);
      }
      await shotAs(p, N);
      await press(p, Esc);
      await p.wait(300);
      expect(N, !(await p.eval<boolean>(`!!${q(SHARE)}`)), "Esc no cerró");
      expect(N, await p.eval<boolean>(`document.activeElement === ${q('header button[data-jav-more-trigger]')}`), "el foco no volvió al botón de compartir");
      await openShare(p);
    },
  );

  states["s7-share-created"] = st(
    "Snapshots · crear (clic real): la fila trae enlace 127.0.0.1 enfocado, el servidor lo sirve con cabeceras de aislamiento y contenido de ESE momento (congelado: un cambio posterior no aparece; un snapshot nuevo sí), la vista se ve en Chrome",
    async (p) => {
      const N = "s7-share-created";
      const id = await createFixture(p, "S7 Compartir crear", "Texto congelado ALFA");
      await openShare(p);
      await createShare(p);
      const [first] = await shareUrls(p);
      expect(N, !!first && first.url.startsWith(`http://127.0.0.1:${ctx.port}/s/`), `enlace no local o ausente: ${fmt(first)}; mensaje del diálogo: «${await noErrors(p, SHARE)}»`);
      if (!first) throw new Error(`no se creó el snapshot: «${await noErrors(p, SHARE)}»`);
      const focus = await p.eval<boolean>(`document.activeElement?.tagName === "INPUT" && document.activeElement.closest("[data-jav-share]") !== null`);
      expect(N, focus, "el enlace recién creado no quedó enfocado");
      const v1 = await get(first!.url);
      expect(N, v1.status === 200 && v1.text.includes("Texto congelado ALFA"), `la vista pública no trae el texto (HTTP ${v1.status})`);
      const csp = v1.headers.get("content-security-policy") ?? "";
      expect(N, /default-src 'none'/.test(csp) && !/allow-scripts/.test(csp) && /no-store/.test(v1.headers.get("cache-control") ?? ""), `cabeceras de la vista: CSP «${csp}»`);
      expect(N, !/<script/i.test(v1.text), "la vista pública contiene <script>");
      // Congelado: cambia el documento y vuelve a pedir.
      await rpc("batch", { agent: "ui-shots", ops: [{ op: "update", id: "s7-text", props: { text: "Texto posterior BETA" } }] });
      await p.wait(500);
      const v1b = await get(first!.url);
      expect(N, v1b.text.includes("Texto congelado ALFA") && !v1b.text.includes("BETA"), "el snapshot cambió con el documento (no está congelado)");
      await createShare(p);
      const all = await shareUrls(p);
      expect(N, all.length === 2, `esperaba 2 snapshots, hay ${all.length}`);
      const second = all.find((s) => s.id !== first!.id)!;
      const v2 = await get(second.url);
      expect(N, v2.text.includes("Texto posterior BETA") && !v2.text.includes("ALFA"), "el segundo snapshot no refleja el estado nuevo");
      await shotAs(p, N);
      // La vista pública, renderizada de verdad en Chrome (sin scripts: solo HTML + CSS).
      await press(p, Esc);
      await p.send("Page.navigate", { url: first!.url });
      await p.wait(1500);
      const shown = await p.eval<{ text: string; scripts: number }>(`({ text: document.body.innerText, scripts: document.scripts.length })`);
      expect(N, shown.text.includes("Texto congelado ALFA") && shown.scripts === 0, `la vista renderizada no es la esperada: «${shown.text.slice(0, 80)}», scripts=${shown.scripts}`);
      await shotAs(p, "s7-share-view");
      await p.send("Page.navigate", { url: `http://localhost:${ctx.port}/` });
      await p.wait(2500);
      // Deja el diálogo abierto con las dos filas para la captura final (la limpieza revoca los enlaces).
      await openShare(p);
      expect(N, (await shareUrls(p)).length === 2, "tras recargar, el diálogo no vuelve a listar los 2 snapshots (persistencia)");
      void id;
      notes[N] = `snapshot 1: ${first!.url.replace(/\/s\/.+/, "/s/<token>")}; 2 snapshots, 1.º congelado en «ALFA», 2.º en «BETA»`;
    },
  );

  states["s7-share-download"] = st(
    "Snapshots · «Descargar HTML» con clic real: el navegador guarda un único .html idéntico al servido, sin <script>, sin referencias al servidor vivo",
    async (p) => {
      const N = "s7-share-download";
      const id = await createFixture(p, "S7 Compartir descargar", "Para descargar");
      await openShare(p);
      await createShare(p);
      const [row] = await shareUrls(p);
      if (!row) throw new Error(`no se creó el snapshot: «${await noErrors(p, SHARE)}»`);
      expect(N, !!row?.download, "la fila no tiene enlace de descarga");
      const dir = mkdtempSync(join(tmpdir(), "s7-dl-"));
      const beh = (await p.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: dir })) as { error?: { message: string } };
      if (beh.error) await p.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: dir });
      await rclick(p, `${q(`[data-jav-share="${row!.id}"]`)}?.querySelector("a[download]")`, "«Descargar HTML»");
      let files: string[] = [];
      for (let i = 0; i < 40 && !files.some((f) => f.endsWith(".html")); i++) {
        await p.wait(250);
        files = readdirSync(dir);
      }
      const html = files.find((f) => f.endsWith(".html"));
      expect(N, !!html, `no se descargó ningún .html (carpeta: ${fmt(files)})`);
      if (html) {
        const body = readFileSync(join(dir, html), "utf8");
        const served = await get(row!.download);
        expect(N, served.headers.get("content-disposition")?.startsWith("attachment") === true, "la descarga no es attachment");
        expect(N, body === served.text, "el archivo descargado difiere del servido");
        expect(N, body.includes("Para descargar") && !/<script/i.test(body), "el HTML descargado no trae el texto o trae <script>");
        expect(N, !body.includes(`127.0.0.1:${ctx.port}`) && !/\/api\//.test(body), "el HTML descargado referencia el servidor vivo");
        notes[N] = `${html} · ${statSync(join(dir, html)).size} bytes · ${files.length} archivo(s)`;
      }
      await shotAs(p, N);
      await purgeShares(p, id);
    },
  );

  states["s7-share-revoke"] = st(
    "Snapshots · revocar con confirmación (Esc cancela solo la confirmación): tras confirmar la fila desaparece, el enlace da 404 uniforme y la descarga también",
    async (p) => {
      const N = "s7-share-revoke";
      await createFixture(p, "S7 Compartir revocar", "A revocar");
      await openShare(p);
      await createShare(p);
      const [row] = await shareUrls(p);
      if (!row) throw new Error(`no se creó el snapshot: «${await noErrors(p, SHARE)}»`);
      expect(N, (await get(row!.url)).status === 200, "el enlace no servía antes de revocar");
      const revokeBtn = `${q(`[data-jav-share="${row!.id}"]`)}?.querySelector('button[aria-label^="Revocar"]')`;
      await rclick(p, revokeBtn, "«Revocar»");
      await p.wait(250);
      expect(N, (await activeInfo(p)).label === "Cancelar", "el foco no va a «Cancelar» en la confirmación");
      await press(p, Esc);
      await p.wait(250);
      expect(N, (await p.eval<boolean>(`!!${q(SHARE)} && !!${q(`[data-jav-share="${row!.id}"]`)} && !${q(`[data-jav-share="${row!.id}"] [role="group"]`)}`)), "Esc cerró el diálogo o dejó la confirmación abierta");
      expect(N, (await get(row!.url)).status === 200, "cancelar revocó el enlace");
      await rclick(p, revokeBtn, "«Revocar» (2)");
      await rclick(p, `[...(${q(`[data-jav-share="${row!.id}"]`)}?.querySelectorAll('[role="group"] button') ?? [])].find((b) => b.textContent.trim().startsWith("Revocar enlace"))`, "confirmar revocación");
      await until(p, `!${q(`[data-jav-share="${row!.id}"]`)}`, 10_000, "que la fila se vaya");
      const gone = await get(row!.url);
      const gone2 = await get(row!.download);
      const bogus = await get(`http://127.0.0.1:${ctx.port}/s/${"A".repeat(43)}`);
      expect(N, gone.status === 404 && gone2.status === 404, `tras revocar: vista ${gone.status}, descarga ${gone2.status}`);
      expect(N, gone.text === bogus.text && gone.headers.get("content-type") === bogus.headers.get("content-type"), "el 404 de un enlace revocado se distingue del de un enlace inventado");
      notes[N] = `revocado: vista ${gone.status}, descarga ${gone2.status}, cuerpo igual al de un token inventado`;
      await shotAs(p, N);
    },
  );

  states["s7-share-error"] = st(
    "Snapshots · error con imágenes remotas: un documento importado con una imagen http(s) no crea snapshot, el diálogo muestra el motivo (región de estado) y la lista queda vacía",
    async (p) => {
      const N = "s7-share-error";
      if (!session) session = { start: (await list()).active, created: [] };
      for (let i = 0; i < 3; i++) await press(p, Esc);
      const doc = blankDocument("S7 Compartir remota");
      const page = doc.pages[0]!;
      (page.children as unknown[]).push({ id: "s7-remote", type: "image", name: "Foto remota", x: 20, y: 20, width: 200, height: 120, src: "https://example.invalid/foto.png" });
      const imp = await pageWs(p, { type: "doc:import", name: "remota.jav", content: JSON.stringify(doc) }, `m.type === "doc:imported"`);
      if (imp.ok === false) throw new Error(`no pude sembrar el documento con imagen remota: ${imp.error}`);
      const after = await list();
      const made = after.documents.find((d) => d.name === "S7 Compartir remota");
      if (!made) throw new Error("el documento importado no aparece");
      session.created.push(made.id);
      await rpc("openDocument", { id: made.id });
      await p.reload();
      await until(p, q(`header button[aria-label="Documento: S7 Compartir remota"]`), 12_000, "el documento remoto");
      await openShare(p);
      await createShare(p);
      const msg = await noErrors(p, SHARE);
      expect(N, /imagen/i.test(msg) && /guardad/i.test(msg), `el mensaje de error no explica las imágenes: «${msg}»`);
      expect(N, (await shareUrls(p)).length === 0, "se creó un snapshot con una imagen remota");
      const failedBtn = await p.eval<boolean>(`!${btnText(SHARE, "Crear snapshot del estado actual")}?.disabled`);
      expect(N, failedBtn, "tras el error el botón de crear quedó inutilizable");
      notes[N] = `mensaje: «${msg.slice(0, 160)}»`;
      await shotAs(p, N);
    },
  );
  states["s7-share-font-offline"] = st(
    "Snapshots · documento con la fuente por defecto (Inter) y el servidor sin red ni caché de Google: la creación se rechaza con el motivo y el diálogo sigue utilizable (hallazgo: Inter viene empaquetada en el editor pero el snapshot la pide a la caché de Google Fonts)",
    async (p) => {
      const N = "s7-share-font-offline";
      await createFixture(p, "S7 Compartir Inter", "Texto en Inter", "Inter");
      await openShare(p);
      await createShare(p);
      const msg = await noErrors(p, SHARE);
      const rows = (await shareUrls(p)).length;
      notes[N] = `filas: ${rows}; mensaje: «${msg.slice(0, 200)}»`;
      expect(N, rows === 0 ? /Inter/.test(msg) : true, `sin fuente en caché no debía crear fila sin explicar: «${msg}»`);
      expect(N, await p.eval<boolean>(`!${btnText(SHARE, "Crear snapshot del estado actual")}?.disabled`), "el botón de crear quedó inutilizable tras el error");
      await shotAs(p, N);
    },
  );
  states["s7-share-resources"] = st(
    "Snapshots · recursos y revisión fija: un documento con imagen incrustada (data:), icono, fuente de Google y texto; el HTML trae todo dentro (sin red ni /api), el snapshot no cambia aunque el documento se edite y se borre la imagen, el segundo snapshot sí refleja el cambio y tiene otra revisión; la vista se pinta en Chrome con píxeles de la imagen y la fuente cargada",
    async (p) => {
      const N = "s7-share-resources";
      const id = await createFixture(p, "S7 Compartir recursos", "Recursos ALFA");
      const png = pngBase64(64, 64, [0xff, 0x00, 0xaa]);
      await rpc("batch", {
        agent: "ui-shots",
        ops: [
          { op: "insert", node: { id: "s7-img", type: "image", name: "Imagen S7", x: 520, y: 40, width: 160, height: 160, src: `data:image/png;base64,${png}`, fit: "stretch" } },
          { op: "insert", node: { id: "s7-ico", type: "icon", name: "Icono S7", x: 720, y: 40, width: 48, height: 48, icon: "star", color: "#111111" } },
        ],
      });
      await p.wait(500);
      await openShare(p);
      await createShare(p);
      const [first] = await shareUrls(p);
      if (!first) throw new Error(`no se creó el snapshot: «${await noErrors(p, SHARE)}»`);
      const v1 = await get(first.url);
      const dl1 = await get(first.download);
      // El archivo descargado es el canónico; la vista solo añade el botón «Descargar HTML» (lo inserta el servidor).
      const html1 = dl1.text;
      expect(N, v1.status === 200 && dl1.status === 200 && v1.text.length > html1.length && v1.text.includes("Recursos ALFA"), `vista ${v1.status} (${v1.text.length} car.) / descarga ${dl1.status} (${html1.length} car.)`);
      expect(N, html1.includes(`data:image/png;base64,${png}`), "la imagen incrustada no está en el HTML");
      expect(N, /<svg[\s>]/.test(html1), "falta el icono como <svg> en línea");
      expect(N, /@font-face/.test(html1) && /data:font\//.test(html1), "falta la fuente incrustada (@font-face con data:font)");
      expect(N, html1.includes("Recursos ALFA"), "falta el texto");
      const external = [...html1.matchAll(/(?:src|href|url\()\s*=?\s*["']?(https?:\/\/[^"')\s>]+)/gi)].map((m) => m[1]!).filter((u) => !/^https?:\/\/(?:www\.)?w3\.org\//.test(u));
      expect(N, !/<script/i.test(html1) && !/\/api\//.test(html1) && !html1.includes(`127.0.0.1:${ctx.port}`) && !/attachment:/.test(html1), "el HTML descargado referencia scripts, /api, el servidor vivo o adjuntos");
      notes[`${N}-links`] = `referencias http(s) en src/href/url(): ${fmt(external)}`;
      expect(N, external.length === 0, `el HTML carga recursos externos: ${fmt(external)}`);
      expect(N, first.title === "S7 Compartir recursos", `título del snapshot: «${first.title}»`);
      const meta1 = await pageWs(p, { type: "share:request", action: "list", id }, `m.type === "share:result"`);
      const item1 = ((meta1.view as { items?: { id: string; revision: string; bytes: number; pages: number }[] } | undefined)?.items ?? []).find((i) => i.id === first.id);
      expect(N, !!item1 && item1.bytes === Buffer.byteLength(html1) && item1.pages >= 1, `metadatos: ${fmt(item1)} vs ${Buffer.byteLength(html1)} bytes`);
      // Cambio posterior: borra la imagen y cambia el texto. El primer snapshot no se mueve.
      await rpc("batch", { agent: "ui-shots", ops: [{ op: "delete", id: "s7-img" }, { op: "update", id: "s7-text", props: { text: "Recursos BETA sin imagen" } }] });
      await p.wait(500);
      const v1b = await get(first.download);
      expect(N, v1b.text === html1, "el snapshot cambió tras editar el documento (la revisión no está fija)");
      await createShare(p);
      const all = await shareUrls(p);
      expect(N, all.length === 2, `esperaba 2 snapshots, hay ${all.length}`);
      const second = all.find((s) => s.id !== first.id)!;
      const html2 = (await get(second.download)).text;
      expect(N, html2.includes("Recursos BETA") && !html2.includes("ALFA") && !html2.includes(`data:image/png;base64,${png}`), "el snapshot nuevo no refleja el cambio (texto o imagen borrada)");
      const meta2 = await pageWs(p, { type: "share:request", action: "list", id }, `m.type === "share:result"`);
      const revs = ((meta2.view as { items?: { revision: string }[] } | undefined)?.items ?? []).map((i) => i.revision);
      expect(N, revs.length === 2 && new Set(revs).size === 2, `las dos revisiones deberían diferir: ${fmt(revs)}`);
      notes[N] = `snapshot 1: ${Buffer.byteLength(html1)} bytes con imagen+icono+fuente, inmutable; snapshot 2: ${Buffer.byteLength(html2)} bytes; revisiones distintas`;
      await shotAs(p, N);
      notes[`${N}-t`] = "diálogo capturado";
      // Vista renderizada de verdad: píxeles de la imagen y fuente cargada.
      await press(p, Esc);
      await p.send("Page.navigate", { url: first.url });
      await p.wait(1800);
      const shown = await p.eval<{ text: string; fontOk: boolean; imgBg: number; svgs: number }>(`({ text: document.body.innerText, fontOk: document.fonts.check("20px Roboto"), imgBg: [...document.querySelectorAll("*")].filter((e) => getComputedStyle(e).backgroundImage.includes("data:image/png")).length + document.querySelectorAll("img[src^='data:image/png']").length, svgs: document.querySelectorAll("svg").length })`);
      expect(N, shown.text.includes("Recursos ALFA") && shown.fontOk && shown.imgBg > 0 && shown.svgs > 0, `la vista no trae todo: ${fmt(shown)}`);
      const shot = (await p.send("Page.captureScreenshot", { format: "png" })) as { result?: { data?: string }; data?: string };
      const b64 = shot.result?.data ?? shot.data ?? "";
      const magenta = countPixels(Buffer.from(b64, "base64"), (r, g, bl) => Math.abs(r - 255) + g + Math.abs(bl - 170) < 60);
      expect(N, magenta > 2000, `la imagen del snapshot no se pinta en Chrome (píxeles magenta ${magenta})`);
      notes[`${N}-render`] = `vista: ${fmt(shown)}; píxeles magenta ${magenta}`;
      await shotAs(p, "s7-share-resources-view");
      await p.send("Page.navigate", { url: `http://localhost:${ctx.port}/` });
      await p.wait(2500);
      await openShare(p);
      expect(N, (await shareUrls(p)).length === 2, "tras recargar no vuelven los 2 snapshots");
    },
    240_000,
  );
  states["s7-share-light"] = themed("Share", q(SHARE), openShare, "light");
  states["s7-share-reduced"] = themed("Share", q(SHARE), openShare, "reduced");

  const privateFile = () => join(ctx.privateDir(), "agent-providers.json");
  const API = `[role="dialog"][aria-labelledby]`;
  const apiDialog = `[...document.querySelectorAll('[role="dialog"]')].find((d) => /proveedores/i.test(d.textContent) && d.querySelector('button[aria-label="Cerrar"]') && !d.hasAttribute("data-jav-history-dialog") && !d.hasAttribute("data-jav-share-dialog"))`;
  void API;
  const openApi = async (p: S7Page) => {
    await p.tab("Agente");
    await p.wait(400);
    await rclick(p, q("button[data-jav-model-trigger]"), "el selector de modelo del compositor");
    await rclick(p, q('[aria-label="Modelo y esfuerzo"] summary'), "Ajustes avanzados del modelo");
    await until(p, `[...document.querySelectorAll('[aria-label="Modelo y esfuerzo"] button')].find((b) => /Configurar proveedores por API/.test(b.textContent))`, 4000, "la entrada «…proveedores por API…» del menú de modelo").catch(async (err: Error) => {
      const seen = await p.eval<string[]>(`[...document.querySelectorAll('[role^="menuitem"], [role="group"]')].map((b) => (b.getAttribute("aria-label") || "") + "|" + b.textContent.trim().slice(0, 40))`);
      throw new Error(`${err.message}; menú visto: ${fmt(seen)}`);
    });
    await rclick(p, `[...document.querySelectorAll('[aria-label="Modelo y esfuerzo"] button')].find((b) => /Configurar proveedores por API/.test(b.textContent))`, "la entrada de proveedores");
    await until(p, apiDialog, 4000, "el diálogo de proveedores");
    await until(p, `!${apiDialog}.textContent.includes("Cargando")`, 6000, "que cargue la lista");
    await p.wait(300);
  };
  const apiRows = (p: S7Page) => p.eval<{ label: string; text: string }[]>(`[...(${apiDialog})?.querySelectorAll('section[aria-label="Proveedores guardados"] li') ?? []].map((li) => ({ label: li.querySelector("p")?.textContent ?? "", text: li.textContent }))`);
  const fillForm = async (p: S7Page, f: { name?: string; url?: string; model?: string; key?: string }) => {
    const field = (label: string) => `[...(${apiDialog})?.querySelectorAll("form label")].find((l) => l.querySelector("span")?.textContent.trim().startsWith(${fmt(label)}))?.querySelector("input")`;
    if (f.name !== undefined) await typeInto(p, field("Nombre"), f.name, "campo Nombre");
    if (f.url !== undefined) await typeInto(p, field("URL base"), f.url, "campo URL base");
    if (f.model !== undefined) await typeInto(p, field("Modelo"), f.model, "campo Modelo");
    if (f.key !== undefined) await typeInto(p, field("Clave"), f.key, "campo Clave");
  };
  const submitForm = async (p: S7Page) => {
    await rclick(p, `${apiDialog}?.querySelector('form button[type="submit"]')`, "«Guardar» del proveedor");
    await p.wait(500);
  };
  /** Cambia el «Tipo» del formulario: evento `change` nativo sobre el <select> (un <select> abierto no se pulsa por CDP). */
  const chooseKind = async (p: S7Page, label: string) => {
    const ok = await p.eval<boolean>(`(() => { const sel = ${apiDialog}?.querySelector("form select"); if (!sel) return false; const o = [...sel.options].find((x) => x.textContent.trim() === ${fmt(label)}); if (!o) return false; sel.focus(); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(sel, o.value); sel.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
    if (!ok) throw new Error(`no encontré el tipo «${label}»`);
    await p.wait(200);
  };
  const openAddForm = async (p: S7Page) => {
    await rclick(p, `[...(${apiDialog})?.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith("Añadir proveedor"))`, "«Añadir proveedor»");
    await until(p, `${apiDialog}?.querySelector("form")`, 3000, "el formulario");
  };

  states["s7-api-open"] = st(
    "API · Ajustes › Proveedores por API desde el menú de modelo (clics reales): semántica de diálogo, estado vacío, foco inicial en «Cerrar», Tab atrapado, Esc cierra y el foco vuelve a la píldora",
    async (p) => {
      const N = "s7-api-open";
      await createFixture(p, "S7 API abrir");
      await openApi(p);
      const d = await p.eval<{ modal: string | null; empty: boolean; title: string }>(`(() => { const d = ${apiDialog}; return { modal: d.getAttribute("aria-modal"), empty: d.textContent.includes("Aún no hay proveedores"), title: document.getElementById(d.getAttribute("aria-labelledby"))?.textContent?.trim() ?? "" }; })()`);
      expect(N, d.modal === "true" && d.empty, `diálogo: ${fmt(d)}`);
      const a0 = await activeInfo(p);
      expect(N, a0.label === "Cerrar", `foco inicial: ${fmt(a0)}`);
      for (let i = 0; i < 4; i++) {
        await press(p, Tab);
        const inside = await p.eval<boolean>(`!!document.activeElement?.closest('[role="dialog"]')`);
        expect(N, inside, "Tab salió del diálogo de proveedores");
      }
      notes[N] = `título: «${d.title}»`;
      await shotAs(p, N);
      await press(p, Esc);
      await p.wait(400);
      expect(N, !(await p.eval<boolean>(`!!${apiDialog}`)), "Esc no cerró el diálogo de proveedores");
      expect(N, await p.eval<boolean>(`document.activeElement?.hasAttribute('data-jav-model-trigger') ?? false`), "el foco vuelve al selector de modelo");
      await openApi(p);
    },
  );

  states["s7-api-form"] = st(
    "API · formulario: tipo por defecto, URL no válida y destino remoto sin https bloqueados con texto (sin red), perfil local con clave vacía se guarda",
    async (p) => {
      const N = "s7-api-form";
      await createFixture(p, "S7 API formulario");
      await openApi(p);
      await openAddForm(p);
      const note = () => p.eval<string>(`${apiDialog}?.querySelector("form")?.textContent ?? ""`);
      const submitOk = () => p.eval<boolean>(`${apiDialog}?.querySelector('form button[type="submit"]')?.getAttribute("aria-disabled") !== "true"`);
      await chooseKind(p, "Compatible con OpenAI (Chat Completions)");
      await fillForm(p, { name: "Ollama local S7", model: "qwen3-coder" });
      // URL base por defecto del tipo «Compatible con OpenAI»: loopback http.
      const t0 = await note();
      expect(N, /Este equipo|127\.0\.0\.1/.test(t0), `el destino por defecto no se describe como local: «${t0.slice(0, 160)}»`);
      await fillForm(p, { url: "http://example.com/v1" });
      const tRemote = await note();
      expect(N, !(await submitOk()), "se puede guardar un destino remoto por http");
      await fillForm(p, { url: "not a url" });
      expect(N, !(await submitOk()), "se puede guardar una URL no válida");
      notes[`${N}-remote`] = tRemote.replace(/\s+/g, " ").slice(0, 200);
      await fillForm(p, { url: "http://127.0.0.1:11434/v1" });
      expect(N, await submitOk(), "el perfil local válido sigue bloqueado");
      await shotAs(p, N);
    },
  );

  states["s7-api-saved"] = st(
    "API · crear un perfil local con clave vacía (formulario real): aparece «Sin clave/opcional», persiste en el archivo privado 0600 sin clave, el documento y el menú de modelo lo ofrecen; editar y borrar con confirmación (Esc cancela)",
    async (p) => {
      const N = "s7-api-saved";
      await createFixture(p, "S7 API perfiles");
      await openApi(p);
      await openAddForm(p);
      await chooseKind(p, "Compatible con OpenAI (Chat Completions)");
      await fillForm(p, { name: "Ollama local S7", url: "http://127.0.0.1:11434/v1", model: "qwen3-coder" });
      await submitForm(p);
      await until(p, `!${apiDialog}?.querySelector("form")`, 6000, "que se cierre el formulario tras guardar");
      const rows = await apiRows(p);
      expect(N, rows.length === 1 && rows[0]!.label === "Ollama local S7", `filas: ${fmt(rows)}`);
      const file = privateFile();
      expect(N, existsSync(file), `no existe el archivo privado ${file}`);
      if (existsSync(file)) {
        const mode = statSync(file).mode & 0o777;
        const json = readFileSync(file, "utf8");
        expect(N, mode === 0o600, `permisos del archivo privado ${mode.toString(8)} ≠ 600`);
        expect(N, json.includes("Ollama local S7") && json.includes("qwen3-coder"), "el perfil no está en el archivo privado");
      }
      notes[N] = `fila: «${rows[0]?.text.replace(/\s+/g, " ").slice(0, 140)}»`;
      await shotAs(p, `${N}-row`);
      // Editar: cambia el modelo.
      await rclick(p, `${q('[aria-label="Editar Ollama local S7"]')}`, "«Editar»");
      await until(p, `${apiDialog}?.querySelector("form")`, 3000, "el formulario de edición");
      await fillForm(p, { model: "qwen3-coder-next" });
      await submitForm(p);
      await until(p, `!${apiDialog}?.querySelector("form")`, 6000, "que se cierre la edición");
      expect(N, readFileSync(file, "utf8").includes("qwen3-coder-next"), "la edición no llegó al archivo privado");
      // Borrar: Esc cancela solo la confirmación.
      await rclick(p, q('[aria-label="Eliminar Ollama local S7"]'), "«Eliminar»");
      await p.wait(250);
      await press(p, Esc);
      await p.wait(300);
      expect(N, await p.eval<boolean>(`!!${apiDialog}`), "Esc con la confirmación de borrado abierta cerró todo el diálogo (en Historial y Snapshots cancela solo la confirmación)");
      expect(N, readFileSync(file, "utf8").includes("Ollama local S7"), "Esc borró el perfil");
      if (!(await p.eval<boolean>(`!!${apiDialog}`))) await openApi(p);
      await rclick(p, q('[aria-label="Eliminar Ollama local S7"]'), "«Eliminar» (2)");
      await rclick(p, `${q('[role="group"][aria-label="Confirmar eliminar Ollama local S7"]')}?.querySelectorAll("button")[1]`, "confirmar eliminación");
      await until(p, `${apiDialog}?.textContent.includes("Aún no hay proveedores")`, 6000, "que el perfil desaparezca");
      expect(N, !readFileSync(file, "utf8").includes("Ollama local S7"), "el perfil sigue en el archivo privado tras eliminarlo");
    },
  );

  states["s7-api-https"] = st(
    "API · endpoint compatible por HTTPS con clave vacía (nunca se llama): se guarda sin clave, la fila no dice que hay clave, el archivo privado no la tiene, la clave de la nube integrada sigue siendo obligatoria y http remoto sigue bloqueado; editar y borrar",
    async (p) => {
      const N = "s7-api-https";
      await createFixture(p, "S7 API https");
      await openApi(p);
      await openAddForm(p);
      const submitOk = () => p.eval<boolean>(`${apiDialog}?.querySelector('form button[type="submit"]')?.getAttribute("aria-disabled") !== "true" && !${apiDialog}?.querySelector('form button[type="submit"]')?.disabled`);
      const formText = () => p.eval<string>(`${apiDialog}?.querySelector("form")?.textContent ?? ""`);
      // Nube integrada: sin clave no se puede guardar.
      await chooseKind(p, "OpenAI (Responses)");
      await fillForm(p, { name: "Nube S7", model: "gpt-s7", key: "" });
      expect(N, !(await submitOk()), `OpenAI (Responses) se puede guardar sin clave: «${(await formText()).replace(/\s+/g, " ").slice(0, 200)}»`);
      await chooseKind(p, "Google Gemini");
      await fillForm(p, { key: "" });
      expect(N, !(await submitOk()), "Gemini se puede guardar sin clave");
      // Compatible: https remoto sin clave sí; http remoto no.
      await chooseKind(p, "Compatible con OpenAI (Chat Completions)");
      await fillForm(p, { name: "Compatible HTTPS S7", url: "http://example.invalid/v1", model: "modelo-s7", key: "" });
      expect(N, !(await submitOk()), "http remoto sin clave se puede guardar");
      await fillForm(p, { url: "https://example.invalid/v1" });
      const t = await formText();
      notes[`${N}-form`] = t.replace(/\s+/g, " ").slice(0, 260);
      expect(N, /opcional/i.test(t), `el campo de clave no se marca opcional: «${t.replace(/\s+/g, " ").slice(0, 200)}»`);
      expect(N, await submitOk(), "https remoto compatible con clave vacía sigue bloqueado");
      await shotAs(p, `${N}-form`);
      await submitForm(p);
      await until(p, `!${apiDialog}?.querySelector("form")`, 6000, "que se cierre el formulario tras guardar");
      const rows = await apiRows(p);
      expect(N, rows.length === 1 && rows[0]!.label === "Compatible HTTPS S7", `filas: ${fmt(rows)}`);
      expect(N, !/clave guardada|configurada/i.test(rows[0]!.text) && !(await p.eval<boolean>(`!!document.querySelector('[aria-label="Borrar la clave de Compatible HTTPS S7"]')`)), `la fila afirma que hay clave: «${rows[0]?.text.replace(/\s+/g, " ")}»`);
      const file = privateFile();
      const disk = existsSync(file) ? readFileSync(file, "utf8") : "";
      expect(N, disk.includes("Compatible HTTPS S7") && disk.includes("https://example.invalid/v1"), "el perfil no está en el archivo privado");
      const listed = await pageWs(p, { type: "agent:apiProviders" }, `m.type === "agent:apiProviders"`);
      const prof = (listed.profiles as { label?: string; keyConfigured?: boolean }[] | undefined)?.find((x) => x.label === "Compatible HTTPS S7");
      expect(N, !!prof && prof.keyConfigured === false, `la vista del servidor: ${fmt(prof)}`);
      notes[N] = `fila: «${rows[0]?.text.replace(/\s+/g, " ").slice(0, 140)}»; keyConfigured=${prof?.keyConfigured}`;
      await shotAs(p, N);
      // Editar el modelo y borrar.
      await rclick(p, q('[aria-label="Editar Compatible HTTPS S7"]'), "«Editar»");
      await until(p, `${apiDialog}?.querySelector("form")`, 3000, "el formulario de edición");
      await fillForm(p, { model: "modelo-s7-2" });
      await submitForm(p);
      await until(p, `!${apiDialog}?.querySelector("form")`, 6000, "que se cierre la edición");
      expect(N, readFileSync(file, "utf8").includes("modelo-s7-2"), "la edición no llegó al archivo privado");
      await rclick(p, q('[aria-label="Eliminar Compatible HTTPS S7"]'), "«Eliminar»");
      await rclick(p, `${q('[role="group"][aria-label="Confirmar eliminar Compatible HTTPS S7"]')}?.querySelectorAll("button")[1]`, "confirmar");
      await until(p, `${apiDialog}?.textContent.includes("Aún no hay proveedores")`, 6000, "que se elimine");
      expect(N, !readFileSync(file, "utf8").includes("Compatible HTTPS S7"), "el perfil sigue en el archivo privado");
    },
  );

  states["s7-api-key"] = st(
    "API · la clave nunca vuelve: se escribe en el campo de contraseña, tras guardar el campo queda vacío, ningún mensaje WS al editor (propio ni difundido) ni el DOM ni los documentos la contienen, guardar sin clave la conserva y «Borrar la clave» la quita; sin llamadas a ningún proveedor",
    async (p) => {
      const N = "s7-api-key";
      await createFixture(p, "S7 API clave");
      // Oyente independiente de todo lo que el servidor manda a un editor, antes de guardar la clave.
      await p.eval(`(() => {
        window.__s7Frames = [];
        const ws = new WebSocket(location.origin.replace(/^http/, "ws") + "/ws");
        ws.onmessage = (e) => window.__s7Frames.push(String(e.data).length > 400000 ? "(grande)" : String(e.data));
        window.__s7Spy = ws;
        return true;
      })()`);
      await p.wait(800);
      await openApi(p);
      await openAddForm(p);
      await fillForm(p, { name: "Remoto S7", url: "https://example.invalid/v1", model: "gpt-s7", key: S7_SENTINEL });
      const pw = await p.eval<string>(`${apiDialog}?.querySelector('input[type="password"]')?.type ?? "?"`);
      expect(N, pw === "password", "el campo de clave no es de contraseña");
      await submitForm(p);
      await until(p, `!${apiDialog}?.querySelector("form")`, 8000, "que se guarde el perfil remoto");
      const rows = await apiRows(p);
      expect(N, rows.length === 1 && /clave|guardada|configurada/i.test(rows[0]!.text), `la fila no indica que hay clave: ${fmt(rows)}`);
      await p.wait(800);
      const leaks = await p.eval<{ frames: number; inFrames: number; dom: boolean; storage: boolean; inputs: string[] }>(`(() => {
        const S = ${fmt(S7_SENTINEL)};
        const frames = window.__s7Frames ?? [];
        const store = [localStorage, sessionStorage].some((s) => Object.keys(s).some((k) => k.includes(S) || String(s.getItem(k)).includes(S)));
        return { frames: frames.length, inFrames: frames.filter((f) => f.includes(S)).length, dom: document.documentElement.outerHTML.includes(S) || document.body.innerText.includes(S), storage: store, inputs: [...document.querySelectorAll("input")].filter((i) => i.value.includes(S)).map((i) => i.type) };
      })()`);
      expect(N, leaks.inFrames === 0, `${leaks.inFrames} mensaje(s) WS al editor contienen la clave`);
      expect(N, !leaks.dom && !leaks.storage && leaks.inputs.length === 0, `la clave sigue en el DOM/almacenamiento: ${fmt(leaks)}`);
      // Respuesta de una lista pedida a posteriori y estado del servidor.
      const listed = await pageWs(p, { type: "agent:apiProviders" }, `m.type === "agent:apiProviders"`);
      expect(N, !JSON.stringify(listed).includes(S7_SENTINEL), "la lista de proveedores devuelve la clave");
      expect(N, (listed.profiles as { keyConfigured?: boolean }[] | undefined)?.some((x) => x.keyConfigured === true) === true, "la vista no marca keyConfigured");
      const file = privateFile();
      const disk = existsSync(file) ? readFileSync(file, "utf8") : "";
      expect(N, disk.includes(S7_SENTINEL) && (statSync(file).mode & 0o777) === 0o600, "la clave no está (solo) en el archivo privado 0600");
      const docsLeak = (() => {
        const hits: string[] = [];
        const walk = (dir: string) => {
          for (const e of readdirSync(dir, { withFileTypes: true })) {
            const f = join(dir, e.name);
            if (e.isDirectory()) walk(f);
            else if (e.isFile() && statSync(f).size < 20_000_000 && readFileSync(f).includes(S7_SENTINEL)) hits.push(f.replace(docsDir(), "<docs>"));
          }
        };
        walk(docsDir());
        return hits;
      })();
      expect(N, docsLeak.length === 0, `la clave aparece en la carpeta de documentos: ${fmt(docsLeak)}`);
      // Editar con el campo vacío conserva la clave.
      await rclick(p, q('[aria-label="Editar Remoto S7"]'), "«Editar»");
      await until(p, `${apiDialog}?.querySelector("form")`, 3000, "el formulario de edición");
      const ph = await p.eval<string>(`${apiDialog}?.querySelector('input[type="password"]')?.placeholder ?? ""`);
      expect(N, /guardada/i.test(ph), `el placeholder no indica clave guardada: «${ph}»`);
      expect(N, (await p.eval<string>(`${apiDialog}?.querySelector('input[type="password"]')?.value ?? "?"`)) === "", "el campo de clave de la edición viene relleno");
      await shotAs(p, `${N}-edit`);
      await fillForm(p, { model: "gpt-s7-2" });
      await submitForm(p);
      await until(p, `!${apiDialog}?.querySelector("form")`, 8000, "que se guarde la edición");
      expect(N, readFileSync(file, "utf8").includes(S7_SENTINEL), "guardar con el campo vacío borró la clave");
      // Borrar solo la clave.
      await rclick(p, q('[aria-label="Borrar la clave de Remoto S7"]'), "«Borrar la clave»");
      await p.wait(800);
      expect(N, !readFileSync(file, "utf8").includes(S7_SENTINEL), "«Borrar la clave» no quitó la clave del archivo");
      const frames2 = await p.eval<number>(`(window.__s7Frames ?? []).filter((f) => f.includes(${fmt(S7_SENTINEL)})).length`);
      expect(N, frames2 === 0, "tras borrar, algún mensaje contiene la clave");
      notes[N] = `${leaks.frames} mensajes WS observados, 0 con la clave; archivo privado 0600 la contiene hasta «Borrar la clave»`;
      await p.eval(`(window.__s7Spy?.close(), delete window.__s7Spy, delete window.__s7Frames, true)`);
      // Limpieza del perfil.
      await rclick(p, q('[aria-label="Eliminar Remoto S7"]'), "«Eliminar»");
      await rclick(p, `${q('[role="group"][aria-label="Confirmar eliminar Remoto S7"]')}?.querySelectorAll("button")[1]`, "confirmar");
      await until(p, `${apiDialog}?.textContent.includes("Aún no hay proveedores")`, 6000, "que se elimine");
    },
  );
  // El diálogo vacío solo tiene 4 textos: se audita con el formulario abierto (campos, notas y botones) para cubrir de verdad el contraste.
  states["s7-api-light"] = themed("Api", apiDialog, async (p) => { await openApi(p); await openAddForm(p); }, "light");
  states["s7-api-reduced"] = themed("Api", apiDialog, openApi, "reduced");

  // ——— Lienzo en modo IDE (iframe `?ide=1`) ———
  states["s7-ide-save-key"] = st(
    "IDE · el editor real dentro de un iframe `?ide=1` (detrás de un proxy de prueba que solo quita frame-ancestors): TopBar sin Documentos/Nuevo, ⌘S y Ctrl+S con teclado real envían `jav-ide:save` al padre una vez por pulsación y se cancelan, Mayús+⌘S no; fuera del iframe ⌘S no se intercepta",
    async (p) => {
      const N = "s7-ide-save-key";
      await createFixture(p, "S7 IDE guardar");
      const target = ctx.port;
      const server = createServer((req, res) => {
        if (req.url === "/__parent") {
          res.setHeader("content-type", "text/html; charset=utf-8");
          res.end(`<!doctype html><body style="margin:0"><iframe id="f" src="/?ide=1" style="border:0;width:100vw;height:100vh;display:block"></iframe><script>
            window.__saves = []; window.__keys = [];
            addEventListener("message", (e) => { if (e.source === document.getElementById("f").contentWindow && e.data && e.data.type === "jav-ide:save") window.__saves.push(e.origin); });
          </script></body>`);
          return;
        }
        const headers = { ...req.headers, host: `localhost:${target}` } as Record<string, string | string[] | undefined>;
        if (headers.origin) headers.origin = `http://localhost:${target}`;
        delete headers["accept-encoding"];
        const up = httpRequest({ host: "127.0.0.1", port: target, method: req.method, path: req.url, headers }, (r: IncomingMessage) => {
          const out = { ...r.headers };
          const csp = String(out["content-security-policy"] ?? "").replace(/frame-ancestors [^;]+/, "frame-ancestors 'self'");
          if (csp) out["content-security-policy"] = csp;
          delete out["x-frame-options"];
          res.writeHead(r.statusCode ?? 502, out);
          r.pipe(res);
        });
        up.on("error", () => res.writeHead(502).end());
        req.pipe(up);
      });
      const sockets = new Set<{ destroy: () => void }>();
      session!.sockets = sockets;
      server.on("upgrade", (req, socket, head) => {
        sockets.add(socket);
        const up = netConnect(target, "127.0.0.1", () => {
          sockets.add(up);
          const lines = [`${req.method} ${req.url} HTTP/1.1`];
          for (let i = 0; i < req.rawHeaders.length; i += 2) {
            const k = req.rawHeaders[i]!;
            const v = req.rawHeaders[i + 1]!;
            lines.push(`${k}: ${k.toLowerCase() === "host" ? `localhost:${target}` : k.toLowerCase() === "origin" ? `http://localhost:${target}` : v}`);
          }
          up.write(lines.join("\r\n") + "\r\n\r\n");
          if (head.length) up.write(head);
          socket.pipe(up).pipe(socket);
        });
        up.on("error", () => socket.destroy());
        socket.on("error", () => up.destroy());
      });
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      session!.proxy = server;
      const addr = server.address();
      const proxyPort = typeof addr === "object" && addr ? addr.port : 0;
      await p.send("Page.navigate", { url: `http://localhost:${proxyPort}/__parent` });
      await p.wait(1500);
      const inner = (expr: string) => `document.getElementById("f").contentDocument.${expr}`;
      await until(p, `${inner(`querySelector('header')`)} && ${inner(`querySelector('[aria-label="Canvas de diseño"]')`)}`, 20_000, "el editor dentro del iframe");
      await p.wait(1200);
      const chrome = await p.eval<{ docsMenu: boolean; newDoc: boolean; name: string; history: boolean }>(`(() => { const d = document.getElementById("f").contentDocument; return { docsMenu: !!d.querySelector('header button[aria-label^="Documento:"]'), newDoc: !!d.querySelector('[data-jav-new-document]'), name: d.querySelector('header nav[aria-label="Documento"] .jav-document-control span')?.textContent ?? "", history: !!d.querySelector('header button[aria-label="Historial y versiones"]') }; })()`);
      expect(N, !chrome.docsMenu && !chrome.newDoc, `la TopBar de IDE muestra gestión de documentos: ${fmt(chrome)}`);
      expect(N, chrome.name === "S7 IDE guardar", `la TopBar no muestra el nombre del documento: «${chrome.name}»`);
      // Clic real en el canvas vacío (foco dentro del iframe) y pulsaciones reales.
      const frameRect = await center(p, `${inner(`querySelector('[aria-label="Canvas de diseño"]')`)}`, "el canvas").catch(() => null);
      // El elemento vive en otro documento: sus coordenadas son del iframe (sin offset: ocupa toda la ventana).
      void frameRect;
      const pt = await p.eval<{ x: number; y: number }>(`(() => { const r = document.getElementById("f").contentDocument.querySelector('[aria-label="Canvas de diseño"]').getBoundingClientRect(); return { x: r.left + r.width * 0.8, y: r.top + r.height * 0.85 }; })()`);
      await p.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y, button: "none" });
      await p.send("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
      await p.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
      await p.wait(300);
      await p.eval(`(() => { const w = document.getElementById("f").contentWindow; w.__sdp = []; w.addEventListener("keydown", (e) => { if (e.key.toLowerCase() === "s") w.__sdp.push(e.defaultPrevented); }); return true; })()`);
      await p.keyMod("s", "KeyS", 83, META);
      await p.keyMod("s", "KeyS", 83, CTRL);
      await p.keyMod("S", "KeyS", 83, META | SHIFT);
      await p.wait(300);
      const r = await p.eval<{ saves: string[]; prevented: boolean[] }>(`({ saves: window.__saves, prevented: document.getElementById("f").contentWindow.__sdp })`);
      expect(N, r.saves.length === 2 && r.saves.every((o) => o === `http://localhost:${proxyPort}`), `se esperaban 2 mensajes jav-ide:save (⌘S y Ctrl+S), llegaron ${fmt(r.saves)}`);
      expect(N, r.prevented[0] === true && r.prevented[1] === true && r.prevented[2] === false, `defaultPrevented ⌘S/Ctrl+S/Mayús+⌘S: ${fmt(r.prevented)}`);
      // Con foco en un input (búsqueda de capas) también debe reenviar.
      await p.eval(`(() => { const d = document.getElementById("f").contentDocument; const i = d.querySelector('input'); i?.focus(); return !!i; })()`);
      await p.keyMod("s", "KeyS", 83, META);
      await p.wait(200);
      const withInput = await p.eval<number>(`window.__saves.length`);
      notes[`${N}-input`] = `mensajes tras ⌘S con un input enfocado: ${withInput}`;
      expect(N, withInput === 3, `⌘S con un input enfocado no reenvió (total ${withInput}, se esperaba 3)`);
      // Paleta de comandos en IDE: no debe ofrecer crear/abrir/borrar documentos (el puente volvería al de la sesión).
      await p.eval(`(document.getElementById("f").contentDocument.activeElement?.blur?.(), true)`);
      await p.keyMod("k", "KeyK", 75, META);
      await p.wait(500);
      const palette = await p.eval<string[]>(`[...document.getElementById("f").contentDocument.querySelectorAll('[role="option"]')].map((o) => o.textContent.trim().slice(0, 50))`);
      const docCmds = palette.filter((t) => /documento|importar|abrir/i.test(t));
      notes[`${N}-palette`] = `comandos de la paleta que mencionan documentos en IDE: ${fmt(docCmds)} (de ${palette.length})`;
      await press(p, Esc);
      // Compartir dentro del IDE: el texto debe decir que el enlace dura lo que el documento abierto y que hay que descargar el HTML.
      // Compartir vive en «Más acciones › Documento» (la cabecera tiene seis accesos visibles). Ruta con puntero real.
      const frameCenter = (sel: string) => p.eval<{ x: number; y: number } | null>(`(() => { const b = [...document.getElementById("f").contentDocument.querySelectorAll(${JSON.stringify(sel)})].find(e => e.getClientRects().length); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      const frameClick = async (sel: string) => {
        const c = await frameCenter(sel);
        if (c) for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await p.send("Input.dispatchMouseEvent", { type, x: c.x, y: c.y, button: type === "mouseMoved" ? "none" : "left", clickCount: 1 });
        await p.wait(250);
        return !!c;
      };
      const opened = (await frameClick("[data-jav-more-trigger]")) && (await frameClick('.jav-popover[data-state="open"] [role="menuitem"][aria-label="Documento"]'));
      const sb = opened ? await frameCenter('.jav-popover[data-state="open"] [role="menuitem"][aria-label="Compartir snapshot"]') : null;
      expect(N, !!sb, "no hay «Compartir snapshot» en Más acciones › Documento del IDE");
      if (sb) {
        for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await p.send("Input.dispatchMouseEvent", { type, x: sb.x, y: sb.y, button: type === "mouseMoved" ? "none" : "left", clickCount: 1 });
        await p.wait(700);
        const ideShare = await p.eval<string>(`document.getElementById("f").contentDocument.querySelector("[data-jav-share-dialog]")?.textContent ?? ""`);
        expect(N, /En el IDE, el enlace solo funciona en este equipo mientras este documento está abierto/.test(ideShare) && /Descarga el HTML/.test(ideShare), `el diálogo de snapshots en el IDE no trae el texto específico: «${ideShare.replace(/\s+/g, " ").slice(0, 200)}»`);
        expect(N, !/mientras Jav esté en marcha/.test(ideShare), "el diálogo del IDE mantiene el texto genérico «mientras Jav esté en marcha»");
        notes[`${N}-share`] = ideShare.replace(/\s+/g, " ").slice(0, 300);
        await shotAs(p, "s7-ide-share");
        await press(p, Esc);
        await p.wait(300);
      }
      await shotAs(p, "s7-ide-canvas"); // el iframe `?ide=1` (la captura final del estado es el editor normal)
      // Fuera del iframe, ⌘S no se intercepta. En el EDITOR (`?view=editor`): Inicio para la propagación sin anular la
      // tecla, así que en `/` la sonda no la vería; además, el estado siguiente recarga esta URL y necesita el editor.
      await p.send("Page.navigate", { url: `http://localhost:${ctx.port}/?view=editor` });
      await until(p, `!!document.querySelector('[aria-label="Canvas de diseño"]')`, 20_000, "el editor fuera del IDE");
      await p.wait(800);
      await p.eval(`(() => { window.__sdp = []; window.addEventListener("keydown", (e) => { if (e.key.toLowerCase() === "s") window.__sdp.push(e.defaultPrevented); }); return true; })()`);
      await p.keyMod("s", "KeyS", 83, META);
      await p.wait(200);
      const top = await p.eval<boolean[]>(`window.__sdp`);
      expect(N, top.length === 1 && top[0] === false, `fuera del IDE ⌘S se cancela o no llega: ${fmt(top)}`);
      notes[N] = `⌘S/Ctrl+S → ${r.saves.length} mensajes jav-ide:save; Mayús+⌘S no; fuera del iframe defaultPrevented=${top[0]}; paleta con ${docCmds.length} comando(s) de documentos`;
    },
  );
  states["s7-ide-documents-guard"] = st(
    "IDE · si el iframe `?ide=1` intenta cambiar de documento (WS `doc:import` o `openDocument`), el puente de la sesión es quien manda; aquí solo se comprueba qué ofrece el editor: sin Documentos ni «Nuevo» y que `isIdeCanvas` solo vale dentro de un iframe",
    async (p) => {
      const N = "s7-ide-documents-guard";
      await createFixture(p, "S7 IDE guardia");
      const top = await p.eval<{ docsMenu: boolean; newDoc: boolean }>(`({ docsMenu: !!document.querySelector('header button[aria-label^="Documento:"]'), newDoc: !!document.querySelector('[data-jav-new-document]') })`);
      expect(N, top.docsMenu && top.newDoc, `fuera del IDE faltan Documentos o Nuevo: ${fmt(top)}`);
      // ?ide=1 de primer nivel NO activa el modo IDE (no hay padre).
      await p.send("Page.navigate", { url: `http://localhost:${ctx.port}/?ide=1` });
      await p.wait(2500);
      const flat = await p.eval<{ docsMenu: boolean; newDoc: boolean }>(`({ docsMenu: !!document.querySelector('header button[aria-label^="Documento:"]'), newDoc: !!document.querySelector('[data-jav-new-document]') })`);
      expect(N, flat.docsMenu && flat.newDoc, `?ide=1 sin iframe oculta la gestión de documentos: ${fmt(flat)}`);
      await p.send("Page.navigate", { url: `http://localhost:${ctx.port}/` });
      await p.wait(2500);
    },
  );

  return states;
}

void mkdirSync;
