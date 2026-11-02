/** Reproducible renderer workload; isolated documents/profile, no agent calls.
 * npm run build && npx tsx scripts/benchmark-renderer.ts [output.json]
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:net";
import { blankDocument } from "../src/core/library/starter.ts";
import { summarize } from "./bench/stats.ts";

const root = resolve(import.meta.dirname, "..");
const tmp = await mkdtemp(join(tmpdir(), "jav-benchmark-"));
const children: ChildProcess[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function freePort() {
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((r) => server.close(() => r()));
  return port;
}
async function until<T>(read: () => Promise<T>): Promise<NonNullable<T>> {
  for (let n = 0; n < 100; n++) {
    const result = await read().catch(() => null);
    if (result) return result;
    await sleep(100);
  }
  throw new Error("benchmark: tiempo de espera agotado");
}
let ws: WebSocket | undefined;
try {
  const port = await freePort();
  const debugPort = await freePort();
  const docs = join(tmp, "documents");
  await mkdir(docs);
  const doc = blankDocument("Benchmark 1000 nodes");
  doc.pages[0].children = Array.from({ length: 100 }, (_, i) => ({
    id: `frame-${i}`, type: "frame", name: `Frame ${i}`, x: (i % 10) * 210, y: Math.floor(i / 10) * 210,
    width: 200, height: 200, fill: "#202030", children: Array.from({ length: 9 }, (_, j) => ({
      id: `text-${i}-${j}`, type: "text", text: `Node ${i}-${j}`, x: 10, y: j * 20, width: 180, height: 18,
    })),
  }));
  await writeFile(join(docs, "benchmark.jav"), JSON.stringify(doc));
  const start = performance.now();
  children.push(spawn(process.execPath, ["--import", "tsx", "src/server/main.ts"], {
    cwd: root, env: { ...process.env, JAV_PORT: String(port), JAV_DOCS_DIR: docs }, stdio: "ignore",
  }));
  await until(async () => (await fetch(`http://127.0.0.1:${port}/api/health`)).ok);
  const serverReadyMs = performance.now() - start;
  children.push(spawn(process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
    "--headless=new", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${join(tmp, "chrome")}`,
    "--window-size=1440,900", "about:blank",
  ], { stdio: "ignore" }));
  const target = await until(async () => {
    const list = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json() as { type: string; webSocketDebuggerUrl: string }[];
    return list.find((t) => t.type === "page");
  });
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws!.onopen = r);
  let seq = 0;
  const waiting = new Map<number, (value: any) => void>();
  const errors: string[] = [];
  ws.onmessage = (event) => {
    const m = JSON.parse(String(event.data));
    if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); }
    if (m.method === "Runtime.exceptionThrown") errors.push(JSON.stringify(m.params));
  };
  const send = async (method: string, params = {}) => {
    const id = ++seq;
    let timer: ReturnType<typeof setTimeout>;
    const result = await new Promise<any>((resolve, reject) => {
      timer = setTimeout(() => { waiting.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 60_000); // 1100 frames ≈ 18 s de carga medida
      waiting.set(id, resolve);
      ws!.send(JSON.stringify({ id, method, params }));
    }).finally(() => clearTimeout(timer));
    if (result.error) throw new Error(JSON.stringify(result.error));
    return result.result;
  };
  const evaluate = async (expression: string) => {
    const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Performance.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.__measure = { rectReads: 0, frames: 0, deltas: [], last: 0 };
    const rect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function() { window.__measure.rectReads++; return rect.call(this); };
    const raf = window.requestAnimationFrame;
    window.requestAnimationFrame = cb => raf(t => { const m = window.__measure; m.frames++; if (m.last && t !== m.last) m.deltas.push(t - m.last); m.last = t; cb(t); });
  ` });
  await send("Page.navigate", { url: `http://127.0.0.1:${port}/` });
  await until(() => evaluate(`document.querySelectorAll('[data-jav-world] [data-jav-id]').length === 1000`));
  await sleep(1500);
  const metrics = async () => Object.fromEntries((await send("Performance.getMetrics")).metrics.map((m: { name: string; value: number }) => [m.name, m.value]));
  const measure = async (work: string) => {
    await evaluate(`window.__measure = { rectReads: 0, frames: 0, deltas: [], last: 0 }`);
    const before = await metrics();
    await evaluate(work);
    const after = await metrics();
    const { deltas, ...m } = await evaluate("window.__measure");
    return { ...m, frameMs: summarize(deltas), taskMs: (after.TaskDuration - before.TaskDuration) * 1000,
      heapMB: after.JSHeapUsedSize / 1024 / 1024 };
  };
  const idle = await measure(`new Promise(r => setTimeout(r, 2000))`);
  const pan = await measure(`new Promise(resolve => {
    const viewport = document.querySelector('[data-jav-world]').parentElement;
    let n = 0; const tick = () => { viewport.dispatchEvent(new WheelEvent('wheel', { deltaX: 2, deltaY: 1, bubbles: true, cancelable: true }));
      if (++n < 1100) requestAnimationFrame(tick); else resolve(); }; requestAnimationFrame(tick);
  })`);
  const report = { workload: "1000 nodes; 2s idle; 1100 wheel events (one per frame)", runtime: await evaluate("navigator.userAgent"), serverReadyMs, idle, pan, errors };
  if (process.argv[2]) await writeFile(resolve(process.argv[2]), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
  if (errors.length) process.exitCode = 1;
} finally {
  ws?.close();
  for (const child of children.reverse()) {
    if (child.exitCode !== null) continue;
    const exit = new Promise((r) => child.once("exit", r));
    child.kill("SIGTERM");
    await Promise.race([exit, sleep(2000)]);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
  await rm(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
}
