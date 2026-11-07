/**
 * Benchmark reproducible del renderer (Sprint 7 · requisito 8): servidor, documentos y perfil de Chrome aislados,
 * sin agentes. Cada ejecución arranca un servidor y un Chrome nuevos y mide carga, DOM, reposo, pan, scroll y
 * filtro de Capas y exportaciones por RPC (las mismas del MCP).
 *
 *   npm run build && npx tsx scripts/benchmark-renderer.ts [--sizes 1000,10000,50000] [--runs 5]
 *     [--dist <dir>] [--label baseline] [--out <file.json>] [--virtualize on|off] [--page-export-max 10000]
 *
 * `--dist` sirve otro editor compilado (JAV_DIST_DIR) para comparar contra una copia guardada de la línea base.
 * `--virtualize off` pone `localStorage["jav.virtualize"] = "off"` antes de cargar (sin efecto en builds sin culling).
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromeVersion, findChrome } from "./benchmark/chrome.ts";
import { benchmarkDocument, DEFAULT_SEED, fixtureHash, nodeCount } from "./benchmark/fixtures.ts";
import { ROOT, sleep, startSession, stats, type Session } from "./benchmark/harness.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const sizes = (arg("sizes") ?? "1000,10000,50000").split(",").map(Number).filter((n) => n > 0);
const runs = Math.max(1, Number(arg("runs") ?? 3));
const distDir = resolve(arg("dist") ?? join(ROOT, "dist"));
const label = arg("label") ?? "run";
const out = arg("out");
const virtualize = arg("virtualize") ?? "on";
const pageExportMax = Number(arg("page-export-max") ?? 10000);
const seed = Number(arg("seed") ?? DEFAULT_SEED);
/** Espera máxima a que el editor responda tras cargar (ms). Con 50k nodos la línea base supera los 120 s. */
const settleTimeout = Number(arg("settle-timeout") ?? 120_000);
/** Solo carga, asentado, DOM y reposo: para cargas donde lo demás no termina en un tiempo razonable. */
const loadOnly = process.argv.includes("--load-only");
/** Eventos de rueda del pan: con 50k nodos la línea base tarda segundos por frame, así que se acota (igual antes y después). */
const panEvents = (size: number) => Number(arg("pan-events") ?? (size >= 50000 ? 20 : 120));

