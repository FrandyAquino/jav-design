/**
 * Teclas de los modos del lienzo en un Chrome real (fase 3 de la centralización con TanStack Hotkeys), con servidor,
 * documentos y perfil aislados (`scripts/benchmark/harness.ts`): la escalera de Escape con un aviso de confirmación y
 * un menú abiertos, Pluma y Editar trazado antes que el Deshacer del documento, el empujón de puntos que se confirma
 * una vez al soltar, Recortar (aplicar, cancelar, mover), Espacio mantenido (perder el foco, ocultar la pestaña,
 * cambiar de documento, Inicio encima, escrito en un campo), las filas de Capas y Páginas, y teclas MANTENIDAS al
 * entrar y salir de cada modo (nada se ejecuta por accidente y lo que es del modo se consume). Sin ganchos internos de
 * la app: se puede ejecutar contra otra rama (`--dist` de su build) para comparar.
 *
 *   command npm run build && CHROME_PATH=… npx tsx scripts/check-canvas-mode-keys.ts [--dist <dir>] [--json <archivo>]
 *
 * Sale con 1 si falla una comprobación o hay errores de JavaScript en la página.
 */
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { deflateSync } from "node:zlib";
import type { JavDocument, JavNode } from "../src/core/model/types.ts";
import { benchmarkDocument } from "./benchmark/fixtures.ts";
import { ROOT, startSession, until, type Session } from "./benchmark/harness.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const distDir = resolve(arg("dist") ?? join(ROOT, "dist"));
const jsonOut = arg("json");

const results: { name: string; ok: boolean; detail?: unknown }[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  results.push({ name, ok, ...(detail === undefined ? {} : { detail }) });
  process.stderr.write(`${ok ? "✔" : "✖"} ${name}${ok || detail === undefined ? "" : ` — ${JSON.stringify(detail).slice(0, 400)}`}\n`);
}

// ── Documentos ──────────────────────────────────────────────────────────────────────────────────────────

const rect = (id: string, x: number, extra: Record<string, unknown> = {}): JavNode =>
  ({ id, type: "rect", name: id, x, y: 0, width: 80, height: 60, fill: "#3B82F6", ...extra }) as unknown as JavNode;
