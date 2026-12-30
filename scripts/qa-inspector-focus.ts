/**
 * QA headless del foco del Inspector al quitar filas o llegar al tope de «Añadir» (issue #47). Servidor, documentos
 * y Chrome aislados (scripts/benchmark/harness.ts).
 *
 *   npx vite build --outDir <dir> && npx tsx scripts/qa-inspector-focus.ts [--dist <dir>]
 *
 * Tras cada acción (Espacio real por CDP) comprueba que el foco no está en `<body>`, que sigue en el Inspector
 * (o en el editor de pintura que abrió) y que una flecha no mueve la capa en el lienzo.
 */
import { join, resolve } from "node:path";
import type { JavDocument, JavNode } from "../src/core/model/types.ts";
import { benchmarkDocument } from "./benchmark/fixtures.ts";
import { ROOT, startSession, until, type Session } from "./benchmark/harness.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const distDir = resolve(arg("dist") ?? join(ROOT, "dist"));

const results: { name: string; ok: boolean; detail?: unknown }[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  results.push({ name, ok, ...(detail === undefined ? {} : { detail }) });
  process.stderr.write(`${ok ? "✔" : "✖"} ${name}${ok || detail === undefined ? "" : ` — ${JSON.stringify(detail).slice(0, 400)}`}\n`);
}

const shadow = (c: string) => ({ x: 0, y: 2, blur: 4, spread: 0, color: c });
const nodes: JavNode[] = [
  { id: "qf-grad", type: "rect", name: "Degradado", x: 0, y: 0, width: 120, height: 80, fill: { type: "linear", stops: ["#F97316", "#22C55E", "#3B82F6"] } } as unknown as JavNode,
  { id: "qf-fx", type: "rect", name: "Efectos", x: 160, y: 0, width: 120, height: 80, fill: "#334155", shadow: [shadow("#000000"), shadow("#EF4444"), shadow("#22C55E")] } as unknown as JavNode,
  { id: "qf-paint", type: "rect", name: "Pintura", x: 320, y: 0, width: 120, height: 80, fill: ["#0EA5E9", "#F59E0B"], stroke: [{ color: "#000000", width: 1 }, { color: "#FFFFFF", width: 2 }] } as unknown as JavNode,
  { id: "qf-full", type: "rect", name: "Casi lleno", x: 480, y: 0, width: 120, height: 80, fill: ["#111111", "#222222", "#333333", "#444444", "#555555", "#666666", "#777777"] } as unknown as JavNode,
];

function fixture(): JavDocument {
  const doc = benchmarkDocument(1);
  doc.pages[0]!.children = nodes;
  return doc;
}

const frames = (s: Session, n = 3) => s.page.evaluate(`new Promise(r => { let k = ${n}; const f = () => (--k ? requestAnimationFrame(f) : r()); requestAnimationFrame(f); })`);

async function key(s: Session, k: string, code = k, vk = 0) {
  await s.page.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, text: k === " " ? " " : undefined });
  await s.page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
  await frames(s);
}
const space = (s: Session) => key(s, " ", "Space", 32);

const js = (v: unknown) => JSON.stringify(v);

async function select(s: Session, id: string) {
  await s.page.evaluate(`document.querySelector('[role="treeitem"][data-layer-id=${js(id)}]').click()`);
  // El Inspector de la capa anterior también tiene «Relleno»: se espera a que muestre la capa pedida.
  const shown = js(`Copiar id ${id}`);
  await until(() => s.page.evaluate<boolean>(`!!document.querySelector('#editor-panel-right [aria-label=${shown}]') && !!document.querySelector('#editor-panel-right [aria-label="Quitar relleno"], #editor-panel-right [aria-label="Añadir relleno"]')`), 5000);
}

/** Enfoca (como lo haría Tab) el botón n-ésimo con esa etiqueta, dentro del panel o del editor de pintura. */
async function focusButton(s: Session, label: string, nth = 0) {
  const ok = await s.page.evaluate<boolean>(`(() => { const b = [...document.querySelectorAll('button[aria-label=${js(label)}]')][${nth}];
    if (!b) return false; b.focus(); return document.activeElement === b; })()`);
  if (!ok) throw new Error(`no se pudo enfocar «${label}» #${nth}`);
}

const nodeBox = (s: Session, id: string) => s.page.evaluate<string>(`(() => { const r = document.querySelector('[data-jav-id=${js(id)}]')?.getBoundingClientRect(); return r ? r.left + ',' + r.top : 'none'; })()`);

async function focusState(s: Session) {
  return s.page.evaluate<{ body: boolean; inside: boolean; label: string | null }>(`(() => { const a = document.activeElement;
    return { body: !a || a === document.body, inside: !!a?.closest('#editor-panel-right, [role="dialog"]'), label: a?.getAttribute('aria-label') ?? a?.textContent?.slice(0, 40) ?? null }; })()`);
}

