/**
 * Atajos del editor e Inicio en un Chrome real, con servidor, documentos y perfil aislados
 * (`scripts/benchmark/harness.ts`). Fase 2 de la centralización con TanStack Hotkeys: comprueba que cada grupo de
 * comandos se ejecuta EXACTAMENTE una vez por pulsación (cuenta los mensajes que el editor envía por WebSocket y los
 * efectos en la interfaz), la protección al escribir en cada tipo de campo, el editor inerte detrás de Inicio y de un
 * modal, Interactuar, el cambio de documento, perder el foco con una tecla pulsada y eventos de teclados español y
 * AZERTY. No usa ganchos internos de la app: se puede ejecutar contra otra rama (`--dist` de su build) para comparar.
 *
 *   command npm run build && CHROME_PATH=… npx tsx scripts/check-editor-hotkeys.ts [--dist <dir>] [--json <archivo>]
 *
 * Sale con 1 si falla una comprobación o hay errores de JavaScript en la página.
 */
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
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
function fixture(prefix: string): JavDocument {
  const doc = benchmarkDocument(1);
  const page = doc.pages[0]!;
  page.children = [
    { id: `${prefix}-f1`, type: "frame", name: "Marco", x: 0, y: 0, width: 400, height: 200, fill: "#FFFFFF", children: [rect(`${prefix}-a`, 10), rect(`${prefix}-b`, 120)] } as unknown as JavNode,
    rect(`${prefix}-c`, 500), rect(`${prefix}-d`, 620),
    { id: `${prefix}-t`, type: "text", name: "Texto", x: 0, y: 300, width: 200, height: 40, text: "Hola", fontSize: 16, color: "#111111" } as unknown as JavNode,
  ];
  doc.pages.push({ id: `${prefix}-p2`, name: "Página 2", children: [rect(`${prefix}-p2r`, 0)] } as unknown as JavDocument["pages"][number]);
  return doc;
}

/**
 * Registra lo que el editor envía por su WebSocket (tipo, documento, intención y las ops resumidas) y, en la fase de
 * cada pulsación, si acabó anulada tras todo el despacho. Sin tocar la app.
 */
