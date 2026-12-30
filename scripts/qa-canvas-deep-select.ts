/**
 * Selección de capas anidadas con clics reales, servidor y documentos aislados: --dist ruta/dist --iterations 5 --out carpeta.
 * Modelo de Figma: el clic normal va por niveles (hijo directo del marco raíz, luego hermanos de la selección; el doble
 * clic entra un nivel) y ⌘clic llega a la capa más profunda en un gesto. Cuenta gestos de ambos caminos sobre los mismos
 * objetivos, comprueba ocultas, bloqueadas, superpuestas («Seleccionar capa»), hermanos, que el hover coincide con el
 * clic, la ruta (solo mientras se mantiene ⌘) y Escape/Enter, y mide por separado la respuesta de cada gesto
 * (pointerdown → cuadro con la selección pintada).
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { blankDocument } from "../src/core/library/starter.ts";
import { applyOps } from "../src/core/operations/ops.ts";
import type { JavNode } from "../src/core/model/types.ts";
import { startSession, sleep, until } from "./benchmark/harness.ts";
import { assertSafePorts } from "./safePorts.ts";

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
const iterations = Number(arg("iterations") ?? 5);
if (!Number.isInteger(iterations) || iterations < 1 || iterations > 50) throw new Error("--iterations debe estar entre 1 y 50");
const out = resolve(arg("out") ?? `.factory/canvas-deep-select/${Date.now()}`);
await mkdir(out, { recursive: true });

const text = (id: string, name: string, x: number, y: number, value: string, size = 32): JavNode => ({ id, type: "text", name, x, y, text: value, fontSize: size, color: "#14131a" });
const frame = (id: string, name: string, x: number, y: number, width: number, height: number, fill: string, children: JavNode[] = []): JavNode => ({ id, type: "frame", name, x, y, width, height, fill, children });
const doc = applyOps(blankDocument("Selección profunda"), [
  { op: "insert", node: frame("principal", "Principal", 0, 0, 1000, 720, "#f5f3ee", [
    frame("key-figures", "Key figures", 40, 40, 920, 400, "#ebe7df", [
      frame("fila-1", "Fila 1", 20, 20, 880, 340, "#e2ddd3", [
        frame("col-izq", "Columna izquierda", 0, 0, 420, 340, "#d8d2c6", [
          frame("card-leads", "Tarjeta - Leads", 20, 20, 380, 200, "#ffffff", [text("cifra-leads", "Cifra leads", 24, 24, "318")]),
        ]),
        frame("col-der", "Columna derecha", 460, 0, 420, 340, "#d8d2c6", [
          frame("card-calls", "Tarjeta - Calls handled", 20, 20, 380, 200, "#ffffff", [
            text("cifra", "Cifra", 24, 24, "1.204", 48),
            // Encima de la cifra, oculta: ni se pinta ni debe recibir el clic.
            { id: "oculta", type: "rect", name: "Capa oculta", x: 0, y: 0, width: 380, height: 200, fill: "#ff000080", visible: false },
          ]),
        ]),
      ]),
    ]),
    frame("card-a", "Tarjeta A", 40, 480, 300, 180, "#cfe0f2", [text("texto-a", "Texto A", 16, 16, "A", 20)]),
    // B tapa parte de A: la zona común solo deja llegar a A por «Seleccionar capa».
    frame("card-b", "Tarjeta B", 200, 520, 300, 180, "#f2d8cf", [text("texto-b", "Texto B", 220, 140, "B", 20)]),
    frame("card-lock", "Tarjeta tras velo", 560, 480, 400, 200, "#ffffff", [text("cifra-lock", "Cifra tras velo", 24, 24, "77", 48)]),
    { id: "velo", type: "rect", name: "Velo bloqueado", x: 560, y: 480, width: 400, height: 200, fill: "#14131a22", locked: true },
  ]) },
  { op: "insert", node: frame("simple", "Simple", 1080, 0, 320, 200, "#f5f3ee", [
    frame("boton", "Botón", 40, 40, 200, 56, "#5b4cf0", [text("boton-texto", "Texto del botón", 24, 12, "Enviar", 24)]),
  ]) },
]).doc;

interface Point { x: number; y: number }
interface Target { name: string; id: string; depth: number; at: () => Promise<Point> }
const session = await startSession({ docs: { benchmark: doc }, distDir: arg("dist") });
const checks: { name: string; passed: boolean; detail?: string }[] = [];
let completed = false;
const check = (name: string, passed: boolean, detail?: string) => { checks.push({ name, passed, ...(detail ? { detail } : {}) }); if (!passed) console.error(`FALLA: ${name}${detail ? ` (${detail})` : ""}`); };
const META = 4;
const ev = <T>(js: string) => session.page.evaluate<T>(js);
const centerOf = (id: string, dx = 0, dy = 0) => ev<Point>(`(()=>{const r=document.querySelector('[data-jav-world] [data-jav-id=${JSON.stringify(id)}]').getBoundingClientRect();return{x:r.x+r.width/2+(${dx}),y:r.y+r.height/2+(${dy})}})()`);
const insetOf = (id: string, fx: number, fy: number) => ev<Point>(`(()=>{const r=document.querySelector('[data-jav-world] [data-jav-id=${JSON.stringify(id)}]').getBoundingClientRect();return{x:r.x+r.width*${fx},y:r.y+r.height*${fy}}})()`);
const mouse = (type: string, p: Point, opts: { down?: boolean; modifiers?: number; clickCount?: number; button?: string } = {}) =>
  session.page.send("Input.dispatchMouseEvent", { type, ...p, button: type === "mouseMoved" && !opts.down ? "none" : (opts.button ?? "left"), buttons: opts.down ? (opts.button === "right" ? 2 : 1) : 0, clickCount: opts.clickCount ?? 1, modifiers: opts.modifiers ?? 0 });
const key = (type: "keyDown" | "keyUp", key: string, code: string, vk: number, modifiers = 0) => session.page.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: vk, modifiers });
const selection = () => ev<string[]>(`[...document.querySelectorAll('[role="treeitem"][aria-selected="true"]')].map(e=>e.getAttribute('data-layer-id'))`);
const waitSelection = async (id: string) => { try { await until(async () => (await selection()).join() === id, 1500); return true; } catch { return false; } };

/** Arma la medida en la página: del pointerdown al primer cuadro con la pastilla de medidas bajo la capa `id`. */
const armLatency = (id: string) => ev(`(()=>{window.__lat=new Promise(done=>{let t0=0;const stop=performance.now()+3000;
  const on=()=>{t0=performance.now();window.removeEventListener('pointerdown',on,true);requestAnimationFrame(tick)};
  const tick=()=>{const el=document.querySelector('[data-jav-world] [data-jav-id=${JSON.stringify(id)}]');const pill=document.querySelector('[data-jav-size-pill]');
    if(el&&pill){const r=el.getBoundingClientRect(),p=pill.getBoundingClientRect();if(Math.abs(p.x+p.width/2-(r.x+r.width/2))<2&&Math.abs(p.y-(r.y+r.height+8))<3)return done(performance.now()-t0)}
    if(performance.now()>stop)return done(null);requestAnimationFrame(tick)};
  window.addEventListener('pointerdown',on,true)});return true})()`);