/** PNG pequeño con bandas (contenido no uniforme) para el modo Recortar. */
function png(w: number, h: number): string {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = y * (w * 3 + 1) + 1 + x * 3, band = Math.floor(x / 20) % 3;
    raw[o] = band === 0 ? 255 : 40; raw[o + 1] = band === 1 ? 200 : 60; raw[o + 2] = band === 2 ? 240 : 30;
  }
  const crc = (b: Buffer) => { let c = ~0; for (const v of b) { c ^= v; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return "data:image/png;base64," + Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}
/** Fase 3 (modos del lienzo): dos pantallas (borrarlas pide confirmación), un trazado, una imagen y dos páginas. */
function modesFixture(p: string): JavDocument {
  const doc = benchmarkDocument(1);
  doc.pages[0]!.children = [
    { id: `${p}-s1`, type: "frame", name: "Pantalla 1", x: 0, y: 0, width: 300, height: 200, fill: "#FFFFFF", children: [rect(`${p}-s1r`, 10)] } as unknown as JavNode,
    { id: `${p}-s2`, type: "frame", name: "Pantalla 2", x: 340, y: 0, width: 300, height: 200, fill: "#FFFFFF", children: [rect(`${p}-s2r`, 10)] } as unknown as JavNode,
    { id: `${p}-path`, type: "path", name: "Trazado", x: 0, y: 260, width: 200, height: 120, viewBox: [0, 0, 200, 120],
      paths: [{ points: [{ x: 0, y: 120 }, { x: 60, y: 0 }, { x: 200, y: 60 }, { x: 140, y: 120 }], closed: true }], fill: "#FFE3D6", stroke: { color: "#14131A", width: 2 } } as unknown as JavNode,
    { id: `${p}-img`, type: "image", name: "Imagen", x: 340, y: 260, width: 240, height: 160, src: png(240, 160) } as unknown as JavNode,
  ];
  doc.pages.push({ id: `${p}-p2`, name: "Página 2", children: [rect(`${p}-p2r`, 0)] } as unknown as JavDocument["pages"][number]);
  return doc;
}

/** Registra lo que el editor envía por su WebSocket (tipo y documento) sin tocar la app. */
const INIT = `(() => {
  window.__sent = [];
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    window.__javWs = this;
    try { const m = JSON.parse(data); window.__sent.push({ type: m.type, docId: m.docId ?? null }); } catch {}
    return send.call(this, data);
  };
  // Sonda: las pulsaciones que llegan al final del recorrido (ventana, burbuja) sin que nadie las anulara.
  window.__leak = [];
  addEventListener('keydown', (e) => { if (!e.defaultPrevented) window.__leak.push({ key: e.key, repeat: e.repeat }); });
})();`;

// ── Teclado ─────────────────────────────────────────────────────────────────────────────────────────────

const MOD = { alt: 1, ctrl: 2, meta: 4, shift: 8 } as const;
type ModName = keyof typeof MOD;
const VK: Record<string, number> = {
  Backspace: 8, Tab: 9, Enter: 13, Escape: 27, Space: 32, PageUp: 33, PageDown: 34, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
  Delete: 46, F2: 113, F10: 121, ContextMenu: 93, Equal: 187, Minus: 189, Quote: 222, Slash: 191, Backslash: 220, BracketLeft: 219, BracketRight: 221,
};
const vk = (code: string) => VK[code] ?? (/^Key([A-Z])$/.exec(code)?.[1] ?? /^Digit([0-9])$/.exec(code)?.[1] ?? "\0").charCodeAt(0);

interface Press { key: string; code: string; mods?: ModName[]; repeats?: number; up?: boolean }
const frames = (s: Session, n = 2) => s.page.evaluate(`new Promise(r => { let k = ${n}; const f = () => (--k ? requestAnimationFrame(f) : r()); requestAnimationFrame(f); })`);

async function press(s: Session, p: Press) {
  const modifiers = (p.mods ?? []).reduce((m, n) => m | MOD[n], 0);
  const typed = p.key.length === 1 && !(modifiers & (MOD.ctrl | MOD.meta)) ? p.key : undefined;
  const base = { key: p.key, code: p.code, modifiers, windowsVirtualKeyCode: vk(p.code) };
  const type = typed ? "keyDown" : "rawKeyDown";
  await s.page.send("Input.dispatchKeyEvent", { type, ...base, ...(typed ? { text: typed } : {}) });
  for (let i = 0; i < (p.repeats ?? 0); i++) await s.page.send("Input.dispatchKeyEvent", { type, ...base, autoRepeat: true, ...(typed ? { text: typed } : {}) });
  if (p.up !== false) await s.page.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  if (process.env.HK_DEBUG) process.stderr.write(`· ${(p.mods ?? []).join("+")} ${p.code}\n`);
  await frames(s);
}
const k = (key: string, code: string, ...mods: ModName[]): Press => ({ key, code, mods });

// ── Lecturas de la interfaz ─────────────────────────────────────────────────────────────────────────────

const js = (v: unknown) => JSON.stringify(v);
const mark = (s: Session) => s.page.evaluate<number>("window.__sent.length");
const sentSince = (s: Session, from: number) => s.page.evaluate<{ type: string; docId: string | null }[]>(`window.__sent.slice(${from})`);
const count = async (s: Session, from: number, type: string) => (await sentSince(s, from)).filter((m) => m.type === type).length;
/** Herramienta activa según la barra (botón suelto o grupo con su herramienta elegida). */
const tool = (s: Session) => s.page.evaluate<string>(`[...document.querySelectorAll('[role=group][aria-label^="Herramientas"] [aria-pressed="true"]')]
  .map(b => (b.getAttribute('aria-description') ?? '').replace('Herramienta activa: ', '') || b.getAttribute('aria-label')).join('|')`);
const selection = (s: Session) => s.page.evaluate<string[]>(`[...document.querySelectorAll('[role=treeitem][aria-selected="true"]')].map(r => r.dataset.layerId)`);
const visible = (s: Session, sel: string) => s.page.evaluate<boolean>(`(() => { const e = document.querySelector(${js(sel)}); return !!e && e.getClientRects().length > 0 && !e.closest('[hidden]'); })()`);

async function select(s: Session, ...ids: string[]) {
  await s.page.evaluate(`(() => { const rows = ${js(ids)}.map(id => document.querySelector('[role="treeitem"][data-layer-id=' + JSON.stringify(id) + ']'));
    rows.forEach((r, i) => r?.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: i > 0 }))); })()`);
  // Estricto: si la selección no llega, la comprobación falla aquí (no sigue con otra selección).
  const ok = await until(async () => js((await selection(s)).sort()) === js([...ids].sort()) || null, 5000).then(() => true, () => false);
  if (!ok) check(`seleccionar ${ids.join(", ")}`, false, await selection(s));
  // Fuera del árbol: el foco en una fila no debe decidir la prueba (salvo cuando se prueba a propósito).
  await s.page.evaluate("document.activeElement?.blur(), document.body.focus()");
}
async function waitFor(s: Session, expr: string, ms = 3000) {
  return until(() => s.page.evaluate<boolean>(expr).then((v) => v || null), ms).then(() => true, () => false);
}
/** Cierra con Escape lo que quede abierto (ayuda, paleta, menú) para que una comprobación no contamine la siguiente. */
async function closeLayers(s: Session) {
  for (let i = 0; i < 4 && await s.page.evaluate<boolean>(`!!document.querySelector('[role=dialog][aria-modal="true"]:not([data-jav-home]), [role=menu]')`); i++) {
    await press(s, k("Escape", "Escape"));
    await new Promise((r) => setTimeout(r, 150));
  }
  await s.page.evaluate("document.activeElement?.blur(), true");
}
async function settle(s: Session) {
  await frames(s, 3);
  await new Promise((r) => setTimeout(r, 120));
}

/** Pulsa y cuenta mensajes de `type` (exactamente `n`). */
async function sends(s: Session, name: string, p: Press, type: string, n: number) {
  const from = await mark(s);
  await press(s, p);
  await settle(s);
  const got = await count(s, from, type);
  check(`${name}: ${n} × «${type}»`, got === n, { got, sent: await sentSince(s, from) });
}

// ── Fase 3: modos del lienzo ────────────────────────────────────────────────────────────────────────────

const VIEWPORT = '[aria-label="Canvas de diseño"]';
const cursorOf = (s: Session) => s.page.evaluate<string>(`getComputedStyle(document.querySelector(${js(VIEWPORT)})).cursor`);
const confirmOpen = (s: Session) => s.page.evaluate<boolean>(`[...document.querySelectorAll('p')].some(p => p.textContent.startsWith('¿Borrar'))`);
const menuOpen = (s: Session) => s.page.evaluate<boolean>(`!!document.querySelector('[role=menu]')`);
const barOpen = (s: Session, label: string) => visible(s, `[role=toolbar][aria-label=${js(label)}], [aria-label=${js(label)}]`);
const pageOrder = (s: Session) => s.page.evaluate<string[]>(`[...document.querySelectorAll('[role=listbox][aria-label="Páginas"] [role=option]')].map(o => o.dataset.pageId)`);
/** Centro en pantalla de una capa del lienzo (o un punto relativo a su caja). */
const boxOf = (s: Session, id: string) => s.page.evaluate<{ x: number; y: number; w: number; h: number }>(
  `(() => { const r = document.querySelector('[data-jav-world] [data-jav-id=${js(id)}]').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
async function clickAt(s: Session, x: number, y: number) {
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
    await s.page.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
  }
  await frames(s);
}
const keyDown = (s: Session, key: string, code: string) => s.page.send("Input.dispatchKeyEvent", { type: key === " " ? "keyDown" : "rawKeyDown", key, code, windowsVirtualKeyCode: vk(code), ...(key === " " ? { text: " " } : {}) });
const keyUp = (s: Session, key: string, code: string) => s.page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk(code) });

interface PathNode { x: number; y: number; width: number; height: number; viewBox: number[]; paths: { points: { x: number; y: number }[] }[]; crop?: unknown }
const nodeOf = async (id: string) => ((await s.rpc("getNodes", { ids: [id], depth: 0 })) as unknown as { nodes: PathNode[] }).nodes[0]!;
/** Puntos del trazado en coordenadas de la página (lo que se ve), redondeados a 0,01 px. */
async function pathPoints(id: string): Promise<{ x: number; y: number }[]> {
  const n = await nodeOf(id);
  const sx = n.width / (n.viewBox[2] || 1), sy = n.height / (n.viewBox[3] || 1);
  return n.paths.flatMap((p) => p.points.map((q) => ({ x: Math.round((n.x + q.x * sx) * 100) / 100, y: Math.round((n.y + q.y * sy) * 100) / 100 })));
}
const shifted = (a: { x: number; y: number }[], dx: number, dy = 0) => a.map((p) => ({ x: Math.round((p.x + dx) * 100) / 100, y: Math.round((p.y + dy) * 100) / 100 }));
/** Espera a que la geometría confirmada sea `want` (el lote y el deshacer son asíncronos). */
async function geometryIs(id: string, want: { x: number; y: number }[], ms = 4000): Promise<boolean> {
  return until(async () => js(await pathPoints(id)) === js(want) || null, ms).then(() => true, () => false);
}
const rowCount = () => s.page.evaluate<number>(`document.querySelectorAll('[role=treeitem]').length`);

async function canvasModes() {
  await s.page.evaluate(`window.__javWs.send(JSON.stringify({ type: "open", id: "hm" })), true`);
  const opened = await waitFor(s, `!!document.querySelector('[role=treeitem][data-layer-id="hm-path"]')`, 15_000);
  check("modos: se abre el documento de modos", opened);
  if (!opened) return;
  await settle(s);
  await press(s, k("!", "Digit1", "shift"));
  await settle(s);

  // ── Escalera de Escape: aviso de confirmación + tooltip + menú contextual ──
  await select(s, "hm-s1", "hm-s2");
  await sends(s, "modos: ⌫ sobre dos pantallas pide confirmación (ningún lote)", k("Backspace", "Backspace"), "ops", 0);
  check("modos: el aviso de confirmación está abierto", await confirmOpen(s));
  // El tooltip no es una capa: cualquier tecla lo oculta sin consumirla (`ui/Tooltip.tsx`), así que no cuenta aquí.
  await press(s, k("F10", "F10", "shift"));
  await waitFor(s, `!!document.querySelector('[role=menu]')`);
  check("modos: menú contextual abierto con el aviso detrás", (await menuOpen(s)) && (await confirmOpen(s)));
  await press(s, k("Escape", "Escape"));
  await settle(s);
  const afterFirst = { menu: await menuOpen(s), confirm: await confirmOpen(s), selection: await selection(s) };
  check("Escape 1 (menú + aviso): cierra solo el menú (la capa de arriba)", !afterFirst.menu && afterFirst.confirm, afterFirst);
  await press(s, k("Escape", "Escape"));
  await settle(s);
  const afterSecond = { menu: await menuOpen(s), confirm: await confirmOpen(s), selection: await selection(s) };
  check("Escape 2: cierra el aviso y la selección sigue", !afterSecond.confirm && afterSecond.selection.length === 2, afterSecond);
  await closeLayers(s);

  // ── Pluma: el borrador gana al Deshacer del documento ──
  const s1 = await boxOf(s, "hm-s1");
  await press(s, k("p", "KeyP"));
  check("modos: P → Pluma", (await tool(s)).includes("Pluma"), await tool(s));
  {
    const from = await mark(s);
    await clickAt(s, s1.x + s1.w + 60, s1.y + s1.h + 260);
    await clickAt(s, s1.x + s1.w + 160, s1.y + s1.h + 300);
    await press(s, k("z", "KeyZ", "meta"));
    await press(s, { ...k("Enter", "Enter"), repeats: 2 });
    await settle(s);
    const sent = await sentSince(s, from);
    check("pluma: ⌘Z quita el último punto (no deshace el documento) y ↵ con un punto no crea nada", !sent.some((m) => m.type === "undo" || m.type === "ops"), sent);
  }
  {
    const from = await mark(s);
    await clickAt(s, s1.x + s1.w + 60, s1.y + s1.h + 260);
    await clickAt(s, s1.x + s1.w + 160, s1.y + s1.h + 300);
    await press(s, k("Backspace", "Backspace"));
    await clickAt(s, s1.x + s1.w + 200, s1.y + s1.h + 280);
    await press(s, { ...k("Enter", "Enter"), repeats: 3 });
    await settle(s);
    const sent = await sentSince(s, from);
    check("pluma: ⌫ quita un punto sin borrar capas; ↵ mantenido termina una sola vez (1 lote)", sent.filter((m) => m.type === "ops").length === 1 && !sent.some((m) => m.type === "undo"), sent);
    const rows = await rowCount();
    await press(s, k("z", "KeyZ", "meta"));
    check("pluma: el trazado creado es una capa nueva y ⌘Z la quita", await waitFor(s, `document.querySelectorAll('[role=treeitem]').length === ${rows - 1}`), { rows, after: await rowCount() });
  }
  await press(s, k("p", "KeyP"));
  {
    const from = await mark(s);
    await clickAt(s, s1.x + s1.w + 60, s1.y + s1.h + 260);
    await press(s, k("Escape", "Escape"));
    check("pluma: Escape con un punto lo descarta y sigue en Pluma", (await tool(s)).includes("Pluma"), await tool(s));
    await press(s, k("Escape", "Escape"));
    check("pluma: Escape sin puntos vuelve a Seleccionar", (await tool(s)).includes("Seleccionar"), await tool(s));
    check("pluma: ningún lote ni deshacer", (await sentSince(s, from)).every((m) => m.type !== "ops" && m.type !== "undo"), await sentSince(s, from));
  }

  // ── Editar trazado ──
  await select(s, "hm-path");
  await press(s, k("Enter", "Enter"));
  check("trazado: ↵ entra en Editar trazado", await waitFor(s, `!!document.querySelector('[aria-label="Editar trazado"]')`));
  await press(s, k("a", "KeyA", "meta"));
  {
    const from = await mark(s);
    await press(s, { ...k("ArrowRight", "ArrowRight"), repeats: 6, up: false });
    await settle(s);
    const before = await count(s, from, "ops");
    await keyUp(s, "ArrowRight", "ArrowRight");
    await settle(s);
    const after = await count(s, from, "ops");
    check("trazado: → mantenida (6 repeticiones) no envía nada hasta soltar y luego un solo lote", before === 0 && after === 1, { before, after });
  }
  {
    // Lo mismo midiendo la geometría: 7 pulsaciones (1 + 6 repeticiones) = 7 px a la derecha; ⌘Z la devuelve.
    await press(s, k("z", "KeyZ", "meta"));
    const base = await pathPoints("hm-path");
    await press(s, { ...k("ArrowRight", "ArrowRight"), repeats: 6 });
    check("trazado: el empujón mueve todos los puntos 7 px (en ejes del lienzo)", await geometryIs("hm-path", shifted(base, 7)), { base, now: await pathPoints("hm-path") });
    await press(s, k("z", "KeyZ", "meta"));
    check("trazado: ⌘Z deshace el empujón entero de una vez", await geometryIs("hm-path", base), await pathPoints("hm-path"));
    await press(s, k("Z", "KeyZ", "meta", "shift"));
    await geometryIs("hm-path", shifted(base, 7));
  }
  {
    const from = await mark(s);
    await press(s, { ...k("ArrowDown", "ArrowDown", "shift"), up: false });
    await s.page.evaluate("window.dispatchEvent(new Event('blur')), window.dispatchEvent(new Event('focus')), true");
    await settle(s);
    await keyUp(s, "ArrowDown", "ArrowDown");
    await settle(s);
    check("trazado: ⇧↓ y pérdida de foco confirman el empujón una vez", (await count(s, from, "ops")) === 1, await sentSince(s, from));
  }
  await press(s, k("p", "KeyP"));
  {
    const p = await boxOf(s, "hm-path");
    const from = await mark(s);
    await clickAt(s, p.x + p.w + 80, p.y + p.h / 2);
    await press(s, k("z", "KeyZ", "meta"));
    await settle(s);
    check("trazado: ⌘Z con un punto pendiente lo quita sin deshacer el documento", (await count(s, from, "undo")) === 0, await sentSince(s, from));
    await press(s, k("z", "KeyZ", "meta"));
    await settle(s);
    check("trazado: ⌘Z sin punto pendiente deshace el documento (una vez)", (await count(s, from, "undo")) === 1, await sentSince(s, from));
    await press(s, k("Z", "KeyZ", "meta", "shift"));
  }
  await press(s, k("Escape", "Escape"));
  check("trazado: Escape 1 sale del submodo Pluma (sigue editando)", await barOpen(s, "Editar trazado"));
  await press(s, k("a", "KeyA", "meta"));
  await press(s, k("Escape", "Escape"));
  check("trazado: Escape 2 suelta los puntos (sigue editando)", await barOpen(s, "Editar trazado"));
  await press(s, k("Escape", "Escape"));
  check("trazado: Escape 3 sale del modo", !(await barOpen(s, "Editar trazado")));
  check("trazado: … y la capa sigue elegida (el Escape no llegó al editor)", js(await selection(s)) === js(["hm-path"]), await selection(s));

  // ── Recortar ──
  await select(s, "hm-img");
  await press(s, k("Enter", "Enter"));
  check("recorte: ↵ entra en Recortar", await waitFor(s, `!!document.querySelector('[aria-label="Recortar imagen"]')`));
  await waitFor(s, `!document.querySelector('[aria-label="Recortar imagen"] [aria-busy="true"]')`, 3000);
  await settle(s);
  {
    const from = await mark(s);
    await press(s, { ...k("ArrowRight", "ArrowRight"), repeats: 3 });
    await press(s, k("ArrowDown", "ArrowDown", "shift"));
    await press(s, k("Escape", "Escape"));
    await settle(s);
    check("recorte: flechas mueven la imagen sin lotes y Escape cancela sin tocar el documento", (await count(s, from, "ops")) === 0 && !(await barOpen(s, "Recortar imagen")), await sentSince(s, from));
    check("recorte: … y la imagen sigue elegida", js(await selection(s)) === js(["hm-img"]), await selection(s));
  }
  await press(s, k("Enter", "Enter"));
  await waitFor(s, `!!document.querySelector('[aria-label="Recortar imagen"]')`);
  await settle(s);
  {
    // Ventana más estrecha que la imagen: así la flecha tiene sitio para moverla (con imagen = ventana no se mueve).
    const h = await s.page.evaluate<{ x: number; y: number }>(`(() => { const r = document.querySelector('[data-jav-handle="crop-e"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await s.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: h.x, y: h.y, button: "none" });
    await s.page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: h.x, y: h.y, button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 6; i++) await s.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: h.x - i * 10, y: h.y, button: "left", buttons: 1 });
    await s.page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: h.x - 60, y: h.y, button: "left", buttons: 0, clickCount: 1 });
    await settle(s);
  }
  await press(s, k("ArrowLeft", "ArrowLeft"));
  const imgBefore = js(await nodeOf("hm-img"));
  await sends(s, "recorte: ↵ mantenido aplica una vez", { ...k("Enter", "Enter"), repeats: 3 }, "ops", 1);
  check("recorte: … y sale del modo", !(await barOpen(s, "Recortar imagen")));
  check("recorte: la imagen queda recortada en el documento", await until(async () => (await nodeOf("hm-img")).crop !== undefined || null, 4000).then(() => true, () => false), await nodeOf("hm-img"));
  await press(s, k("z", "KeyZ", "meta"));
  check("recorte: ⌘Z devuelve la imagen exactamente como estaba", await until(async () => js(await nodeOf("hm-img")) === imgBefore || null, 4000).then(() => true, () => false), { antes: imgBefore, ahora: await nodeOf("hm-img") });

  // ── Espacio mantenido: mano temporal y su limpieza ──
  await s.page.evaluate("document.activeElement?.blur(), true");
  await keyDown(s, " ", "Space");
  await frames(s);
  check("Espacio mantenido: mano temporal", (await cursorOf(s)) === "grab", await cursorOf(s));
  await keyUp(s, " ", "Space");
  await frames(s);
  check("Espacio soltado: vuelve el cursor", (await cursorOf(s)) !== "grab", await cursorOf(s));
  await keyDown(s, " ", "Space");
  await s.page.evaluate("window.dispatchEvent(new Event('blur')), window.dispatchEvent(new Event('focus')), true");
  await frames(s);
  check("Espacio + pérdida de foco (⌘Tab): sin mano pegada", (await cursorOf(s)) !== "grab", await cursorOf(s));
  await keyUp(s, " ", "Space");
  await keyDown(s, " ", "Space");
  await s.page.evaluate(`(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden; delete document.visibilityState;
    return true;
  })()`);
  await frames(s);
  check("Espacio + pestaña oculta: sin mano pegada", (await cursorOf(s)) !== "grab", await cursorOf(s));
  await keyUp(s, " ", "Space");
  await keyDown(s, " ", "Space");
  await frames(s);
  await s.page.evaluate(`window.__javWs.send(JSON.stringify({ type: "open", id: "hk" })), true`);
  await waitFor(s, `!!document.querySelector('[role=treeitem][data-layer-id="hk-path"]')`, 15_000);
  await settle(s);
  check("Espacio + cambio de documento: sin mano pegada", (await cursorOf(s)) !== "grab", await cursorOf(s));
  await keyUp(s, " ", "Space");
  await s.page.evaluate(`window.__javWs.send(JSON.stringify({ type: "open", id: "hm" })), true`);
  await waitFor(s, `!!document.querySelector('[role=treeitem][data-layer-id="hm-path"]')`, 15_000);
  await settle(s);
  await s.page.evaluate(`(() => { const i = document.createElement('input'); i.id = 'hm-field'; i.style.cssText = 'position:fixed;left:0;bottom:0;z-index:99999'; document.body.append(i); i.focus(); })()`);
  await press(s, k(" ", "Space"));
  const field = { value: await s.page.evaluate<string>(`document.getElementById('hm-field').value`), cursor: await cursorOf(s) };
  await keyDown(s, " ", "Space");
  await frames(s);
  field.cursor = await cursorOf(s);
  await keyUp(s, " ", "Space");
  check("Espacio en un campo escribe y no activa la mano", field.value === " " && field.cursor !== "grab", field);
  await s.page.evaluate("document.getElementById('hm-field').remove(), document.body.focus()");

  // ── Filas enfocadas de Capas y Páginas ──
  await select(s, "hm-s1");
  await s.page.evaluate(`document.querySelector('[role=treeitem][data-layer-id="hm-s2"]').focus()`);
  await press(s, k("F2", "F2"));
  check("fila de Capas: F2 renombra la fila enfocada", await waitFor(s, `document.activeElement?.tagName === 'INPUT' && !!document.activeElement.closest('[data-layer-id="hm-s2"]')`), await selection(s));
  await press(s, k("Escape", "Escape"));
  await settle(s);
  await s.page.evaluate(`document.querySelector('[role=treeitem][data-layer-id="hm-s2"]').focus()`);
  await press(s, k("F10", "F10", "shift"));
  check("fila de Capas: ⇧F10 elige la fila y abre su menú", (await menuOpen(s)) && js(await selection(s)) === js(["hm-s2"]), await selection(s));
  await closeLayers(s);
  const order = await pageOrder(s);
  await s.page.evaluate(`document.querySelector('[role=option][data-page-id=${js(order[0])}]').focus()`);
  await sends(s, "fila de Páginas: ⌥↓ mueve la página una vez", k("ArrowDown", "ArrowDown", "alt"), "ops", 1);
  check("fila de Páginas: … y cambia el orden", js(await pageOrder(s)) === js([order[1], order[0]]), await pageOrder(s));
  await s.page.evaluate(`document.querySelector('[role=option][data-page-id=${js(order[0])}]').focus()`);
  await sends(s, "fila de Páginas: ⌥↑ la devuelve", k("ArrowUp", "ArrowUp", "alt"), "ops", 1);
  await s.page.evaluate(`document.querySelector('[role=option][data-page-id=${js(order[0])}]').focus()`);
  await press(s, k("F2", "F2"));
  check("fila de Páginas: F2 renombra la página enfocada", await waitFor(s, `document.activeElement?.tagName === 'INPUT'`));
  await press(s, k("Escape", "Escape"));
  await s.page.evaluate("document.activeElement?.blur(), true");
}