const INIT = `(() => {
  window.__sent = [];
  window.__keys = [];
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    window.__javWs = this;
    try { const m = JSON.parse(data); window.__sent.push({ type: m.type, docId: m.docId ?? null, intent: m.intent ?? null, ops: m.ops ? JSON.stringify(m.ops).slice(0, 4000) : null }); } catch {}
    return send.call(this, data);
  };
  // En captura (Inicio para la propagación en #root) y leído al terminar el despacho: lo que quedó anulado.
  addEventListener('keydown', (e) => { const r = { code: e.code, repeat: e.repeat, prevented: false }; window.__keys.push(r); setTimeout(() => { r.prevented = e.defaultPrevented; }); }, true);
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
interface Sent { type: string; docId: string | null; intent: string | null; ops: string | null }
const sentSince = (s: Session, from: number) => s.page.evaluate<Sent[]>(`window.__sent.slice(${from})`);
const keysSince = (s: Session, from: number) => s.page.evaluate<{ code: string; repeat: boolean; prevented: boolean }[]>(`window.__keys.slice(${from})`);
const keyMark = (s: Session) => s.page.evaluate<number>("window.__keys.length");
const layerIds = (s: Session) => s.page.evaluate<string[]>(`[...document.querySelectorAll('[role=treeitem]')].map(r => r.dataset.layerId)`);
const count = async (s: Session, from: number, type: string) => (await sentSince(s, from)).filter((m) => m.type === type).length;
/** Herramienta activa según la barra (botón suelto o grupo con su herramienta elegida). */
const tool = (s: Session) => s.page.evaluate<string>(`[...document.querySelectorAll('[role=group][aria-label^="Herramientas"] [aria-pressed="true"]')]
  .map(b => (b.getAttribute('aria-description') ?? '').replace('Herramienta activa: ', '') || b.getAttribute('aria-label'))
  .filter(t => !/^(Persona|Seguir)/.test(t ?? '')).join('|')`);
const selection = (s: Session) => s.page.evaluate<string[]>(`[...document.querySelectorAll('[role=treeitem][aria-selected="true"]')].map(r => r.dataset.layerId)`);
const zoom = (s: Session) => s.page.evaluate<string>(`document.querySelector('[role=group][aria-label="Zoom"] button[aria-label^="Zoom "]')?.textContent ?? ''`);
const visible = (s: Session, sel: string) => s.page.evaluate<boolean>(`(() => { const e = document.querySelector(${js(sel)}); return !!e && e.getClientRects().length > 0 && !e.closest('[hidden]'); })()`);
const pageName = (s: Session) => s.page.evaluate<string>(`document.querySelector('[data-jav-world]')?.closest('[data-page-id]')?.dataset.pageId ?? [...document.querySelectorAll('[role=treeitem]')].map(r => r.dataset.layerId).join(',')`);

/**
 * Selecciona por el árbol de Capas con una interacción por fila (cada clic en su propio fotograma, esperando a que
 * la fila esté pintada y elegida). Si la selección no llega a ser exactamente `ids`, la corrida falla.
 */
async function select(s: Session, ...ids: string[]) {
  for (const [i, id] of ids.entries()) {
    const row = `document.querySelector('[role="treeitem"][data-layer-id=' + ${js(js(id))} + ']')`;
    if (!(await waitFor(s, `!!${row}`, 5000))) throw new Error(`select: no hay fila para ${id}`);
    await s.page.evaluate(`${row}.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: ${i > 0} })), true`);
    await frames(s, 2);
    const want = js(ids.slice(0, i + 1).sort());
    const ok = await waitFor(s, `JSON.stringify([...document.querySelectorAll('[role=treeitem][aria-selected="true"]')].map(r => r.dataset.layerId).sort()) === ${js(want)}`, 5000);
    if (!ok) throw new Error(`select: se esperaba ${want} y hay ${js(await selection(s))}`);
  }
  // Fuera del árbol: el foco en una fila no debe decidir la prueba (salvo cuando se prueba a propósito).
  await s.page.evaluate("document.activeElement?.blur(), document.body.focus()");
}
async function setTool(s: Session, code: string, key: string) {
  await press(s, k(key, code));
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

interface OpExpect { intent?: RegExp; ids?: string[] }
/** Pulsa y cuenta mensajes de `type` (exactamente `n`); con `want`, el lote es el esperado (intención y capas). */
async function sends(s: Session, name: string, p: Press, type: string, n: number, want?: OpExpect) {
  const from = await mark(s);
  await press(s, p);
  await settle(s);
  const got = (await sentSince(s, from)).filter((m) => m.type === type);
  const op = got[0];
  const okOp = !want || (!!op && (!want.intent || want.intent.test(op.intent ?? "")) && (want.ids ?? []).every((id) => (op.ops ?? "").includes(JSON.stringify(id))));
  check(`${name}: ${n} × «${type}»${want ? " con el lote esperado" : ""}`, got.length === n && okOp, { n: got.length, sent: got.map((m) => ({ intent: m.intent, ops: m.ops?.slice(0, 300) })) });
}
/** Deshace y espera a que el documento confirmado vuelva al estado pedido (no un tiempo fijo). */
async function undoUntil(s: Session, expr: string, name: string) {
  await press(s, k("z", "KeyZ", "meta"));
  if (!(await waitFor(s, expr, 8000))) throw new Error(`deshacer «${name}»: el documento no volvió a su estado`);
}
const hasLayer = (id: string) => `!!document.querySelector('[role=treeitem][data-layer-id=${js(id)}]')`;
const rootsAre = (ids: string[]) => `(() => { const r = [...document.querySelectorAll('[role=treeitem][aria-level="1"]')].map(e => e.dataset.layerId); return ${js(ids)}.every(id => r.includes(id)); })()`;

// ── Corrida ─────────────────────────────────────────────────────────────────────────────────────────────

const s = await startSession({ docs: { hk: fixture("hk"), hk2: fixture("h2") }, distDir });
try {
  await s.open(INIT);
  await settle(s);
  const docOf = async () => (await sentSince(s, 0)).map((m) => m.docId).filter(Boolean).pop() ?? null;

  // ── Herramientas ──
  for (const [code, key, label] of [["KeyF", "f", "Frame"], ["KeyR", "r", "Rectángulo"], ["KeyO", "o", "Elipse"], ["KeyT", "t", "Texto"],
    ["KeyK", "k", "Escala"], ["KeyH", "h", "Mano"], ["KeyZ", "z", "Zoom"], ["KeyL", "l", "Línea"], ["KeyN", "n", "Nota"], ["KeyV", "v", "Seleccionar"]] as const) {
    await setTool(s, code, key);
    const t = await tool(s);
    check(`herramienta ${key.toUpperCase()} → ${label}`, t.includes(label), t);
  }
  await press(s, k("L", "KeyL", "shift"));
  check("⇧L → Flecha", (await tool(s)).includes("Flecha"), await tool(s));
  await press(s, k("F", "KeyF", "shift"));
  check("⇧F (modificador de más) ya no cambia la herramienta", (await tool(s)).includes("Flecha"), await tool(s));
  await press(s, k("Escape", "Escape"));
  check("Escape con otra herramienta vuelve a Seleccionar", (await tool(s)).includes("Seleccionar"), await tool(s));

  // ── Selección ──
  await press(s, k("a", "KeyA", "meta"));
  check("⌘A selecciona todo (raíces de la página)", (await selection(s)).length >= 4, await selection(s));
  await select(s, "hk-a");
  await press(s, k("Escape", "Escape"));
  check("Escape con Seleccionar sube al contenedor", js(await selection(s)) === js(["hk-f1"]), await selection(s));
  await press(s, k("Enter", "Enter"));
  check("Enter entra en el primer hijo", js(await selection(s)) === js(["hk-a"]), await selection(s));
  await select(s, "hk-c");
  await press(s, k("a", "KeyA", "meta", "alt"));
  check("⌥⌘A selecciona similares", (await selection(s)).length >= 2, await selection(s));
  await select(s, "hk-c");
  await press(s, k("F10", "F10", "shift"));
  await waitFor(s, `!!document.querySelector('[role=menu]')`);
  const topMenus = `[...document.querySelectorAll('[role=menu]')].filter(m => !m.parentElement?.closest('[role=menu]')).length`;
  check("⇧F10 abre el menú de acciones (una vez)", await s.page.evaluate<number>(topMenus) === 1, await s.page.evaluate<number>(topMenus));
  await press(s, k("Escape", "Escape"));
  await press(s, k("ContextMenu", "ContextMenu"));
  check("tecla Menú abre el menú de acciones", await visible(s, "[role=menu]"));
  await press(s, k("Escape", "Escape"));
  await settle(s);

  // ── Edición: una pulsación = un lote, y el lote correcto ──
  const nLayers = async () => (await layerIds(s)).length;
  const layersAre = (n: number) => `document.querySelectorAll('[role=treeitem]').length === ${n}`;
  const base = await nLayers();
  await select(s, "hk-c");
  await sends(s, "⌘D duplica", k("d", "KeyD", "meta"), "ops", 1, { intent: /Duplicar/, ids: ["hk-c"] });
  await waitFor(s, layersAre(base + 1), 8000);
  await sends(s, "⌘D mantenido (5 repeticiones) duplica una vez", { ...k("d", "KeyD", "meta"), repeats: 5 }, "ops", 1, { intent: /Duplicar/ });
  {
    const kf = await keyMark(s);
    await press(s, { ...k("d", "KeyD", "meta"), repeats: 2 });
    const held = (await keysSince(s, kf)).filter((e) => e.code === "KeyD").map((e) => e.prevented);
    check("⌘D mantenido: cada repetición queda anulada (el navegador no recibe ⌘D)", js(held) === js([true, true, true]), held);
  }
  await waitFor(s, layersAre(base + 3), 8000);
  await sends(s, "Ctrl+D también duplica («⌘ o Ctrl»)", k("d", "KeyD", "ctrl"), "ops", 1, { intent: /Duplicar/ });
  await sends(s, "⇧⌘D (modificador de más) no duplica", k("D", "KeyD", "meta", "shift"), "ops", 0);
  const doc1 = await docOf();
  await waitFor(s, layersAre(base + 4), 8000);
  {
    const from = await mark(s);
    await undoUntil(s, layersAre(base + 3), "duplicar");
    const undos = (await sentSince(s, from)).filter((m) => m.type === "undo");
    check("⌘Z deshace una vez con la identidad del documento visible", undos.length === 1 && undos[0]!.docId === doc1, undos);
  }
  await sends(s, "Ctrl+Z también deshace", k("z", "KeyZ", "ctrl"), "undo", 1);
  check("… y el documento confirma el deshacer", await waitFor(s, layersAre(base + 2), 8000));
  await sends(s, "⇧⌘Z rehace", k("Z", "KeyZ", "meta", "shift"), "redo", 1);
  check("… y el documento confirma el rehacer", await waitFor(s, layersAre(base + 3), 8000));
  await sends(s, "⌘Y rehace", k("y", "KeyY", "meta"), "redo", 1);
  check("… y el documento confirma el rehacer", await waitFor(s, layersAre(base + 4), 8000));
  await sends(s, "⌘Z mantenido repite (historial)", { ...k("z", "KeyZ", "meta"), repeats: 3 }, "undo", 4);
  check("… y el documento vuelve al estado inicial", await waitFor(s, layersAre(base), 8000));
  await select(s, "hk-d");
  await sends(s, "→ mueve la selección", k("ArrowRight", "ArrowRight"), "ops", 1, { ids: ["hk-d"] });
  await sends(s, "→ mantenida repite (3 repeticiones = 4 lotes)", { ...k("ArrowRight", "ArrowRight"), repeats: 3 }, "ops", 4);
  await sends(s, "⇧→ mueve con paso mayor", k("ArrowRight", "ArrowRight", "shift"), "ops", 1, { ids: ["hk-d"] });
  await sends(s, "⇧H voltea", k("H", "KeyH", "shift"), "ops", 1, { ids: ["hk-d"] });
  await sends(s, "⇧V voltea", k("V", "KeyV", "shift"), "ops", 1, { ids: ["hk-d"] });
  await sends(s, "⌘] sube una capa", k("]", "BracketRight", "meta"), "ops", 1, { intent: /Ordenar/ });
  await sends(s, "⌥⌘[ envía al fondo", k("“", "BracketLeft", "meta", "alt"), "ops", 1, { intent: /Ordenar/ });
  await sends(s, "⇧⌘H oculta", k("H", "KeyH", "meta", "shift"), "ops", 1, { ids: ["hk-d"] });
  await sends(s, "⇧⌘H otra vez muestra", k("H", "KeyH", "meta", "shift"), "ops", 1, { ids: ["hk-d"] });
  await sends(s, "⇧⌘L bloquea", k("L", "KeyL", "meta", "shift"), "ops", 1, { ids: ["hk-d"] });
  await sends(s, "⇧⌘L desbloquea", k("L", "KeyL", "meta", "shift"), "ops", 1, { ids: ["hk-d"] });
  await select(s, "hk-c", "hk-d");
  await sends(s, "⌘G agrupa c y d", k("g", "KeyG", "meta"), "ops", 1, { ids: ["hk-c", "hk-d"] });
  check("… el documento tiene c y d dentro de un grupo nuevo", await waitFor(s, `!${rootsAre(["hk-c"])} && !${rootsAre(["hk-d"])}`, 8000));
  await sends(s, "⇧⌘G desagrupa", k("G", "KeyG", "meta", "shift"), "ops", 1);
  check("… c y d vuelven a la raíz", await waitFor(s, rootsAre(["hk-c", "hk-d"]), 8000));
  await select(s, "hk-c", "hk-d");
  await sends(s, "⌥⌘G envuelve en frame (mantenido: una vez)", { ...k("©", "KeyG", "meta", "alt"), repeats: 3 }, "ops", 1, { ids: ["hk-c", "hk-d"] });
  await waitFor(s, `!${rootsAre(["hk-c"])}`, 8000);
  await undoUntil(s, rootsAre(["hk-c", "hk-d"]), "envolver");
  await select(s, "hk-c", "hk-d");
  await sends(s, "⌥⇧U une la selección", k("Dead", "KeyU", "alt", "shift"), "ops", 1, { ids: ["hk-c", "hk-d"] });
  await waitFor(s, `!${hasLayer("hk-d")}`, 8000);
  await undoUntil(s, `${hasLayer("hk-c")} && ${hasLayer("hk-d")}`, "unir");
  await select(s, "hk-c");
  await sends(s, "⌘E convierte en trazado", k("e", "KeyE", "meta"), "ops", 1, { intent: /trazado/, ids: ["hk-c"] });
  await settle(s);
  await undoUntil(s, hasLayer("hk-c"), "convertir en trazado");
  await select(s, "hk-f1");
  await sends(s, "⌥⌘K crea componente (mejora: ⌥K escribe «˚» en Mac)", k("˚", "KeyK", "meta", "alt"), "ops", 1, { intent: /Crear componente/, ids: ["hk-f1"] });
  await settle(s);
  await undoUntil(s, hasLayer("hk-f1"), "crear componente");
  await select(s, "hk-c", "hk-d");
  await sends(s, "⌃⌘M usa como máscara", k("m", "KeyM", "ctrl", "meta"), "ops", 1, { ids: ["hk-c", "hk-d"] });
  await waitFor(s, `!${rootsAre(["hk-c"])}`, 8000);
  await undoUntil(s, rootsAre(["hk-c", "hk-d"]), "máscara");
  await select(s, "hk-c");
  await press(s, k("F2", "F2"));
  check("F2 renombra la capa (campo de nombre)", await waitFor(s, `document.activeElement?.tagName === 'INPUT'`));
  await press(s, k("Escape", "Escape"));
  await select(s, "hk-d");
  await sends(s, "Supr borra d", k("Delete", "Delete"), "ops", 1, { intent: /Borrar/, ids: ["hk-d"] });
  await waitFor(s, `!${hasLayer("hk-d")}`, 8000);
  await undoUntil(s, hasLayer("hk-d"), "borrar");
  await select(s, "hk-d");
  await sends(s, "⌫ mantenido borra una vez", { ...k("Backspace", "Backspace"), repeats: 4 }, "ops", 1, { intent: /Borrar/, ids: ["hk-d"] });
  await waitFor(s, `!${hasLayer("hk-d")}`, 8000);
  await undoUntil(s, hasLayer("hk-d"), "borrar");

  // ── Perder el foco con una tecla pulsada ──
  await select(s, "hk-d");
  {
    const from = await mark(s);
    await press(s, { ...k("Backspace", "Backspace"), up: false });
    await s.page.evaluate("window.dispatchEvent(new Event('blur')), window.dispatchEvent(new Event('focus')), true");
    await waitFor(s, `!${hasLayer("hk-d")}`, 8000);
    await undoUntil(s, hasLayer("hk-d"), "borrar tras perder el foco");
    await select(s, "hk-d");
    await press(s, k("Backspace", "Backspace"));
    await settle(s);
    const ops = (await sentSince(s, from)).filter((m) => m.type === "ops").length;
    check("⌫ pulsado sin soltar, pérdida de foco y otra pulsación: dos borrados (la segunda no se pierde)", ops === 2, { ops });
    await waitFor(s, `!${hasLayer("hk-d")}`, 8000);
    await undoUntil(s, hasLayer("hk-d"), "borrar");
  }

  // ── Tecla mantenida al cambiar de contexto: una repetición nunca ejecuta un comando «once» ──
  const heldAcross = async (name: string, p: Press, before: () => Promise<void>, transition: () => Promise<void>) => {
    await before();
    const mods = (p.mods ?? []).reduce((m, n) => m | MOD[n], 0);
    const baseKey = { key: p.key, code: p.code, modifiers: mods, windowsVirtualKeyCode: vk(p.code) };
    await s.page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...baseKey });
    await frames(s);
    await transition();
    await settle(s);
    const from = await mark(s);
    const kf = await keyMark(s);
    for (let i = 0; i < 3; i++) await s.page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...baseKey, autoRepeat: true });
    await s.page.send("Input.dispatchKeyEvent", { type: "keyUp", ...baseKey });
    await settle(s);
    const ops = (await sentSince(s, from)).filter((m) => m.type === "ops");
    const reps = (await keysSince(s, kf)).filter((e) => e.code === p.code && e.repeat).map((e) => e.prevented);
    check(`${name}: las repeticiones no ejecutan nada y quedan anuladas`, ops.length === 0 && reps.length === 3 && reps.every(Boolean), { ops: ops.map((m) => m.intent), reps });
  };
  await heldAcross("Supr mantenido de Interactuar a Seleccionar (marco elegido)", k("Delete", "Delete"),
    async () => { await select(s, "hk-f1"); await press(s, k("i", "KeyI")); },
    async () => { await press(s, k("v", "KeyV")); });
  check("… y el marco sigue ahí", await waitFor(s, hasLayer("hk-f1"), 2000));
  await heldAcross("⌘D mantenido al cerrar un modal", k("d", "KeyD", "meta"),
    async () => { await select(s, "hk-c"); await press(s, k("?", "Slash", "shift")); await waitFor(s, `!!document.querySelector('[role=dialog][aria-modal="true"]')`); },
    async () => { await closeLayers(s); });
  await heldAcross("⌘G mantenido al volver de Inicio", k("g", "KeyG", "meta"),
    async () => { await select(s, "hk-c", "hk-d"); await s.page.evaluate(`document.querySelector('[data-jav-home-trigger]').click()`); await waitFor(s, `!!document.querySelector('[data-jav-home]')`, 15_000); },
    async () => { await press(s, k("Escape", "Escape")); await press(s, k("Escape", "Escape")); await waitFor(s, `!document.querySelector('[data-jav-home]')`, 5000); });
  await settle(s);

  // ── Vista ──
  await press(s, k("0", "Digit0", "meta"));
  check("⌘0 → 100 %", (await zoom(s)).startsWith("100"), await zoom(s));
  await press(s, k("=", "Equal", "meta"));
  const zin = await zoom(s);
  check("⌘= acerca una vez", zin !== "100 %" && parseInt(zin) > 100, zin);
  await press(s, k("0", "Digit0", "meta"));
  await press(s, k("+", "Equal", "meta", "shift"));
  check("⌘+ acerca lo mismo que ⌘=", (await zoom(s)) === zin, await zoom(s));
  await press(s, k("-", "Minus", "meta"));
  await press(s, k("-", "Minus", "meta"));
  check("⌘- aleja (dos pasos)", parseInt(await zoom(s)) < 100, await zoom(s));
  await press(s, k(")", "Digit0", "shift"));
  check("⇧0 → 100 %", (await zoom(s)).startsWith("100"), await zoom(s));
  await press(s, k("!", "Digit1", "shift"));
  await settle(s);
  const fit = await zoom(s);
  check("⇧1 ajusta a pantalla", !fit.startsWith("100"), fit);
  await select(s, "hk-t");
  await press(s, k("@", "Digit2", "shift"));
  await settle(s);
  check("⇧2 ajusta a la selección", (await zoom(s)) !== fit, await zoom(s));
  await press(s, k("0", "Digit0", "meta"));
  await press(s, { ...k("=", "Equal", "meta"), repeats: 2 });
  check("⌘= mantenido repite (zoom)", parseInt(await zoom(s)) > parseInt(zin), await zoom(s));
  await press(s, k("0", "Digit0", "meta"));
  const panels = await visible(s, "#editor-panel-left");
  await press(s, k("\\", "Backslash", "meta"));
  check("⌘\\ oculta los paneles", (await visible(s, "#editor-panel-left")) !== panels);
  await press(s, { ...k("\\", "Backslash", "meta"), repeats: 3 });
  check("⌘\\ mantenido alterna una sola vez", (await visible(s, "#editor-panel-left")) === panels);
  const rulers = await visible(s, "[data-jav-rulers]");
  await press(s, { ...k("R", "KeyR", "shift"), repeats: 2 });
  check("⇧R alterna las reglas una vez", (await visible(s, "[data-jav-rulers]")) !== rulers);
  await press(s, k("R", "KeyR", "shift"));
  check("⇧R otra vez las devuelve", (await visible(s, "[data-jav-rulers]")) === rulers);
  // Ajuste a píxeles: el estado se guarda en `jav.canvas.pixel`; mantenida (3 repeticiones) alterna una sola vez.
  const snap = () => s.page.evaluate<string | null>(`localStorage.getItem('jav.canvas.pixel')`);
  const snap0 = await snap();
  await press(s, { ...k("'", "Quote", "meta"), repeats: 3 });
  const snap1 = await snap();
  check("⌘' mantenido alterna el ajuste a píxeles una vez", snap1 !== null && snap1 !== snap0, { snap0, snap1 });
  await press(s, k("'", "Quote", "meta"));
  check("⌘' otra vez lo devuelve", (await snap()) === (snap0 ?? (snap1 === "1" ? "0" : "1")), { snap0, now: await snap() });
  const pageBefore = await pageName(s);
  await press(s, k("PageDown", "PageDown"));
  await settle(s);
  const pageAfter = await pageName(s);
  check("AvPág cambia de página", pageAfter !== pageBefore, { pageBefore, pageAfter });
  await press(s, k("PageUp", "PageUp"));
  await settle(s);
  check("RePág vuelve", (await pageName(s)) === pageBefore);

  // ── Ayuda y paleta ──
  await press(s, { ...k("?", "Slash", "shift"), repeats: 3 });
  check("? abre la ayuda (una vez)", await waitFor(s, `!!document.querySelector('[role=dialog][aria-modal="true"]')`));
  await closeLayers(s);
  await settle(s);
  await press(s, k("k", "KeyK", "meta"));
  check("⌘K abre la paleta", await waitFor(s, `!!document.querySelector('[role=dialog] input, [role=combobox]')`));
  await press(s, k("k", "KeyK", "meta"));
  await settle(s);
  check("⌘K con la paleta abierta la cierra", !(await s.page.evaluate<boolean>(`!!document.querySelector('[role=dialog][aria-modal="true"]')`)));

  // ── Protección al escribir y controles que se quedan la tecla ──
  await select(s, "hk-c");
  await s.page.evaluate(`(() => {
    const box = document.createElement('div'); box.id = 'hk-fields'; box.style.cssText = 'position:fixed;left:0;bottom:0;z-index:99999';
    box.innerHTML = '<input id="f-text"><input id="f-ro" readonly value="solo lectura"><input id="f-check" type="checkbox"><textarea id="f-area"></textarea>'
      + '<select id="f-select"><option>a</option><option>b</option></select><div id="f-ce" contenteditable="true">texto</div>'
      + '<div id="f-region" data-text-region tabindex="0">chat</div><div id="f-code" data-jav-code-runtime tabindex="0">código</div>'
      + '<div role="textbox" id="f-role" tabindex="0" contenteditable="true">rol</div><button id="f-btn" type="button">botón</button>';
    document.body.append(box);
  })()`);
  const toolBefore = await tool(s);
  for (const id of ["f-text", "f-ro", "f-check", "f-area", "f-select", "f-ce", "f-region", "f-code", "f-role"]) {
    await s.page.evaluate(`document.getElementById(${js(id)}).focus()`);
    const from = await mark(s);
    for (const p of [k("r", "KeyR"), k("Backspace", "Backspace"), k("Delete", "Delete"), k("ArrowLeft", "ArrowLeft"), k("d", "KeyD", "meta"),
      k("z", "KeyZ", "meta"), k("g", "KeyG", "meta"), k("H", "KeyH", "shift"), k("?", "Slash", "shift"), k("Enter", "Enter")]) await press(s, p);
    await settle(s);
    const sent = (await sentSince(s, from)).filter((m) => m.type === "ops" || m.type === "undo");
    const t = await tool(s);
    const help = await s.page.evaluate<boolean>(`!!document.querySelector('[role=dialog][aria-modal="true"]')`);
    check(`escribiendo en #${id}: ningún atajo del lienzo (ni lotes, ni ⌘Z del documento, ni herramienta, ni ayuda)`, !sent.length && t === toolBefore && !help, { sent, t, help });
    if (help) await closeLayers(s);
  }
  await s.page.evaluate(`document.getElementById('f-btn').focus()`);
  {
    const from = await mark(s);
    for (const p of [k("Backspace", "Backspace"), k("Delete", "Delete"), k("Enter", "Enter"), k("ArrowLeft", "ArrowLeft")]) await press(s, p);
    await settle(s);
    check("botón enfocado: ⌫, Supr, ↵ y flechas son del botón", (await count(s, from, "ops")) === 0);
    await press(s, k("d", "KeyD", "meta"));
    await settle(s);
    check("botón enfocado: ⌘D sí duplica (no es tecla del control)", (await count(s, from, "ops")) === 1);
    await press(s, k("z", "KeyZ", "meta"));
  }
  await s.page.evaluate("document.getElementById('hk-fields').remove(), document.body.focus()");

  // ── Un modal encima ──
  await select(s, "hk-c");
  await press(s, k("?", "Slash", "shift"));
  await waitFor(s, `!!document.querySelector('[role=dialog][aria-modal="true"]')`);
  {
    const from = await mark(s);
    const t = await tool(s);
    for (const p of [k("d", "KeyD", "meta"), k("Delete", "Delete"), k("r", "KeyR"), k("ArrowLeft", "ArrowLeft"), k("g", "KeyG", "meta")]) await press(s, p);
    await settle(s);
    check("con un modal abierto el lienzo de detrás no recibe atajos", (await count(s, from, "ops")) === 0 && (await tool(s)) === t);
  }
  await closeLayers(s);
  await settle(s);

  // ── Interactuar ──
  await press(s, k("i", "KeyI"));
  check("I → Interactuar", (await tool(s)).includes("Interactuar"), await tool(s));
  await select(s, "hk-c");
  {
    const from = await mark(s);
    for (const p of [k("ArrowRight", "ArrowRight"), k("ArrowDown", "ArrowDown", "shift"), k("d", "KeyD", "meta"), k("Delete", "Delete"), k("H", "KeyH", "shift"), k("L", "KeyL", "shift")]) await press(s, p);
    await settle(s);
    check("Interactuar: flechas, ⌘D, Supr, ⇧H y ⇧L no editan la selección", (await count(s, from, "ops")) === 0);
    await press(s, k("0", "Digit0", "meta"));
    await press(s, k("=", "Equal", "meta"));
    check("Interactuar: el zoom sigue valiendo", parseInt(await zoom(s)) > 100, await zoom(s));
    await press(s, k("0", "Digit0", "meta"));
  }
  await press(s, k("v", "KeyV"));
  check("V sale de Interactuar", (await tool(s)).includes("Seleccionar"), await tool(s));

  // ── Inicio encima: el editor retenido queda inerte; al volver, todo sigue ──
  await s.page.evaluate(`document.querySelector('[data-jav-home-trigger]').click()`);
  const homeOpen = await waitFor(s, `!!document.querySelector('[data-jav-home]')`, 15_000);
  check("Inicio se abre", homeOpen);
  if (homeOpen) {
    await settle(s);
    const from = await mark(s);
    for (const p of [k("d", "KeyD", "meta"), k("Delete", "Delete"), k("r", "KeyR"), k("z", "KeyZ", "meta"), k("g", "KeyG", "meta"), k("\\", "Backslash", "meta"), k("H", "KeyH", "shift")]) await press(s, p);
    await settle(s);
    const sent = (await sentSince(s, from)).filter((m) => m.type === "ops" || m.type === "undo");
    check("con Inicio encima, ningún atajo del editor retenido llega al documento", sent.length === 0, sent);
    {
      const kf = await keyMark(s);
      await press(s, { ...k("k", "KeyK", "meta"), repeats: 2 });
      const held = (await keysSince(s, kf)).filter((e) => e.code === "KeyK").map((e) => e.prevented);
      check("Inicio: ⌘K mantenido queda anulado en cada repetición", js(held) === js([true, true, true]), held);
    }
    check("Inicio: ⌘K activa la búsqueda", await waitFor(s, `document.activeElement?.closest('[data-jav-home]') && (document.activeElement.tagName === 'INPUT' || !!document.querySelector('[data-jav-home] [role=listbox], [data-jav-home] [role=combobox]'))`));
    await press(s, k("Escape", "Escape"));
    await press(s, k("Escape", "Escape"));
    await press(s, k("Escape", "Escape"));
    check("Escape por pasos cierra Inicio", await waitFor(s, `!document.querySelector('[data-jav-home]')`, 5000));
  }
  // ⌘N y ⌘O mantenidos en Inicio: una acción, todas las repeticiones anuladas (ni ventana ni «Abrir» del navegador).
  await s.page.send("Page.setInterceptFileChooserDialog", { enabled: true });
  for (const [key, code, name] of [["n", "KeyN", "⌘N"], ["o", "KeyO", "⌘O"]] as const) {
    await s.page.evaluate(`document.querySelector('[data-jav-home-trigger]').click()`);
    if (!(await waitFor(s, `!!document.querySelector('[data-jav-home]')`, 15_000))) throw new Error("Inicio no se abre");
    await settle(s);
    await s.page.evaluate(`document.querySelector('[data-jav-home]').focus(), true`);
    const kf = await keyMark(s);
    await press(s, { ...k(key, code, "meta"), repeats: 2 });
    const held = (await keysSince(s, kf)).filter((e) => e.code === code).map((e) => e.prevented);
    check(`Inicio: ${name} mantenido queda anulado en cada repetición`, js(held) === js([true, true, true]), held);
    for (let i = 0; i < 4 && await s.page.evaluate<boolean>(`!!document.querySelector('[data-jav-home]')`); i++) { await press(s, k("Escape", "Escape")); await new Promise((r) => setTimeout(r, 200)); }
    if (!(await waitFor(s, `!document.querySelector('[data-jav-home]')`, 5000))) throw new Error("Inicio no se cierra");
  }
  await settle(s);
  await press(s, k("r", "KeyR"));
  check("de vuelta en el editor, R vuelve a ser Rectángulo (el ámbito sobrevive a Inicio ↔ editor)", (await tool(s)).includes("Rectángulo"), await tool(s));
  await press(s, k("v", "KeyV"));
  await select(s, "hk-c");
  await sends(s, "de vuelta en el editor, ⌘D duplica una vez", k("d", "KeyD", "meta"), "ops", 1);
  await press(s, k("z", "KeyZ", "meta"));

  // ── Teclados español y AZERTY ──
  await select(s, "hk-c");
  await press(s, { key: "?", code: "Minus", mods: ["shift"] });
  check("español: ? (⇧ en la tecla de ') abre la ayuda", await waitFor(s, `!!document.querySelector('[role=dialog][aria-modal="true"]')`));
  await closeLayers(s);
  await settle(s);
  await press(s, k("'", "Minus", "meta"));
  check("español: ⌘' (en la posición Minus) es ajuste a píxeles, no alejar", (await zoom(s)).startsWith("100"), await zoom(s));
  await press(s, k("'", "Minus", "meta"));
  await press(s, { key: "=", code: "Digit0", mods: ["shift"] });
  check("español: ⇧0 (escribe «=») es 100 %", (await zoom(s)).startsWith("100"), await zoom(s));
  await press(s, { key: "ç", code: "Backslash", mods: ["meta"] });
  check("español: ⌘ + tecla de \\ (ç) alterna paneles por posición", (await visible(s, "#editor-panel-left")) !== panels);
  await press(s, { key: "ç", code: "Backslash", mods: ["meta"] });
  await press(s, k("!", "Digit1", "shift"));
  await settle(s);
  await select(s, "hk-c");
  {
    const z = await zoom(s);
    await sends(s, "español: ⌘ + tecla de ] (escribe «+») sube una capa una vez, sin acercar", { key: "+", code: "BracketRight", mods: ["meta"] }, "ops", 1);
    check("español: … y el zoom no cambia", (await zoom(s)) === z, { antes: z, despues: await zoom(s) });
    await press(s, k("z", "KeyZ", "meta"));
  }
  await press(s, { key: "à", code: "Digit0", mods: ["ctrl"] });
  check("AZERTY: Ctrl+à (posición 0) es 100 % (mejora aceptada)", (await zoom(s)).startsWith("100"), await zoom(s));
  await press(s, { key: "a", code: "KeyQ", mods: ["meta"] });
  check("AZERTY: ⌘ + tecla rotulada A (posición Q) selecciona todo", (await selection(s)).length >= 4, await selection(s));
  await select(s, "hk-c");
  await sends(s, "AZERTY: ⌘D (D en su sitio) duplica una vez", { key: "d", code: "KeyD", mods: ["meta"] }, "ops", 1);
  await press(s, k("z", "KeyZ", "meta"));

  // ── Cambio de documento ──
  await s.page.evaluate(`window.__javWs.send(JSON.stringify({ type: "open", id: "hk2" })), true`);
  const switched = await waitFor(s, `!!document.querySelector('[role=treeitem][data-layer-id="h2-c"]')`, 15_000);
  check("se abre el segundo documento", switched);
  if (switched) {
    await settle(s);
    await select(s, "h2-c");
    await sends(s, "otro documento: ⌘D duplica una vez", k("d", "KeyD", "meta"), "ops", 1);
    const from = await mark(s);
    await press(s, k("z", "KeyZ", "meta"));
    await settle(s);
    const undos = (await sentSince(s, from)).filter((m) => m.type === "undo");
    check("otro documento: ⌘Z una vez, con la identidad del documento nuevo", undos.length === 1 && undos[0]!.docId === "hk2", undos);
    await press(s, k("r", "KeyR"));
    check("otro documento: las herramientas siguen", (await tool(s)).includes("Rectángulo"));
    await press(s, k("v", "KeyV"));
    // Vuelta al primero con ⌘G pulsado; ya en él se eligen dos capas sin soltar: las repeticiones no agrupan.
    await heldAcross("⌘G mantenido durante un cambio de documento", k("g", "KeyG", "meta"), async () => {}, async () => {
      await s.page.evaluate(`window.__javWs.send(JSON.stringify({ type: "open", id: "hk" })), true`);
      if (!(await waitFor(s, hasLayer("hk-c"), 15_000))) throw new Error("no vuelve al primer documento");
      await select(s, "hk-c", "hk-d");
    });
  }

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