const latency = () => ev<number | null>("window.__lat");

const click = async (p: Point, modifiers = 0) => { await mouse("mouseMoved", p, { modifiers }); await mouse("mousePressed", p, { down: true, modifiers }); await mouse("mouseReleased", p, { modifiers }); };
const dblclick = async (p: Point, modifiers = 0) => { await click(p, modifiers); await mouse("mousePressed", p, { down: true, clickCount: 2, modifiers }); await mouse("mouseReleased", p, { clickCount: 2, modifiers }); };
let empty: Point = { x: 0, y: 0 };
const clear = async () => { await click(empty); await until(async () => (await selection()).length === 0, 1500); await sleep(30); };

/** Clic + dobles clics por niveles (sin modificadores) hasta llegar a `t` (o rendirse a los 10). Devuelve gestos o null. */
async function byLevels(t: Target, p: Point): Promise<{ gestures: number; clicks: number } | null> {
  await clear();
  await click(p); await sleep(60);
  if ((await selection()).join() === t.id) return { gestures: 1, clicks: 1 };
  for (let i = 1; i <= 10; i++) {
    const before = (await selection()).join();
    await dblclick(p); await sleep(80);
    const now = (await selection()).join();
    if (now === t.id) return { gestures: 1 + i, clicks: 1 + 2 * i };
    if (now === before) return null;
  }
  return null;
}