const git = (...a: string[]) => {
  try {
    return execFileSync("git", a, { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    return null;
  }
};

/** Huella del editor compilado: hash de los nombres y bytes de `dist/assets` + index.html. */
async function distHash(dir: string): Promise<string> {
  const h = createHash("sha256");
  h.update(await readFile(join(dir, "index.html")));
  const assets = (await readdir(join(dir, "assets"))).sort();
  for (const f of assets) h.update(f).update(await readFile(join(dir, "assets", f)));
  return h.digest("hex");
}

const INIT = (v: string) => `
  try { localStorage.setItem("jav.virtualize", ${JSON.stringify(v)}); } catch {}
  window.__measure = { rectReads: 0, frames: 0, longTasks: 0, longestTask: 0 };
  const rect = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function() { window.__measure.rectReads++; return rect.call(this); };
  const raf = window.requestAnimationFrame;
  window.requestAnimationFrame = cb => raf(t => { window.__measure.frames++; cb(t); });
  try {
    new PerformanceObserver(list => { for (const e of list.getEntries()) { window.__measure.longTasks++;
      window.__measure.longestTask = Math.max(window.__measure.longestTask, e.duration); } }).observe({ type: "longtask", buffered: true });
  } catch {}
`;

type Metrics = Record<string, number>;

async function oneRun(size: number): Promise<Record<string, unknown>> {
  const doc = benchmarkDocument(size, seed);
  const session: Session = await startSession({ docs: { benchmark: doc }, distDir });
  try {
    const { page, rpc } = session;
    const loadMs = await session.open(INIT(virtualize));
    process.stderr.write(`  · cargado en ${Math.round(loadMs)} ms\n`);
    // Reposo tras cargar: fuentes, ResizeObserver y etiquetas del Overlay.
    await page.evaluate(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`, settleTimeout);
    const settledMs = await page.evaluate<number>("performance.now()", settleTimeout);
    process.stderr.write(`  · asentado en ${Math.round(settledMs)} ms\n`);
    await sleep(1500);
    const metrics = async (): Promise<Metrics> =>
      Object.fromEntries(((await page.send("Performance.getMetrics")).metrics as { name: string; value: number }[]).map((m) => [m.name, m.value]));
    const measure = async (work: string, timeoutMs = 300_000) => {
      process.stderr.write(`  · ${work.slice(0, 60).replace(/\s+/g, " ")}…\n`);
      await page.evaluate(`window.__measure = { rectReads: 0, frames: 0, longTasks: 0, longestTask: 0 }`);
      const before = await metrics();
      const t0 = Date.now();
      const result = await page.evaluate(work, timeoutMs);
      const wallMs = Date.now() - t0;
      const after = await metrics();
      return {
        ...(await page.evaluate<Record<string, number>>("window.__measure")), wallMs,
        taskMs: (after.TaskDuration! - before.TaskDuration!) * 1000, layoutMs: (after.LayoutDuration! - before.LayoutDuration!) * 1000,
        styleMs: (after.RecalcStyleDuration! - before.RecalcStyleDuration!) * 1000, heapMB: after.JSHeapUsedSize! / 1024 / 1024,
        ...(result && typeof result === "object" ? { result } : {}),
      };
    };
    const domCounts = () => page.evaluate<Record<string, number>>(`({
      elements: document.getElementsByTagName('*').length,
      canvasNodes: document.querySelectorAll('[data-jav-world] [data-jav-id]').length,
      canvasRoots: document.querySelector('[data-jav-world]').children.length,
      layerRows: document.querySelectorAll('[role="treeitem"]').length,
    })`);
    const dom = { ...(await domCounts()), nodesMetric: (await metrics()).Nodes, heapMB: (await metrics()).JSHeapUsedSize! / 1024 / 1024 };
    const idle = await measure(`new Promise(r => setTimeout(r, 2000))`);
    if (loadOnly) return { loadMs, settledMs, dom, idle, loadOnly: true, errors: page.errors, console: page.console.slice(0, 20) };
    const pan = await measure(`new Promise(resolve => {
      const viewport = document.querySelector('[data-jav-world]').parentElement;
      let n = 0; const tick = () => { viewport.dispatchEvent(new WheelEvent('wheel', { deltaX: 12, deltaY: 6, bubbles: true, cancelable: true }));
        if (++n < ${panEvents(size)}) requestAnimationFrame(tick); else requestAnimationFrame(() => requestAnimationFrame(resolve)); }; requestAnimationFrame(tick);
    })`);
    const afterPan = await domCounts();
    // Vista de trabajo: con «Ajustar» al cargar cabe todo en pantalla. Se acerca con ⌘/Ctrl + «=» (zoomStep, ×1,25
    // hacia el centro) hasta ≥ 100 % y se repite el pan: es donde el culling puede quitar raíces.
    // Antes, «Ajustar» (Mayús+1): el pan anterior dejó el contenido fuera y acercar daría una vista vacía.
    await page.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '!', code: 'Digit1', shiftKey: true, bubbles: true }))`);
    await sleep(1500);
    const zoomed = await page.evaluate<number>(`new Promise(resolve => {
      const label = () => [...document.querySelectorAll('button, span')].map(e => e.textContent.trim()).find(t => /^\\d+%$/.test(t));
      let n = 0; const step = () => {
        const z = parseInt(label() ?? '0', 10);
        if (z >= 100 || ++n > 60) return requestAnimationFrame(() => requestAnimationFrame(() => resolve(z)));
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '=', code: 'Equal', ctrlKey: true, metaKey: true, bubbles: true }));
        requestAnimationFrame(step);
      }; step();
    })`);
    await sleep(1000);
    const zoomedDom = { ...(await domCounts()), zoomPercent: zoomed };
    const zoomedPan = await measure(`new Promise(resolve => {
      const viewport = document.querySelector('[data-jav-world]').parentElement;
      let n = 0; const tick = () => { viewport.dispatchEvent(new WheelEvent('wheel', { deltaX: 12, deltaY: 6, bubbles: true, cancelable: true }));
        if (++n < ${panEvents(size)}) requestAnimationFrame(tick); else requestAnimationFrame(() => requestAnimationFrame(resolve)); }; requestAnimationFrame(tick);
    })`);
    const afterZoomedPan = await domCounts();
    // Scroll del árbol de Capas de arriba abajo en 40 pasos, un paso por frame.
    const layersScroll = await measure(`new Promise(resolve => {
      const tree = document.querySelector('[role="tree"]');
      const max = tree.scrollHeight - tree.clientHeight; let n = 0; let peak = 0;
      const tick = () => { tree.scrollTop = (max * ++n) / 40; peak = Math.max(peak, document.querySelectorAll('[role="treeitem"]').length);
        if (n < 40) requestAnimationFrame(tick); else requestAnimationFrame(() => resolve({ scrollHeight: tree.scrollHeight, peakRows: peak })); };
      requestAnimationFrame(tick);
    })`);
    const typeQuery = (text: string) => `new Promise(resolve => {
      const input = document.querySelector('input[aria-label="Buscar capas"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(text)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
      requestAnimationFrame(() => requestAnimationFrame(() => resolve({ rows: document.querySelectorAll('[role="treeitem"]').length,
        status: document.querySelector('[role="status"]')?.textContent ?? '' })));
    })`;
    const layersFilter = await measure(typeQuery("Texto 1-1"));
    const layersClear = await measure(typeQuery(""));
    const exports: Record<string, unknown> = {};
    const timed = async (key: string, method: string, params: Record<string, unknown>) => {
      const t0 = Date.now();
      try {
        const r = await rpc(method, params);
        exports[key] = { ms: Date.now() - t0, width: r.width, height: r.height, bytes: String(r.data ?? r.pdf ?? "").length };
      } catch (err) {
        exports[key] = { ms: Date.now() - t0, error: String(err instanceof Error ? err.message : err).slice(0, 300) };
      }
    };
    // Nodo lejano (fuera del viewport): mide también la materialización de raíces que no se ven.
    const far = `frame-${Math.round(size / 10) - 1}`;
    await timed("nodePng", "screenshot", { id: "frame-0", scale: 1 });
    await timed("farNodePng", "screenshot", { id: far, scale: 1 });
    await timed("farContextPng", "screenshot", { id: far, scale: 1, context: 200 });
    await timed("nodeJpeg", "exportImage", { id: "frame-0", format: "jpeg", scale: 1 });
    await timed("nodeWebp", "exportImage", { id: "frame-0", format: "webp", scale: 1 });
    await timed("nodePdf", "exportImage", { id: "frame-0", format: "pdf", scale: 1 });
    if (size <= pageExportMax) await timed("pagePng", "screenshot", { scale: 0.25 });
    else exports.pagePng = { skipped: `workload > --page-export-max ${pageExportMax}` };
    const afterExport = await domCounts();
    return { loadMs, settledMs, dom, idle, pan, afterPan, zoomedDom, zoomedPan, afterZoomedPan, layersScroll, layersFilter, layersClear, exports, afterExport, errors: page.errors, console: page.console.slice(0, 20) };
  } finally {
    await session.close();
  }
}

const chromePath = findChrome();
const env = {
  label, gitSha: git("rev-parse", "HEAD"), gitStatus: git("status", "--porcelain")?.split("\n").filter(Boolean) ?? [],
  diffHash: createHash("sha256").update(git("diff", "HEAD") ?? "").digest("hex"),
  distDir, distHash: await distHash(distDir), chromePath, chromeVersion: chromeVersion(chromePath), node: process.version,
  platform: `${process.platform}-${process.arch}`, virtualize, runs, seed, date: new Date().toISOString(),
};
const workloads: Record<string, unknown>[] = [];
let failed = false;
for (const size of sizes) {
  const doc = benchmarkDocument(size, seed);
  const samples: Record<string, unknown>[] = [];
  for (let r = 0; r < runs; r++) {
    process.stderr.write(`[bench ${label}] ${size} nodos · ejecución ${r + 1}/${runs}\n`);
    try {
      const s = await oneRun(size);
      if ((s.errors as string[]).length) failed = true;
      samples.push(s);
    } catch (err) {
      failed = true;
      samples.push({ error: String(err instanceof Error ? err.stack : err).slice(0, 1000) });
    }
  }
  const pick = (path: string) => samples.map((s) => path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], s) as number);
  const keys = ["loadMs", "settledMs", "dom.elements", "dom.canvasNodes", "dom.layerRows", "dom.heapMB", "idle.taskMs", "idle.rectReads",
    "pan.taskMs", "pan.wallMs", "pan.rectReads", "pan.longestTask", "pan.heapMB", "afterPan.canvasNodes",
    "zoomedDom.zoomPercent", "zoomedDom.elements", "zoomedDom.canvasRoots", "zoomedPan.taskMs", "zoomedPan.wallMs", "zoomedPan.rectReads", "zoomedPan.longestTask",
    "zoomedPan.heapMB", "afterZoomedPan.canvasRoots", "afterZoomedPan.elements", "layersScroll.taskMs", "layersScroll.wallMs",
    "layersScroll.longestTask", "layersFilter.taskMs", "layersFilter.wallMs", "layersClear.taskMs", "layersClear.wallMs",
    "exports.nodePng.ms", "exports.farNodePng.ms", "exports.farContextPng.ms", "exports.nodeJpeg.ms", "exports.nodeWebp.ms", "exports.nodePdf.ms", "exports.pagePng.ms"];
  workloads.push({ size, nodes: nodeCount(doc), panEvents: panEvents(size), fixtureHash: fixtureHash(doc), summary: Object.fromEntries(keys.map((k) => [k, stats(pick(k))])), samples });
}
const report = { env, workloads };
if (out) await writeFile(resolve(out), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ env, summary: workloads.map((w) => ({ size: w.size, nodes: w.nodes, fixtureHash: w.fixtureHash, summary: w.summary })) }, null, 2));
if (failed) process.exitCode = 1;
