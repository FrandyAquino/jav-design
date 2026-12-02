/** Arrastre real aislado: --dist ruta/dist --zoom 1 --motion --cpu 1|4 --out carpeta. */
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { blankDocument } from "../src/core/library/starter.ts";
import { applyOps } from "../src/core/operations/ops.ts";
import { startSession, sleep, until } from "./benchmark/harness.ts";
import { assertSafePorts } from "./safePorts.ts";

const arg = (name: string) => { const index = process.argv.indexOf(`--${name}`); return index < 0 ? undefined : process.argv[index + 1]; };
const targetZoom = Number(arg("zoom") ?? 1);
const motion = process.argv.includes("--motion");
const cpuRate = Number(arg("cpu") ?? 1);
if (![1, 4].includes(cpuRate)) throw new Error("--cpu debe ser 1 o 4");
if (!Number.isFinite(targetZoom) || targetZoom < 0.25 || targetZoom > 4) throw new Error("--zoom debe estar entre 0.25 y 4");
const out = resolve(arg("out") ?? `.factory/canvas-drag/${Date.now()}`);
await mkdir(out, { recursive: true });
const doc = applyOps(blankDocument("Arrastre aislado"), [
  { op: "insert", node: { id: "drag-root", type: "frame", name: "Frame para mover", x: 0, y: 0, width: 400, height: 260, fill: "#f5f3ee", children: [{ id: "drag-child", type: "rect", name: "Contenido interior", x: 40, y: 50, width: 220, height: 120, fill: "#8baacc", radius: 12 }] } },
  { op: "insert", node: { id: "foreign-root", type: "frame", name: "Cambio ajeno", x: 550, y: 0, width: 150, height: 120, fill: "#e5c69d" } },
]).doc;
interface Box { x: number; y: number; w: number; h: number }
interface View { selection: string[]; root: Box; child: Box; overlay: Box | null; zoom: number }
const session = await startSession({ docs: { benchmark: doc }, distDir: arg("dist") });
const checks: { name: string; passed: boolean }[] = [];
let completed = false;
const states: Record<string, View> = {};
interface MotionSample { time: number; root: Box; overlay: Box | null; error: number }
let motionSamples: MotionSample[] = [];
const check = (name: string, passed: boolean) => { checks.push({ name, passed }); if (!passed) console.error(`FALLA: ${name}`); };
const point = (selector: string) => session.page.evaluate<{ x: number; y: number }>(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
const mouse = (type: string, p: { x: number; y: number }, down = false) => session.page.send("Input.dispatchMouseEvent", { type, ...p, button: type === "mouseMoved" && !down ? "none" : "left", buttons: down ? 1 : 0, clickCount: 1 });
const key = async (key: string, code: string, windowsVirtualKeyCode: number, modifiers = 0) => {
  await session.page.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode, modifiers });
  await session.page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode, modifiers });
};
const measure = () => session.page.evaluate<View>(`(()=>{const box=e=>{if(!e)return null;const r=e.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}};return{selection:[...document.querySelectorAll('[role="treeitem"][aria-selected="true"]')].map(e=>e.getAttribute('data-layer-id')),root:box(document.querySelector('[data-jav-world] [data-jav-id="drag-root"]')),child:box(document.querySelector('[data-jav-world] [data-jav-id="drag-child"]')),overlay:box(document.querySelector('[data-jav-handle="se"]')?.parentElement),zoom:new DOMMatrix(document.querySelector('[data-jav-world]').style.transform).a}})()`);
const click = async (selector: string) => { const p = await point(selector); await mouse("mouseMoved", p); await mouse("mousePressed", p, true); await mouse("mouseReleased", p); await sleep(100); };
const selectRoot = async () => {
  let previous = '', stable = 0;
  await until(async () => {
    const current = await session.page.evaluate<{ key: string; hit: boolean }>(`(()=>{const el=document.querySelector('[data-jav-label="drag-root"]');if(!el)return{key:'',hit:false};const r=el.getBoundingClientRect();const target=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return{key:[r.x,r.y,r.width,r.height].join(','),hit:!!target&&el.contains(target)}})()`);
    stable = current.hit && current.key === previous ? stable + 1 : 0;
    previous = current.key;
    return stable >= 3;
  }, 5000);
  await click('[data-jav-label="drag-root"]');
  await until(async () => { const state = await measure(); return state.selection.join() === 'drag-root' && !!state.overlay; }, 5000);
};
const capture = async (name: string) => { const shot = await session.page.send("Page.captureScreenshot", { format: "png" }); await writeFile(join(out, `${name}.png`), Buffer.from(shot.data, "base64")); };
const reset = async () => { await session.rpc("batch", { ops: [{ op: "update", id: "drag-root", props: { x: 0, y: 0 } }, { op: "update", id: "drag-child", props: { x: 40, y: 50 } }] }); await sleep(120); await selectRoot(); };
const rootPosition = async () => (await session.rpc("getNodes", { ids: ["drag-root"], depth: 0 })).nodes[0] as { x: number; y: number };
try {
  assertSafePorts({ server: session.port, ...(session.debugPort ? { browser: session.debugPort } : {}) });
  // Electron aún puede estar resolviendo loadURL de Inicio: no abortarlo con nuestra navegación de prueba.
  await until(() => session.page.evaluate("document.readyState === 'complete'"), 30_000);
  await session.open("localStorage.setItem('jav.canvas.snap','0');localStorage.setItem('jav.canvas.pixel','0')");
  await session.page.send("Emulation.setCPUThrottlingRate", { rate: cpuRate });
  await until(() => session.page.evaluate("!!document.querySelector('[data-jav-label=\"drag-root\"]')"));
  states.initial = await measure();
  await selectRoot();
  if (targetZoom !== 1) {
    await key("@", "Digit2", 50, 8);
    await sleep(250);
    const center = await point('[data-jav-world] [data-jav-id="drag-root"]');
    const direction = (await measure()).zoom > targetZoom ? 1 : -1;
    for (let i = 0; i < 80; i++) {
      const zoom = (await measure()).zoom;
      if (direction > 0 ? zoom <= targetZoom : zoom >= targetZoom) break;
      await session.page.send("Input.dispatchMouseEvent", { type: "mouseWheel", ...center, deltaX: 0, deltaY: direction * 20, modifiers: 2 });
      await sleep(20);
    }
    await sleep(150);
  }
  states.before = await measure();
  const child = await point('[data-jav-world] [data-jav-id="drag-child"]');
  if (motion) await session.page.evaluate(`(() => {
    const samples = [];
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
    document.body.append(probe);
    let frame = 0, width = 1;
    const box = el => { if (!el) return null; const r = el.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height}; };
    // ResizeObserver corre después de los rAF/layout y antes de pintar: no acepta solo el estado asentado.
    const observer = new ResizeObserver(() => {
      const root = box(document.querySelector('[data-jav-world] [data-jav-id="drag-root"]'));
      const overlay = box(document.querySelector('[data-jav-handle="se"]')?.parentElement);
      if (root) samples.push({time:performance.now(),root,overlay,error:overlay ? Math.max(...['x','y','w','h'].map(k=>Math.abs(root[k]-overlay[k]))) : 9999});
    });
    observer.observe(probe);
    const tick = () => { probe.style.width = (width = width === 1 ? 2 : 1) + 'px'; frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick);
    window.__javMotionStop = () => { cancelAnimationFrame(frame); observer.disconnect(); probe.remove(); delete window.__javMotionStop; return samples; };
  })()`);
  await mouse("mouseMoved", child); await mouse("mousePressed", child, true); await sleep(40);
  states.pressed = await measure();
  check("preserva el frame al presionar sobre su contenido", states.pressed.selection.join() === "drag-root");
  const destination = { x: child.x + 70, y: child.y + 35 };
  if (motion) {
    for (let i = 1; i <= 40; i++) {
      await mouse("mouseMoved", { x: child.x + i * 4, y: child.y + i * 2 }, true);
      await sleep(8);
    }
  }
  await mouse("mouseMoved", destination, true); await sleep(80);
  if (motion) {
    motionSamples = await session.page.evaluate<MotionSample[]>("window.__javMotionStop()");
    const moving = motionSamples.filter((sample, i) => i > 0 && (sample.root.x !== motionSamples[i - 1]!.root.x || sample.root.y !== motionSamples[i - 1]!.root.y));
    check("observa al menos diez cuadros en movimiento", moving.length >= 10);
    check("borde alineado antes de pintar cada cuadro del arrastre", motionSamples.every(sample => sample.error <= 1));
  }
  states.moved = await measure();
  check("mueve el frame completo", Math.abs(states.moved.root.x - states.before.root.x - 70) < 1);
  check("contorno y frame permanecen unidos", !!states.moved.overlay && Math.abs(states.moved.overlay.x - states.moved.root.x) < 1 && Math.abs(states.moved.overlay.y - states.moved.root.y) < 1);
  await mouse("mouseReleased", destination); await sleep(150);
  await reset();
  await click('[data-jav-world] [data-jav-id="drag-child"]');
  check("un clic sin arrastrar sigue eligiendo el hijo", (await measure()).selection.join() === "drag-child");
  await selectRoot();
  const label = await point('[data-jav-label="drag-root"]');
  await mouse("mouseMoved", label); await mouse("mousePressed", label, true);
  const moved = { x: label.x + 80, y: label.y + 40 };
  await mouse("mouseMoved", moved, true); await sleep(100);
  states.beforeForeign = await measure();
  await session.rpc("batch", { agent: "Cambio ajeno", ops: [{ op: "update", id: "foreign-root", props: { fill: "#d1aa66" } }] });
  await sleep(150); states.afterForeign = await measure();
  check("revisión ajena conserva la posición provisional", Math.abs(states.afterForeign.root.x - states.beforeForeign.root.x) < 0.1 && Math.abs(states.afterForeign.root.y - states.beforeForeign.root.y) < 0.1);
  await capture("arrastre-concurrente");
  await mouse("mouseReleased", moved); await sleep(150);
  const final = await rootPosition();
  check("soltar después del cambio ajeno guarda el movimiento", Math.abs(final.x - 80 / states.afterForeign.zoom) < 0.02 && Math.abs(final.y - 40 / states.afterForeign.zoom) < 0.02);
  await session.rpc("undo"); await sleep(100);
  check("un deshacer revierte solo el movimiento", (await rootPosition()).x === 0);
  const other = (await session.rpc("getNodes", { ids: ["foreign-root"], depth: 0 })).nodes[0];
  check("deshacer conserva el cambio ajeno", other.fill === "#d1aa66");
  await selectRoot();
  const cancelFrom = await point('[data-jav-label="drag-root"]');
  await mouse("mousePressed", cancelFrom, true);
  await mouse("mouseMoved", { x: cancelFrom.x + 60, y: cancelFrom.y + 20 }, true);
  await key("Escape", "Escape", 27);
  await mouse("mouseReleased", { x: cancelFrom.x + 60, y: cancelFrom.y + 20 });
  await sleep(100);
  check("Escape cancela sin guardar", (await rootPosition()).x === 0);
  check("sin errores JavaScript", session.page.errors.length === 0);
  check("sin advertencias de sincronización React", !session.page.console.some(line => /flushSync|ResizeObserver loop/.test(line)));
  completed = true;
} finally {
  await writeFile(join(out, "report.json"), JSON.stringify({ runtime: session.runtime, targetZoom, cpuRate, motionSamples, states, checks, errors: session.page.errors, console: session.page.console, completed, ok: completed && checks.length > 0 && checks.every(check => check.passed) }, null, 2));
  await session.close();
}
console.log(`${checks.filter(check => check.passed).length}/${checks.length} · ${out}`);
if (checks.some(check => !check.passed)) process.exitCode = 1;