// ── Teclas MANTENIDAS al entrar y salir de cada modo ────────────────────────────────────────────────────

const leakMark = () => s.page.evaluate<number>("window.__leak.length");
const leaksSince = (n: number) => s.page.evaluate<{ key: string; repeat: boolean }[]>(`window.__leak.slice(${n})`);
const MODK: Record<string, number> = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };
/** Pulsa y mantiene (sin soltar) con `repeats` repeticiones automáticas. */
const hold = (p: Press) => press(s, { ...p, up: false });
const letGo = async (p: Press) => {
  const modifiers = (p.mods ?? []).reduce((m, n) => m | MOD[n], 0);
  await s.page.send("Input.dispatchKeyEvent", { type: "keyUp", key: p.key, code: p.code, modifiers, windowsVirtualKeyCode: vk(p.code) });
  await frames(s);
};
const modifierKey = async (type: "rawKeyDown" | "keyUp", name: "Meta" | "Alt") => {
  await s.page.send("Input.dispatchKeyEvent", { type, key: name, code: `${name}Left`, modifiers: type === "keyUp" ? 0 : MODK[name], windowsVirtualKeyCode: name === "Meta" ? 91 : 18 });
  await frames(s);
};
/** Nada ejecutado (ni lotes ni deshacer) y ninguna repetición de la tecla llegó sin consumir al final del recorrido. */
async function quiet(name: string, from: number, leak: number, key: string) {
  await settle(s);
  const sent = (await sentSince(s, from)).filter((m) => m.type === "ops" || m.type === "undo" || m.type === "redo");
  const leaked = (await leaksSince(leak)).filter((l) => l.key === key && l.repeat);
  check(name, !sent.length && !leaked.length, { sent, leaked });
}

