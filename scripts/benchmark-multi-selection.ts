/** Selección real aislada: --roots 400 | --doc ruta.jav --page 1; --selected 5 --tab design|variables --dist ruta --dev --profile --out archivo.
 * --geometry atribuye las lecturas del lazo en una corrida aparte, sin perfil ni latencias. */
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { dirname, resolve, join } from "node:path";
import { blankDocument } from "../src/core/library/starter.ts";
import type { JavNode } from "../src/core/model/types.ts";
import { validateDocument } from "../src/core/model/schema.ts";
import { ROOT, freePort, startSession, sleep, until } from "./benchmark/harness.ts";
import { measureGeometry } from "./benchmark/geometryReads.ts";
import { assertSafePorts } from "./safePorts.ts";

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
let count = Number(arg("roots") ?? 400);
if (!Number.isSafeInteger(count) || count < 10 || count > 2000) throw new Error("--roots: entero entre 10 y 2000");
const tab = arg("tab") ?? "design";
if (!["design", "variables"].includes(tab)) throw new Error("--tab: design o variables");
const dev = process.argv.includes("--dev");
const profile = process.argv.includes("--profile");
const geometry = process.argv.includes("--geometry");
if (geometry && profile) throw new Error("--geometry y --profile requieren corridas separadas");
const selected = arg("selected") === undefined ? null : Number(arg("selected"));
if (selected !== null && (!Number.isSafeInteger(selected) || selected < 2)) throw new Error("--selected debe ser entero >=2");
const out = resolve(arg("out") ?? (geometry ? ".factory/multi-selection/geometry.json" : ".factory/multi-selection/report.json"));
let doc = blankDocument("Selección múltiple aislada");
let pageIndex = 0;
const columns = Math.ceil(Math.sqrt(count * 1.6));
doc.pages[0]!.children = Array.from({ length: count }, (_, i): JavNode => ({
  id: `frame-${i}`, type: "frame", name: `Frame ${i}`, x: (i % columns) * 190, y: Math.floor(i / columns) * 130,
  width: 160, height: 100, fill: "#f5f3ee", children: [
    { id: `title-${i}`, type: "text", text: `Pantalla ${i}`, x: 8, y: 8, width: 140, height: 20, fontSize: 14, color: "#222222" },
    ...Array.from({ length: 4 }, (_, j): JavNode => ({ id: `cell-${i}-${j}`, type: "rect", x: 8 + j * 36, y: 40, width: 30, height: 40, fill: j % 2 ? "#d1aa66" : "#8baacc" })),
  ],
}));
if (arg("doc")) {
  doc = validateDocument(JSON.parse(await readFile(resolve(arg("doc")!), "utf8")));
  pageIndex = Number(arg("page") ?? 0);
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0 || !doc.pages[pageIndex]) throw new Error("Página inválida");
  count = doc.pages[pageIndex]!.children.length;
}
if (selected !== null && selected > count) throw new Error("--selected supera las raíces disponibles");
const devPort = dev ? await freePort() : 0;
if (dev) { process.env.JAV_DEV = "1"; process.env.JAV_DEV_PORT = String(devPort); }
const session = await startSession({ docs: { benchmark: doc }, distDir: arg("dist") });
let vite: { close(): Promise<void> } | undefined;
let complete = false;
const results: Record<string, unknown> = {};
const { page } = session;
const key = async (key: string, code: string, windowsVirtualKeyCode: number, modifiers = 0) => {
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode, modifiers });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode, modifiers: 0 });
};
const mouse = (type: string, x: number, y: number, down = false, modifiers = 0) => page.send("Input.dispatchMouseEvent", { type, x, y, modifiers, button: type === "mouseMoved" && !down ? "none" : "left", buttons: down ? 1 : 0, clickCount: 1 });
const metrics = async () => Object.fromEntries(((await page.send("Performance.getMetrics")).metrics as { name: string; value: number }[]).map(m => [m.name, m.value]));
interface Profile { nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number } }[]; samples?: number[]; timeDeltas?: number[] }
async function checkedState(name: string) {
  const state = await page.evaluate(`({mounted:document.querySelectorAll('[data-jav-world] [data-jav-id]').length,selectionBoxes:document.querySelectorAll('div[class*="border-[1.5px]"]').length})`);
  const expected = name === "select-subset" ? selected! : count;
  if (["select-all", "select-subset", "marquee"].includes(name) && state.selectionBoxes !== expected + 5) throw new Error(`${name}: selección incompleta (${state.selectionBoxes} cajas, se esperaban ${expected + 5})`);
  return state;
}
const scenario = async (name: string, act: () => Promise<void>) => {
  if (geometry) {
    const run = async () => { await act(); await sleep(350); };
    if (name === "marquee") results[name] = { geometry: await measureGeometry(page, run), ...await checkedState(name) };
    else { await run(); await checkedState(name); }
    return;
  }
  const before = await metrics();
  await page.evaluate(`(()=>{const frames=[];let stopped=false,last=performance.now(),frame=0;const tick=()=>{const now=performance.now();frames.push(now-last);last=now;if(!stopped)frame=requestAnimationFrame(tick)};window.__multiStop=()=>{stopped=true;cancelAnimationFrame(frame);delete window.__multiStop;return frames};frame=requestAnimationFrame(tick)})()`);
  if (profile) { await page.send("Profiler.enable"); await page.send("Profiler.start"); }
  const start = performance.now();
  await act();
  await sleep(350);
  const wallMs = performance.now() - start;
  const frames = await page.evaluate<number[]>("window.__multiStop()");
  if (!frames.length) throw new Error("No se observaron cuadros durante la fase");
  const after = await metrics();
  let hot: unknown;
  if (profile) {
    const { profile: cpu } = await page.send("Profiler.stop") as { profile: Profile };
    const self = new Map<number, number>();
    cpu.samples?.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (cpu.timeDeltas?.[i] ?? 0) / 1000));
    hot = cpu.nodes.map(n => ({ ms: self.get(n.id) ?? 0, fn: n.callFrame.functionName, url: n.callFrame.url, line: n.callFrame.lineNumber + 1 })).filter(n => n.ms > 0).sort((a, b) => b.ms - a.ms).slice(0, 25);
    await writeFile(out.replace(/\.json$/, `-${name}.cpuprofile`), JSON.stringify(cpu));
  }
  const state = await checkedState(name);
  const selectionIds = (await session.rpc("getState", { detail: "concise" })).selection;
  results[name] = { wallMs: Math.round(wallMs), cpuMs: Math.round((after.TaskDuration! - before.TaskDuration!) * 1000), scriptMs: Math.round((after.ScriptDuration! - before.ScriptDuration!) * 1000), layoutMs: Math.round((after.LayoutDuration! - before.LayoutDuration!) * 1000), heapMB: Math.round(after.JSHeapUsedSize! / 1048576), maxFrameMs: Math.round(Math.max(...frames)), framesOver33: frames.filter(f => f > 33).length, frameSamples: frames.length, selectionIds, ...state, hot };
  console.log(name, JSON.stringify(results[name]));
};
try {
  await mkdir(dirname(out), { recursive: true });
  assertSafePorts({ server: session.port, ...(session.debugPort ? { browser: session.debugPort } : {}), ...(dev ? { vite: devPort } : {}) });
  if (dev) {
    process.env.JAV_PORT = String(session.port);
    const { createServer } = await import("vite");
    const server = await createServer({ configFile: join(ROOT, "vite.config.ts"), server: { port: devPort, strictPort: true, host: "localhost" }, logLevel: "error" });
    await server.listen(); vite = server;
    await page.send("Page.navigate", { url: `http://localhost:${devPort}/?view=editor` });
  } else {
    await until(() => page.evaluate("document.readyState === 'complete'"), 30_000);
    await session.open();
  }
  await until(() => page.evaluate("!!document.querySelector('[data-jav-world] [data-jav-id]')"));
  await page.evaluate(`document.querySelector('[aria-label="Canvas de diseño"]').focus()`);
  // Conserva el orden del documento: adelantar la página abarataría artificialmente los DFS de la base.
  for (let i = 0; i < pageIndex; i++) await key("PageDown", "PageDown", 34);
  await until(async () => (await session.rpc("getState", { detail: "concise" })).activePage.id === doc.pages[pageIndex]!.id);
  await sleep(300);
  await key("!", "Digit1", 49, 8);
  await sleep(1000);
  if (tab === "variables") {
    await page.evaluate(`(()=>{const el=[...document.querySelectorAll('[role="tab"]')].find(el=>el.textContent.trim()==='Variables');if(!el)throw new Error('Falta la pestaña Variables');el.click()})()`);
    await until(() => page.evaluate(`!![...document.querySelectorAll('[role="tab"][aria-selected="true"]')].find(el=>el.textContent.trim()==='Variables')`));
    await sleep(300);
  }
  const bounds = await page.evaluate<{ x: number; y: number; right: number; bottom: number }>(`(()=>{const roots=[...document.querySelector('[data-jav-world]').children].map(el=>el.getBoundingClientRect());return{x:Math.min(...roots.map(r=>r.x))-5,y:Math.min(...roots.map(r=>r.y))-30,right:Math.max(...roots.map(r=>r.right))+5,bottom:Math.max(...roots.map(r=>r.bottom))+5}})()`);
  await page.evaluate(`document.querySelector('[aria-label="Canvas de diseño"]').focus()`);
  if (selected === null) await scenario("select-all", () => key("a", "KeyA", 65, 4));
  else await scenario("select-subset", async () => {
    const ids = doc.pages[pageIndex]!.children.slice(0, selected).map(node => node.id);
    for (const [i, id] of ids.entries()) {
      const p = await page.evaluate<{ x: number; y: number } | null>(`(()=>{const id=${JSON.stringify(id)};const el=[...document.querySelectorAll('[data-jav-label]')].find(el=>el.getAttribute('data-jav-label')===id);if(!el)return null;const r=el.getBoundingClientRect();for(const dy of [0.25,0.5,0.75])for(const dx of [0.1,0.5,0.9]){const x=r.x+r.width*dx,y=r.y+r.height*dy;if(document.elementFromPoint(x,y)?.closest('[data-jav-label]')?.getAttribute('data-jav-label')===id)return{x,y}}return null})()`);
      if (!p) throw new Error("No hay una etiqueta visible para seleccionar la raíz");
      await mouse("mouseMoved", p.x, p.y);
      await mouse("mousePressed", p.x, p.y, true, i ? 8 : 0);
      await mouse("mouseReleased", p.x, p.y, false, i ? 8 : 0);
      await sleep(40);
    }
  });
  await scenario("selected-idle", async () => { await sleep(1000); });
  await scenario("selected-hover", async () => {
    for (let i = 1; i <= 24; i++) {
      await mouse("mouseMoved", bounds.x + (bounds.right - bounds.x) * i / 25, (bounds.y + bounds.bottom) / 2);
      await sleep(8);
    }
  });
  await key("Escape", "Escape", 27); await sleep(300);
  await scenario("marquee", async () => {
    const startsOnCanvas = await page.evaluate<boolean>(`(()=>{const el=document.elementFromPoint(${bounds.x},${bounds.y});return !!el?.closest('[aria-label="Canvas de diseño"]')&&!el.closest('[data-jav-ignore],[data-jav-id],[data-jav-label]')})()`);
    if (!startsOnCanvas) throw new Error("El recuadro debe empezar en una zona vacía del canvas");
    await mouse("mouseMoved", bounds.x, bounds.y); await mouse("mousePressed", bounds.x, bounds.y, true);
    for (let i = 1; i <= 24; i++) {
      await mouse("mouseMoved", bounds.x + (bounds.right - bounds.x) * i / 24, bounds.y + (bounds.bottom - bounds.y) * i / 24, true);
      await sleep(8);
    }
    await mouse("mouseReleased", bounds.right, bounds.bottom);
  });
  if (page.errors.length) throw new Error(page.errors.join("\n"));
  complete = true;
} finally {
  await writeFile(out, JSON.stringify({ count, selected, fixture: arg("doc") ? "document-copy" : "synthetic", tab, dev, profile, geometry, runtime: session.runtime, complete, results, errors: page.errors }, null, 2));
  await vite?.close(); await session.close();
}