/** Tras la acción: espera a `done`, comprueba el foco y que ← no mueve la capa. */
async function verify(s: Session, name: string, id: string, done: string) {
  await until(() => s.page.evaluate<boolean>(done), 5000).catch(() => undefined);
  await frames(s, 4);
  const doneOk = await s.page.evaluate<boolean>(done);
  const f = await focusState(s);
  check(`${name}: se aplicó`, doneOk);
  check(`${name}: el foco no cae en <body> y sigue en el Inspector`, !f.body && f.inside, f);
  const before = await nodeBox(s, id);
  await key(s, "ArrowLeft", "ArrowLeft", 37);
  await frames(s, 4);
  const after = await nodeBox(s, id);
  check(`${name}: ← no mueve la capa`, before === after && before !== "none", { before, after });
}

const count = (label: string) => `document.querySelectorAll('#editor-panel-right button[aria-label=${js(label)}]').length`;

const s = await startSession({ docs: { qa: fixture() }, distDir });
try {
  await s.open();

  // Quitar parada con 3 paradas: el botón pasa a aria-disabled y sigue enfocado.
  await select(s, "qf-grad");
  await s.page.evaluate(`document.querySelector('#editor-panel-right [role="group"][aria-label="Relleno 1"] button[aria-haspopup]').click()`);
  await until(() => s.page.evaluate<boolean>(`!!document.querySelector('button[aria-label="Quitar parada"]')`), 5000);
  await focusButton(s, "Quitar parada");
  await space(s);
  await verify(s, "Quitar parada (3 → 2)", "qf-grad", `document.querySelectorAll('[role="slider"][aria-label^="Parada"]').length === 2`);
  const disabled = await s.page.evaluate<{ ariaDisabled: string | null; native: boolean }>(`(() => { const b = document.querySelector('button[aria-label="Quitar parada"]'); return { ariaDisabled: b.getAttribute('aria-disabled'), native: b.disabled }; })()`);
  check("Quitar parada con 2: aria-disabled, sin disabled nativo", disabled.ariaDisabled === "true" && !disabled.native, disabled);
  await focusButton(s, "Quitar parada");
  await space(s);
  check("Quitar parada con 2: activarla no hace nada", await s.page.evaluate<boolean>(`document.querySelectorAll('[role="slider"][aria-label^="Parada"]').length === 2`));
  await key(s, "Escape", "Escape", 27);

  // Quitar efecto: fila del medio y luego la última.
  await select(s, "qf-fx");
  await focusButton(s, "Quitar efecto", 1);
  await space(s);
  await verify(s, "Quitar efecto (fila del medio)", "qf-fx", `${count("Quitar efecto")} === 2`);
  await focusButton(s, "Quitar efecto", 1);
  await space(s);
  await verify(s, "Quitar efecto (última fila)", "qf-fx", `${count("Quitar efecto")} === 1`);
  await focusButton(s, "Quitar efecto", 0);
  await space(s);
  await verify(s, "Quitar efecto (única fila → «Añadir»)", "qf-fx", `${count("Quitar efecto")} === 0`);
  check("sin filas, el foco está en «Añadir efecto»", (await focusState(s)).label === "Añadir efecto");

  // Quitar relleno / borde en la última fila.
  await select(s, "qf-paint");
  await focusButton(s, "Quitar relleno", 1);
  await space(s);
  await verify(s, "Quitar relleno (última fila)", "qf-paint", `${count("Quitar relleno")} === 1`);
  await focusButton(s, "Quitar borde", 1);
  await space(s);
  await verify(s, "Quitar borde (última fila)", "qf-paint", `${count("Quitar borde")} === 1`);

  // Añadir relleno hasta el máximo: el botón se queda enfocado y aria-disabled.
  await select(s, "qf-full");
  await focusButton(s, "Añadir relleno");
  await space(s);
  await verify(s, "Añadir relleno hasta el máximo", "qf-full", `${count("Quitar relleno")} === 8`);
  const add = await s.page.evaluate<{ aria: string | null; desc: string | null; native: boolean }>(`(() => { const b = document.querySelector('#editor-panel-right button[aria-label="Añadir relleno"]');
    return { aria: b.getAttribute('aria-disabled'), desc: b.getAttribute('aria-description'), native: b.disabled }; })()`);
  check("Añadir relleno al máximo: aria-disabled con motivo, sin disabled nativo", add.aria === "true" && !!add.desc && !add.native, add);
  await space(s);
  check("Añadir relleno al máximo: activarlo no hace nada", await s.page.evaluate<boolean>(`${count("Quitar relleno")} === 8`));
} catch (err) {
  check("QA terminó sin excepción", false, String(err instanceof Error ? err.stack : err));
} finally {
  await s.close();
}
const failed = results.filter((r) => !r.ok);
console.log(`${results.length - failed.length}/${results.length} comprobaciones OK`);
if (failed.length) process.exitCode = 1;