/**
 * Empujón del EDITOR con repeticiones que llegan juntas (hilo principal ocupado o repetición rápida del sistema):
 * cada pulsación mueve 1 px aunque el documento aún no haya confirmado la anterior, y cada ⌘Z deshace exactamente una.
 */
async function editorNudgeBurst() {
  await select(s, "hm-path");
  const base = await pathPoints("hm-path");
  const from = await mark(s);
  // Pulsación y 3 repeticiones en el mismo instante: sin esperar fotogramas ni ecos entre ellas.
  await s.page.evaluate(`(() => {
    const fire = (repeat) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', repeat, bubbles: true, cancelable: true }));
    document.body.focus(); fire(false); fire(true); fire(true); fire(true);
    document.body.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true }));
    return true;
  })()`);
  await settle(s);
  const ops = await count(s, from, "ops");
  check("empujón en ráfaga: 4 pulsaciones sin eco = 4 lotes y 4 px (ninguna se pierde)", ops === 4 && await geometryIs("hm-path", shifted(base, 4)), { ops, base, now: await pathPoints("hm-path") });
  const steps: number[] = [];
  for (let i = 0; i < 4; i++) {
    await press(s, k("z", "KeyZ", "meta"));
    await geometryIs("hm-path", shifted(base, 3 - i), 3000);
    steps.push((await pathPoints("hm-path"))[0]!.x - base[0]!.x);
  }
  check("empujón en ráfaga: cada ⌘Z deshace exactamente 1 px (3, 2, 1, 0)", js(steps) === js([3, 2, 1, 0]), { steps });
  // Justo después (dentro del plazo de los ecos): una pulsación nueva parte de donde dejó el último ⌘Z.
  await press(s, k("ArrowRight", "ArrowRight"));
  check("empujón tras deshacer la ráfaga: 1 px desde la posición deshecha (lo pendiente no revive)", await geometryIs("hm-path", shifted(base, 1)), { base, now: await pathPoints("hm-path") });
  await press(s, k("z", "KeyZ", "meta"));
  await geometryIs("hm-path", base);
}

