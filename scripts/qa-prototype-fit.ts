/**
 * B1 · Encaje del reproductor de prototipos con servidor, Chrome y documentos aislados: --dist ruta/dist --out carpeta.
 * Abre Jugar sobre frames grandes, iguales, pequeños, fijos y hug en claro/oscuro y ancho/estrecho; comprueba que las
 * cuatro esquinas caen dentro del escenario, que el frame queda centrado, que el hotspot inferior derecho responde a un
 * clic real tras escalar y redimensionar, y que jugar no emite ops ni cambia el documento.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { blankDocument } from "../src/core/library/starter.ts";
import { applyOps } from "../src/core/operations/ops.ts";
import type { JavNode } from "../src/core/model/types.ts";
import { startSession, sleep, until } from "./benchmark/harness.ts";
import { assertSafePorts } from "./safePorts.ts";

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
const out = resolve(arg("out") ?? `.factory/prototype-fit/${Date.now()}`);
await mkdir(out, { recursive: true });

const hotspot = (id: string, x: number, y: number): JavNode => ({ id, type: "frame", name: "Ir al destino", x, y, width: 120, height: 60, fill: "#f97316", prototype: [{ trigger: "click", action: "navigate", targetId: "destino" }], children: [] });
const fixed = (id: string, width: number, height: number, x: number): JavNode => ({ id, type: "frame", name: id, x, y: 0, width, height, fill: "#dbeafe", children: [
  { id: `${id}-tl`, type: "rect", x: 0, y: 0, width: 24, height: 24, fill: "#16a34a" },
  { id: `${id}-tr`, type: "rect", x: width - 24, y: 0, width: 24, height: 24, fill: "#16a34a" },
  { id: `${id}-bl`, type: "rect", x: 0, y: height - 24, width: 24, height: 24, fill: "#16a34a" },
  hotspot(`${id}-hot`, width - 120, height - 60),
] });
// Hug: auto layout cuyo tamaño sale de los hijos (1600×1000) y cuyo hotspot es el último hijo.
const hug: JavNode = { id: "hug", type: "frame", name: "hug", x: 0, y: 2000, width: "hug", height: "hug", layout: "vertical", fill: "#fce7f3", children: [
  { id: "hug-body", type: "rect", width: 1600, height: 940, fill: "#fbcfe8" },
  { ...hotspot("hug-hot", 0, 0), width: 1600 },
] } as JavNode;
const doc = applyOps(blankDocument("B1 encaje"), [
  { op: "insert", node: fixed("grande", 1440, 900, 0) },
  { op: "insert", node: fixed("pequeno", 400, 300, 1600) },
  { op: "insert", node: fixed("igual", 1280, 600, 2100) },
  { op: "insert", node: hug },
  { op: "insert", node: { id: "destino", type: "frame", name: "Destino", x: 4000, y: 0, width: 600, height: 400, fill: "#dcfce7", children: [] } },
]).doc;

const session = await startSession({ docs: { b1: doc }, distDir: arg("dist"), width: 1280, height: 800 });
const checks: { name: string; passed: boolean; detail?: string }[] = [];
const measures: Record<string, unknown>[] = [];
const shots: string[] = [];
let completed = false;
const check = (name: string, passed: boolean, detail?: string) => { checks.push({ name, passed, ...(detail ? { detail } : {}) }); if (!passed) console.error(`FALLA: ${name}${detail ? ` (${detail})` : ""}`); };
const ev = <T>(js: string) => session.page.evaluate<T>(js);
const PLAYER = '[aria-label="Reproducir prototipo"]';
const click = async (x: number, y: number) => {
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await session.page.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
};
const clickSel = async (sel: string) => {
  const r = await until(() => ev<{ x: number; y: number } | null>(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;const r=e.getBoundingClientRect();return r.width?{x:r.x+r.width/2,y:r.y+r.height/2}:null})()`), 10_000);
  await click(r.x, r.y);
};
const viewport = (width: number, height: number) => session.page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
const theme = async (t: "light" | "dark") => {
  await ev(`(()=>{const k='jav.editorPrefs';const v=JSON.parse(localStorage.getItem(k)||'{}');v.theme=${JSON.stringify(t)};localStorage.setItem(k,JSON.stringify(v));})()`);
  await session.open();
};
const shot = async (name: string) => {
  const s = await session.page.send("Page.captureScreenshot", { format: "png" }) as { data: string };
  const file = join(out, `${name}.png`); await writeFile(file, Buffer.from(s.data, "base64")); shots.push(file);
};
interface Fit { stage: DOMRectInit; frame: DOMRectInit; hot: DOMRectInit | null; activeId: string | null }
const measure = () => ev<Fit>(`(()=>{const p=document.querySelector(${JSON.stringify(PLAYER)});const st=p.querySelector('[data-active="true"]').parentElement;const box=o=>{if(!o)return null;const r=o.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}};const act=p.querySelector('[data-active="true"]');return{stage:box(st),frame:box(act.querySelector('[data-jav-id]')),hot:box(act.querySelector('[data-jav-id$="-hot"]')),activeId:act.querySelector('[data-jav-id]')?.getAttribute('data-jav-id')??null}})()`);
const opsSent = () => ev<number>("window.__b1ops.length");

async function play(id: string) {
  await clickSel(`[data-layer-id="${id}"]`); await sleep(150);
  await clickSel('[aria-label="Más acciones"]'); await sleep(150);
  await clickSel('[role="menuitem"][aria-label="Diseñar"]'); await sleep(150);
  await clickSel('[role="menuitem"][aria-label="Reproducir prototipo"]');
  await until(() => ev<boolean>(`!!document.querySelector('${PLAYER} [data-active="true"] [data-jav-id]')`), 10_000); await sleep(250);
}
function assertFit(label: string, f: Fit, expectScaled: boolean) {
  const s = f.stage as Required<DOMRectInit>, r = f.frame as Required<DOMRectInit>, tol = 1;
  measures.push({ label, ...f });
  const corners = [[r.x, r.y], [r.x + r.width, r.y], [r.x, r.y + r.height], [r.x + r.width, r.y + r.height]];
  check(`${label}: cuatro esquinas dentro del escenario`, corners.every(([x, y]) => x! >= s.x - tol && y! >= s.y - tol && x! <= s.x + s.width + tol && y! <= s.y + s.height + tol), JSON.stringify({ s, r }));
  const cx = r.x + r.width / 2 - (s.x + s.width / 2), cy = r.y + r.height / 2 - (s.y + s.height / 2);
  check(`${label}: centrado`, Math.abs(cx) <= tol && Math.abs(cy) <= tol, `dx=${cx.toFixed(2)} dy=${cy.toFixed(2)}`);
  if (expectScaled) check(`${label}: toca un borde del escenario al escalar`, Math.abs(r.width - s.width) <= tol || Math.abs(r.height - s.height) <= tol, JSON.stringify({ s, r }));
  const h = f.hot as Required<DOMRectInit> | null;
  check(`${label}: hotspot inferior derecho visible`, !!h && h.x + h.width <= s.x + s.width + tol && h.y + h.height <= s.y + s.height + tol);
}
async function hitHotspot(label: string) {
  const f = await measure(), h = f.hot as Required<DOMRectInit>;
  // Punto cerca de la esquina inferior derecha del hotspot: la zona que antes quedaba recortada.
  await click(h.x + h.width - 4, h.y + h.height - 4); await sleep(200);
  check(`${label}: clic real en el hotspot navega`, (await measure()).activeId === "destino");
  await clickSel(`${PLAYER} button:nth-child(1)`); await sleep(150); // Volver
  check(`${label}: Volver regresa al frame`, (await measure()).activeId !== "destino");
}
async function exit() { await session.page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }); await session.page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }); await sleep(200); }

try {
  assertSafePorts({ server: session.port, ...(session.debugPort ? { browser: session.debugPort } : {}) });
  await viewport(1280, 800);
  await session.open();
  const before = JSON.stringify((await session.rpc("getNodes", { docId: "b1", ids: ["grande", "pequeno", "igual", "hug", "destino"], depth: 8 })));
  const watch = "window.__b1ops=[];const __s=WebSocket.prototype.send;WebSocket.prototype.send=function(raw){try{const m=JSON.parse(raw);if(m.type==='ops'||m.ops)window.__b1ops.push(m.type)}catch{}return __s.call(this,raw)};";
  for (const t of ["light", "dark"] as const) {
    await theme(t); await ev(watch);
    for (const [w, h] of [[1280, 800], [720, 800]] as const) {
      await viewport(w, h); await sleep(200);
      for (const id of ["grande", "igual", "pequeno", "hug"]) {
        const label = `${t} ${w}×${h} ${id}`;
        await play(id);
        const f = await measure();
        const s = f.stage as Required<DOMRectInit>;
        const natural = id === "grande" ? [1440, 900] : id === "igual" ? [1280, 600] : id === "pequeno" ? [400, 300] : [1600, 1000];
        assertFit(label, f, natural[0]! > s.width || natural[1]! > s.height);
        if (id === "pequeno") check(`${label}: no se amplía`, Math.abs((f.frame as Required<DOMRectInit>).width - 400) <= 1);
        await shot(`${t}-${w}-${id}`);
        await hitHotspot(label);
        if (id === "grande") {
          // Redimensionar con el reproductor abierto vuelve a encajar.
          await viewport(w === 1280 ? 960 : 1280, 600); await sleep(300);
          assertFit(`${label} → redimensionado`, await measure(), true);
          await shot(`${t}-${w}-${id}-resize`);
          await hitHotspot(`${label} → redimensionado`);
          await viewport(w, h); await sleep(300);
        }
        await exit();
        check(`${label}: Escape cierra`, !(await ev<boolean>(`!!document.querySelector('${PLAYER}')`)));
      }
    }
    check(`${t}: jugar no emite ops`, (await opsSent()) === 0);
  }
  const after = JSON.stringify((await session.rpc("getNodes", { docId: "b1", ids: ["grande", "pequeno", "igual", "hug", "destino"], depth: 8 })));
  check("el documento no cambia al jugar", before === after);
  check("sin errores JavaScript", session.page.errors.length === 0, session.page.errors.join(" | "));
  completed = true;
} finally {
  const ok = completed && checks.every((c) => c.passed);
  await writeFile(join(out, "report.json"), JSON.stringify({ runtime: session.runtime, checks, measures, shots, errors: session.page.errors, completed, ok }, null, 2));
  await session.close();
  console.log(`${checks.filter((c) => c.passed).length}/${checks.length} comprobaciones · informe en ${join(out, "report.json")}`);
  process.exitCode = ok ? 0 : 1;
}