/** Caja de hover pintada por el Overlay, en píxeles de pantalla. */
const hoverBox = () => ev<{ x: number; y: number; w: number; h: number } | null>(`(()=>{const b=document.querySelector('[data-jav-overlay] [class*="border-accent/70"]')??document.querySelector('[class*="border-accent/70"]');if(!b)return null;const r=b.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()`);
const boxMatches = async (id: string) => {
  const b = await hoverBox();
  const r = await ev<{ x: number; y: number; w: number; h: number }>(`(()=>{const r=document.querySelector('[data-jav-world] [data-jav-id=${JSON.stringify(id)}]').getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()`);
  return !!b && Math.abs(b.x - r.x) < 2 && Math.abs(b.y - r.y) < 2 && Math.abs(b.w - r.w) < 2 && Math.abs(b.h - r.h) < 2;
};
const p50 = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)]! : null; };
const report: Record<string, unknown> = {};
try {
  assertSafePorts({ server: session.port, ...(session.debugPort ? { browser: session.debugPort } : {}) });
  await until(() => session.page.evaluate("document.readyState === 'complete'"), 30_000);
  await session.open();
  await until(() => ev("!!document.querySelector('[data-jav-world] [data-jav-id=\"cifra\"]')"), 15_000);
  await sleep(400);
  empty = await ev<Point>(`(()=>{const v=document.querySelector('[aria-label="Canvas de diseño"]').getBoundingClientRect();return{x:v.x+v.width-60,y:v.y+v.height/2}})()`);
  check("el punto vacío no cae sobre ninguna capa", await ev(`!document.elementFromPoint(${empty.x},${empty.y})?.closest('[data-jav-world]')`));

  const targets: Target[] = [
    { name: "Cifra (profundidad 6, caso reportado)", id: "cifra", depth: 6, at: () => centerOf("cifra") },
    { name: "Tarjeta - Calls handled (por su relleno)", id: "card-calls", depth: 5, at: () => insetOf("card-calls", 0.85, 0.85) },
    { name: "Texto del botón (profundidad 3)", id: "boton-texto", depth: 3, at: () => centerOf("boton-texto") },
    { name: "Cifra tras velo bloqueado", id: "cifra-lock", depth: 3, at: () => centerOf("cifra-lock") },
  ];
  const rows: unknown[] = [];
  for (const t of targets) {
    const p = await t.at();
    const levels = await byLevels(t, p);
    await clear();
    await armLatency(t.id);
    await click(p, META);
    const deepOk = await waitSelection(t.id);
    rows.push({ target: t.name, id: t.id, depth: t.depth, levels: levels ?? "inalcanzable", deep: deepOk ? { gestures: 1, clicks: 1 } : "falla" });
    check(`⌘clic llega a ${t.name} en un gesto`, deepOk, (await selection()).join());
  }
  report.clicks = rows;
  const levelsOf = (i: number) => (rows[i] as { levels: { gestures: number } | string }).levels;
  const gesturesOf = (i: number) => { const l = levelsOf(i); return typeof l === "string" ? null : l.gestures; };
  // Sin selección, el clic ya elige «Key figures» (hijo directo del marco raíz): 1 clic + 4 dobles clics hasta la cifra.
  check("por niveles, Cifra exige un clic y cuatro dobles clics", gesturesOf(0) === 5, JSON.stringify(levelsOf(0)));
  check("por niveles, el texto del botón está a un doble clic del botón", gesturesOf(2) === 2, JSON.stringify(levelsOf(2)));
  check("por niveles, el velo bloqueado no impide entrar en la tarjeta de debajo", gesturesOf(3) === 2, JSON.stringify(levelsOf(3)));

  // Primer clic: el hijo directo del marco raíz; el fondo vacío del marco elige el marco.
  await clear();
  await click(await centerOf("cifra"));
  check("el primer clic elige el hijo directo del marco raíz", await waitSelection("key-figures"));
  await clear();
  await click(await insetOf("principal", 0.5, 0.65));
  check("el fondo vacío del marco raíz elige el marco", await waitSelection("principal"));
  // Hermanos: con «Columna derecha» elegida, un clic sobre la izquierda elige su hermana, no el contenedor.
  await clear();
  await dblclick(await insetOf("col-der", 0.5, 0.85)); await sleep(80);
  await dblclick(await insetOf("col-der", 0.5, 0.85)); await sleep(80);
  const colDer = (await selection()).join();
  await click(await centerOf("cifra-leads"));
  check("con una selección, el clic elige entre sus hermanas", colDer === "col-der" && await waitSelection("col-izq"), `${colDer} → ${(await selection()).join()}`);

  // Hover = clic: sin ⌘ la caja de hover es la del clic por niveles; con ⌘, la de la capa profunda.
  await clear();
  await mouse("mouseMoved", await centerOf("cifra")); await sleep(80);
  check("el hover sin ⌘ marca lo mismo que elegiría el clic", await boxMatches("key-figures"));
  await mouse("mouseMoved", await centerOf("cifra"), { modifiers: META }); await sleep(80);
  check("el hover con ⌘ marca la capa profunda", await boxMatches("cifra"));
  await mouse("mouseMoved", empty); await sleep(60);

  // Ocultas: la capa oculta encima de la cifra no intercepta (lo cubre el primer objetivo); tampoco aparece en el menú.
  // Superpuestas: en la zona común de A y B, el clic elige lo de encima y «Seleccionar capa» llega a A.
  const overlap = await ev<Point>(`(()=>{const a=document.querySelector('[data-jav-world] [data-jav-id="card-a"]').getBoundingClientRect(),b=document.querySelector('[data-jav-world] [data-jav-id="card-b"]').getBoundingClientRect();return{x:(b.x+a.right)/2,y:(b.y+a.bottom)/2}})()`);
  await clear();
  await click(overlap);
  check("el clic en la zona superpuesta elige la capa de encima", await waitSelection("card-b"));
  await mouse("mousePressed", overlap, { down: true, button: "right" }); await mouse("mouseReleased", overlap, { button: "right" });
  await until(() => ev("!!document.querySelector('[data-submenu=\"layers\"]')"), 1500).catch(() => {});
  const listed = await ev<string[]>(`[...document.querySelectorAll('[data-submenu-panel="layers"] [role="menuitemradio"]')].map(e=>e.textContent)`);
  report.layersMenu = listed;
  check("«Seleccionar capa» lista la tarjeta tapada", listed.includes("Tarjeta A"), listed.join(" | "));
  check("«Seleccionar capa» marca la capa elegida", await ev(`document.querySelector('[data-submenu-panel="layers"] [aria-checked="true"]')?.textContent === "Tarjeta B"`));
  await ev(`(()=>{document.querySelector('[data-submenu="layers"]').click();[...document.querySelectorAll('[data-submenu-panel="layers"] [role="menuitemradio"]')].find(e=>e.textContent==="Tarjeta A").click();return true})()`);
  check("elegir «Tarjeta A» en el menú la selecciona", await waitSelection("card-a"));
  const cardLock = await centerOf("cifra-lock");
  await mouse("mousePressed", cardLock, { down: true, button: "right" }); await mouse("mouseReleased", cardLock, { button: "right" });
  await sleep(100);
  const lockMenu = await ev<string[]>(`[...document.querySelectorAll('[data-submenu-panel="layers"] [role="menuitemradio"]')].map(e=>e.textContent)`);
  check("«Seleccionar capa» omite la capa bloqueada y ofrece lo de debajo", !lockMenu.includes("Velo bloqueado") && lockMenu.includes("Cifra tras velo"), lockMenu.join(" | "));
  await key("keyDown", "Escape", "Escape", 27); await key("keyUp", "Escape", "Escape", 27); await sleep(60);
  // Ocultas: sobre la cifra hay una capa oculta encima; el menú ofrece la cifra y no la oculta.
  const cifraAt = await centerOf("cifra");
  await mouse("mousePressed", cifraAt, { down: true, button: "right" }); await mouse("mouseReleased", cifraAt, { button: "right" });
  await sleep(100);
  const hiddenMenu = await ev<string[]>(`[...document.querySelectorAll('[data-submenu-panel="layers"] [role="menuitemradio"]')].map(e=>e.textContent)`);
  check("«Seleccionar capa» ofrece la cifra y omite la capa oculta de encima", hiddenMenu.includes("Cifra") && !hiddenMenu.includes("Capa oculta"), hiddenMenu.join(" | "));
  await key("keyDown", "Escape", "Escape", 27); await key("keyUp", "Escape", "Escape", 27); await sleep(60);

  // La ruta solo aparece mientras se mantiene ⌘ (selección profunda), y Escape vuelve al contenedor.
  await clear();
  const cifra = await centerOf("cifra");
  await mouse("mouseMoved", cifra); await sleep(80);
  check("sin ⌘ no hay ruta", await ev("!document.querySelector('[data-jav-deep-route]')"));
  await key("keyDown", "Meta", "MetaLeft", 91, META); await sleep(80);
  const route = await ev<string | null>(`document.querySelector('[data-jav-deep-route]')?.getAttribute('aria-label') ?? null`);
  report.route = route;
  await session.page.send("Page.captureScreenshot", { format: "png" }).then((s: { data: string }) => writeFile(join(out, "ruta.png"), Buffer.from(s.data, "base64")));
  check("el hover muestra la ruta del objetivo profundo", !!route && route.includes("Principal") && route.endsWith("Cifra"), route ?? "sin ruta");
  const chip = await ev<{ inside: boolean; last: string }>(`(()=>{const c=document.querySelector('[data-jav-deep-route]'),v=document.querySelector('[aria-label="Canvas de diseño"]').getBoundingClientRect();if(!c)return{inside:false,last:''};const l=c.lastElementChild.getBoundingClientRect(),r=c.getBoundingClientRect();return{inside:r.left>=v.left&&r.right<=v.right&&l.right<=r.right+0.5,last:c.lastElementChild.textContent}})()`).catch(() => ({ inside: false, last: "" }));
  check("la ruta accesible es completa y el objetivo se ve entero dentro del lienzo", !!route?.includes("Key figures › Fila 1") && chip.inside && chip.last.endsWith("Cifra"), JSON.stringify(chip));
  await key("keyUp", "Meta", "MetaLeft", 91); await sleep(80);
  check("soltar ⌘ quita la ruta sin mover el puntero", await ev("!document.querySelector('[data-jav-deep-route]')"));
  await click(cifra, META); await waitSelection("cifra");
  await key("keyDown", "Escape", "Escape", 27); await key("keyUp", "Escape", "Escape", 27);
  check("Escape tras el clic profundo sube al contenedor", await waitSelection("card-calls"));
  await key("keyDown", "Escape", "Escape", 27); await key("keyUp", "Escape", "Escape", 27);
  check("otro Escape sube un nivel más", await waitSelection("col-der"));
  await key("keyDown", "Enter", "Enter", 13); await key("keyUp", "Enter", "Enter", 13);
  check("Enter vuelve a entrar un nivel", await waitSelection("card-calls"));

  // Un Enter de verdad lleva su carácter: abrir la edición no puede sustituir el texto recién seleccionado.
  await clear(); await click(cifra, META); await waitSelection("cifra");
  const value = `document.querySelector('[data-jav-id="cifra"]').innerText`, before = await ev<string>(value);
  await session.page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r", unmodifiedText: "\r" });
  await key("keyUp", "Enter", "Enter", 13); await sleep(150);
  check("Enter edita el texto elegido sin borrarlo", await ev<string>(value) === before && await ev<boolean>("document.activeElement?.isContentEditable === true"), JSON.stringify(await ev(value)));
  await key("keyDown", "Escape", "Escape", 27); await key("keyUp", "Escape", "Escape", 27); await sleep(150);

  // Respuesta por gesto: el mismo objetivo, medida por separado (no suma gestos).
  const lat: Record<"clic" | "doble clic" | "⌘clic profundo", number[]> = { clic: [], "doble clic": [], "⌘clic profundo": [] };
  const keyFigures = await centerOf("cifra");
  for (let i = 0; i < iterations; i++) {
    await clear(); await armLatency("key-figures"); await click(keyFigures); const a = await latency(); if (a !== null) lat.clic.push(a);
    await sleep(60); await armLatency("fila-1"); await mouse("mousePressed", keyFigures, { down: true, clickCount: 2 }); await mouse("mouseReleased", keyFigures, { clickCount: 2 });
    const b = await latency(); if (b !== null) lat["doble clic"].push(b);
    await clear(); await armLatency("cifra"); await click(keyFigures, META); const c = await latency(); if (c !== null) lat["⌘clic profundo"].push(c);
  }
  report.latencyMs = Object.fromEntries(Object.entries(lat).map(([k, v]) => [k, { p50: p50(v), max: v.length ? Math.max(...v) : null, n: v.length }]));
  check("se midieron todas las respuestas", Object.values(lat).every((v) => v.length === iterations));
  await session.page.send("Page.captureScreenshot", { format: "png" }).then((s: { data: string }) => writeFile(join(out, "final.png"), Buffer.from(s.data, "base64")));
  check("sin errores JavaScript", session.page.errors.length === 0, session.page.errors.join(" | "));
  completed = true;
} finally {
  // El cierre no depende de poder escribir el informe: Chrome, servidor y temporales se liberan siempre.
  try {
    await writeFile(join(out, "report.json"), JSON.stringify({ runtime: session.runtime, iterations, ...report, checks, errors: session.page.errors, completed, ok: completed && checks.every((c) => c.passed) }, null, 2));
  } finally {
    await session.close();
  }
}
console.log(JSON.stringify({ clicks: report.clicks, latencyMs: report.latencyMs, route: report.route }, null, 2));
console.log(`${checks.filter((c) => c.passed).length}/${checks.length} · ${out}`);
if (checks.some((c) => !c.passed)) process.exitCode = 1;