async function heldKeys() {
  await s.page.evaluate("document.activeElement?.blur(), document.body.focus(), true");
  await press(s, k("v", "KeyV"));

  // Pluma: ⌫ mantenido quita el punto y sus repeticiones no borran la selección del editor.
  await select(s, "hm-s1");
  await press(s, k("p", "KeyP"));
  const s1 = await boxOf(s, "hm-s1");
  await clickAt(s, s1.x + s1.w + 60, s1.y + s1.h + 260);
  {
    const from = await mark(s), leak = await leakMark();
    await hold({ ...k("Backspace", "Backspace"), repeats: 4 });
    await letGo(k("Backspace", "Backspace"));
    await quiet("mantenido · Pluma: ⌫ quita el punto y sus repeticiones no borran la selección", from, leak, "Backspace");
  }
  await press(s, k("Escape", "Escape"));
  check("mantenido · Pluma: y Escape sale después", (await tool(s)).includes("Seleccionar"), await tool(s));

  // Editar trazado: ↵ mantenido entra y no sale; Esc mantenido suelta los puntos y no sale.
  await select(s, "hm-path");
  {
    const from = await mark(s), leak = await leakMark();
    await hold({ ...k("Enter", "Enter"), repeats: 4 });
    await letGo(k("Enter", "Enter"));
    check("mantenido · Trazado: ↵ entra en Editar trazado y sus repeticiones no salen", await barOpen(s, "Editar trazado"));
    await quiet("mantenido · Trazado: … sin lotes ni repeticiones sin consumir", from, leak, "Enter");
  }
  await press(s, k("a", "KeyA", "meta"));
  {
    const from = await mark(s), leak = await leakMark();
    await hold({ ...k("Escape", "Escape"), repeats: 4 });
    await letGo(k("Escape", "Escape"));
    check("mantenido · Trazado: Esc suelta los puntos y sus repeticiones no bajan la escalera (sigue editando)", await barOpen(s, "Editar trazado"));
    await quiet("mantenido · Trazado: … sin lotes ni repeticiones sin consumir", from, leak, "Escape");
  }
  // ⌘ pulsado: macOS no envía el keyup de la flecha; soltar ⌘ confirma el empujón (una vez). El keyup de la
  // flecha NO llega nunca (como en macOS): lo que sigue comprueba que no queda un dueño perdido.
  await press(s, k("a", "KeyA", "meta"));
  {
    const base = await pathPoints("hm-path");
    const from = await mark(s);
    await hold({ ...k("ArrowLeft", "ArrowLeft"), repeats: 3 });
    await modifierKey("rawKeyDown", "Meta");
    await modifierKey("keyUp", "Meta");
    await settle(s);
    const n = await count(s, from, "ops");
    check("mantenido · Trazado: ← con ⌘ (sin keyup de la flecha) confirma al soltar ⌘, un solo lote de 4 px", n === 1 && await geometryIs("hm-path", shifted(base, -4)), { alSoltarCmd: n, base, now: await pathPoints("hm-path") });
  }
  await press(s, k("Escape", "Escape"));
  await press(s, k("Escape", "Escape"));
  check("mantenido · Trazado: Escape sale después", !(await barOpen(s, "Editar trazado")));
  {
    // Pulsación NUEVA de ← en el editor, tras el keyup perdido: es del editor y repite (1 + 3 = 4 lotes, 4 px).
    // Repeticiones a ~35 ms, como la repetición real del teclado (el editor mueve sobre el documento ya confirmado).
    await select(s, "hm-path");
    const base = await pathPoints("hm-path");
    const from = await mark(s), leak = await leakMark();
    await hold(k("ArrowLeft", "ArrowLeft"));
    for (let i = 0; i < 3; i++) {
      await new Promise((r) => setTimeout(r, 35));
      await s.page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37, autoRepeat: true });
      await frames(s);
    }
    await letGo(k("ArrowLeft", "ArrowLeft"));
    await settle(s);
    const ops = await count(s, from, "ops");
    check("keyup perdido: una pulsación nueva de ← en el editor mueve la capa 4 veces (no la traga el dueño viejo)", ops === 4 && await geometryIs("hm-path", shifted(base, -4)), { ops, base, leaked: await leaksSince(leak), now: await pathPoints("hm-path") });
    let undos = 0;
    while (undos < 4 && js(await pathPoints("hm-path")) !== js(base)) {
      await press(s, k("z", "KeyZ", "meta"));
      undos++;
      await settle(s);
    }
    check("keyup perdido: … y ⌘Z la devuelve exactamente (sin pasarse)", js(await pathPoints("hm-path")) === js(base), { undos, now: await pathPoints("hm-path") });
  }
  await press(s, k("z", "KeyZ", "meta"));

  // Flecha pulsada en el editor y ↵ a la vez: dentro del trazado, sus REPETICIONES (sin pulsación nueva) no empujan.
  await select(s, "hm-path");
  {
    await hold({ ...k("ArrowRight", "ArrowRight") });
    await press(s, k("Enter", "Enter"));
    await waitFor(s, `!!document.querySelector('[aria-label="Editar trazado"]')`);
    await press(s, k("a", "KeyA", "meta"));
    await settle(s);
    const base = await pathPoints("hm-path");
    const from = await mark(s);
    for (let i = 0; i < 3; i++) await s.page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39, autoRepeat: true });
    await letGo(k("ArrowRight", "ArrowRight"));
    await settle(s);
    check("mantenido · Trazado: las repeticiones de una flecha que empezó en el editor no empujan puntos", (await count(s, from, "ops")) === 0 && js(await pathPoints("hm-path")) === js(base), { ops: await count(s, from, "ops"), base, now: await pathPoints("hm-path") });
    await press(s, k("Escape", "Escape"));
    await press(s, k("Escape", "Escape"));
    await press(s, k("z", "KeyZ", "meta"));
  }

  // Otro participante cambia el trazado mientras se mantiene la flecha: el empujón viejo no pisa su cambio.
  await select(s, "hm-path");
  await press(s, k("Enter", "Enter"));
  await waitFor(s, `!!document.querySelector('[aria-label="Editar trazado"]')`);
  await press(s, k("a", "KeyA", "meta"));
  {
    const from = await mark(s);
    await hold({ ...k("ArrowRight", "ArrowRight"), repeats: 3 });
    const remote = await nodeOf("hm-path");
    const paths = structuredClone(remote.paths);
    paths[0]!.points[1]!.y = 42;
    await s.rpc("batch", { ops: [{ op: "update", id: "hm-path", props: { paths } }] });
    await settle(s);
    for (let i = 0; i < 2; i++) await s.page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39, autoRepeat: true });
    await letGo(k("ArrowRight", "ArrowRight"));
    await settle(s);
    const after = await nodeOf("hm-path");
    const said = await s.page.evaluate<boolean>(`[...document.querySelectorAll('[role=status]')].some(e => e.textContent.includes('Otro participante cambió el trazado'))`);
    check("concurrente: el cambio de otro participante sobrevive al soltar la flecha (sin lote del empujón viejo)", after.paths[0]!.points[1]!.y === 42 && js(after.paths) === js(paths) && (await count(s, from, "ops")) === 0, { enviados: await count(s, from, "ops"), after: after.paths });
    check("concurrente: … y se anuncia que el movimiento se descartó", said);
    const base = await pathPoints("hm-path");
    await press(s, k("ArrowRight", "ArrowRight"));
    check("concurrente: una pulsación nueva mueve sobre la geometría nueva (1 px)", await geometryIs("hm-path", shifted(base, 1)), { base, now: await pathPoints("hm-path") });
  }
  await press(s, k("Escape", "Escape"));
  await press(s, k("Escape", "Escape"));

  // Flecha mantenida en Editar trazado y cambio de documento: en el otro documento, sus repeticiones no empujan.
  await select(s, "hm-path");
  await press(s, k("Enter", "Enter"));
  await waitFor(s, `!!document.querySelector('[aria-label="Editar trazado"]')`);
  await press(s, k("a", "KeyA", "meta"));
  await hold({ ...k("ArrowRight", "ArrowRight"), repeats: 1 });
  await s.page.evaluate(`window.__javWs.send(JSON.stringify({ type: "open", id: "hk" })), true`);
  if (await waitFor(s, `!!document.querySelector('[role=treeitem][data-layer-id="hk-path"]')`, 15_000)) {
    await settle(s);
    await select(s, "hk-path");
    await press(s, k("Enter", "Enter"));
    await waitFor(s, `!!document.querySelector('[aria-label="Editar trazado"]')`);
    await press(s, k("a", "KeyA", "meta"));
    await settle(s);
    const base = await pathPoints("hk-path");
    const from = await mark(s);
    for (let i = 0; i < 3; i++) await s.page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39, autoRepeat: true });
    await letGo(k("ArrowRight", "ArrowRight"));
    await settle(s);
    check("otro documento: la flecha mantenida desde el anterior no empuja el trazado nuevo (hace falta pulsar)", (await count(s, from, "ops")) === 0 && js(await pathPoints("hk-path")) === js(base), { ops: await count(s, from, "ops"), base, now: await pathPoints("hk-path") });
    await press(s, k("Escape", "Escape"));
    await press(s, k("Escape", "Escape"));
  } else check("otro documento: se abre", false);
  await s.page.evaluate(`window.__javWs.send(JSON.stringify({ type: "open", id: "hm" })), true`);
  await waitFor(s, `!!document.querySelector('[role=treeitem][data-layer-id="hm-path"]')`, 15_000);
  await settle(s);

  // Recortar: ↵ mantenido entra y no aplica ni sale.
  await select(s, "hm-img");
  {
    const from = await mark(s), leak = await leakMark();
    await hold({ ...k("Enter", "Enter"), repeats: 4 });
    await letGo(k("Enter", "Enter"));
    check("mantenido · Recorte: ↵ entra en Recortar y sus repeticiones no aplican ni salen", await barOpen(s, "Recortar imagen"));
    await quiet("mantenido · Recorte: … sin lotes ni repeticiones sin consumir", from, leak, "Enter");
  }
  {
    const from = await mark(s), leak = await leakMark();
    await hold({ ...k("Escape", "Escape"), repeats: 4 });
    await letGo(k("Escape", "Escape"));
    check("mantenido · Recorte: Esc cancela y la imagen sigue elegida", !(await barOpen(s, "Recortar imagen")) && js(await selection(s)) === js(["hm-img"]), await selection(s));
    await quiet("mantenido · Recorte: … sin lotes ni repeticiones sin consumir", from, leak, "Escape");
  }

  // Aviso de confirmación: ⌫ mantenido no confirma; Esc mantenido lo cierra y nada más.
  await select(s, "hm-s1", "hm-s2");
  {
    const from = await mark(s), leak = await leakMark();
    await hold({ ...k("Backspace", "Backspace"), repeats: 4 });
    await letGo(k("Backspace", "Backspace"));
    check("mantenido · Aviso: ⌫ pide confirmación y sus repeticiones no la dan", await confirmOpen(s));
    await quiet("mantenido · Aviso: … sin lotes", from, leak, "Backspace");
  }
  {
    const from = await mark(s), leak = await leakMark();
    await hold({ ...k("Escape", "Escape"), repeats: 4 });
    await letGo(k("Escape", "Escape"));
    check("mantenido · Aviso: Esc lo cierra y la selección sigue", !(await confirmOpen(s)) && (await selection(s)).length === 2, await selection(s));
    await quiet("mantenido · Aviso: … sin repeticiones sin consumir", from, leak, "Escape");
  }

  // Menú contextual: Esc mantenido lo cierra y no sube al contenedor.
  await select(s, "hm-s1r");
  await press(s, k("F10", "F10", "shift"));
  await waitFor(s, `!!document.querySelector('[role=menu]')`);
  {
    const from = await mark(s), leak = await leakMark();
    await hold({ ...k("Escape", "Escape"), repeats: 4 });
    await letGo(k("Escape", "Escape"));
    check("mantenido · Menú: Esc lo cierra y la capa sigue elegida (no sube al contenedor)", !(await menuOpen(s)) && js(await selection(s)) === js(["hm-s1r"]), await selection(s));
    await quiet("mantenido · Menú: … sin repeticiones sin consumir", from, leak, "Escape");
  }

  // Renombrar desde la fila: Esc mantenido cancela el nombre y no sube al contenedor.
  await select(s, "hm-s1r");
  await s.page.evaluate(`document.querySelector('[role=treeitem][data-layer-id="hm-s1r"]').focus()`);
  await press(s, k("F2", "F2"));
  await waitFor(s, `document.activeElement?.tagName === 'INPUT'`);
  {
    const from = await mark(s), leak = await leakMark();
    await hold({ ...k("Escape", "Escape"), repeats: 4 });
    await letGo(k("Escape", "Escape"));
    check("mantenido · Renombrar: Esc cancela y la capa sigue elegida", (await s.page.evaluate<string>("document.activeElement?.tagName ?? ''")) !== "INPUT" && js(await selection(s)) === js(["hm-s1r"]), await selection(s));
    await quiet("mantenido · Renombrar: … sin repeticiones sin consumir", from, leak, "Escape");
  }
  await s.page.evaluate("document.activeElement?.blur(), document.body.focus(), true");

  // Interactuar: Espacio mantenido es la mano temporal y se suelta.
  await press(s, k("i", "KeyI"));
  await keyDown(s, " ", "Space");
  await frames(s);
  const grabI = await cursorOf(s);
  await keyUp(s, " ", "Space");
  await frames(s);
  check("mantenido · Interactuar: Espacio es la mano temporal y se suelta", grabI === "grab" && (await cursorOf(s)) !== "grab", { grabI, after: await cursorOf(s) });
  await press(s, k("v", "KeyV"));

  // Inicio encima: Espacio pulsado en el editor y soltado con Inicio abierto no deja la mano pegada.
  await keyDown(s, " ", "Space");
  await frames(s);
  await s.page.evaluate(`document.querySelector('[data-jav-home-trigger]').click()`);
  if (await waitFor(s, `!!document.querySelector('[data-jav-home]')`, 15_000)) {
    await settle(s);
    await keyUp(s, " ", "Space");
    for (let i = 0; i < 3 && await s.page.evaluate<boolean>(`!!document.querySelector('[data-jav-home]')`); i++) await press(s, k("Escape", "Escape"));
    await waitFor(s, `!document.querySelector('[data-jav-home]')`, 5000);
    await settle(s);
    check("mantenido · Inicio: Espacio soltado con Inicio encima no deja la mano pegada", (await cursorOf(s)) !== "grab", await cursorOf(s));
  } else check("mantenido · Inicio se abre", false);

  // ⌥ mantenida (cursor de Zoom): perder el foco y cambiar de documento la sueltan.
  await press(s, k("z", "KeyZ"));
  await modifierKey("rawKeyDown", "Alt");
  const zoomOut = await cursorOf(s);
  await s.page.evaluate("window.dispatchEvent(new Event('blur')), window.dispatchEvent(new Event('focus')), true");
  await frames(s);
  const afterBlur = await cursorOf(s);
  await modifierKey("keyUp", "Alt");
  check("mantenido · ⌥ con Zoom: aleja mientras se mantiene y perder el foco la suelta", zoomOut === "zoom-out" && afterBlur === "zoom-in", { zoomOut, afterBlur });
  await modifierKey("rawKeyDown", "Alt");
  await s.page.evaluate(`window.__javWs.send(JSON.stringify({ type: "open", id: "hk" })), true`);
  await waitFor(s, `!!document.querySelector('[role=treeitem][data-layer-id="hk-path"]')`, 15_000);
  await settle(s);
  check("mantenido · ⌥ + cambio de documento: sin cursor de alejar pegado", (await cursorOf(s)) !== "zoom-out", await cursorOf(s));
  await modifierKey("keyUp", "Alt");
  await press(s, k("v", "KeyV"));
}

// ── Corrida ─────────────────────────────────────────────────────────────────────────────────────────────

const s = await startSession({ docs: { hk: modesFixture("hk"), hm: modesFixture("hm") }, distDir });
try {
  await s.open(INIT);
  await settle(s);
  await canvasModes();
  await editorNudgeBurst();
  await heldKeys();
  check("sin errores de JavaScript en la página", s.page.errors.length === 0, s.page.errors);
} catch (err) {
  check("la comprobación terminó sin excepción", false, { error: String(err instanceof Error ? err.stack : err), page: s.page.errors, console: s.page.console.slice(-10) });
} finally {
  await s.close();
}
const failed = results.filter((r) => !r.ok);
console.log(`${results.length - failed.length}/${results.length} comprobaciones OK`);
if (jsonOut) await writeFile(jsonOut, JSON.stringify(results, null, 1));
if (failed.length) process.exitCode = 1;
