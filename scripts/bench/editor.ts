/** Rendimiento del editor real (build de producción) en Chrome headless por CDP, con servidor y perfil aislados.
 * npm run build && node --import tsx scripts/bench/editor.ts [--out archivo.json] [--frames N]
 *
 * Por escenario: duración de cada frame (delta entre rAF), long tasks (> 50 ms) y heap.
 *  - pan (rueda), zoom (⌘/Ctrl + rueda), arrastrar una tarjeta, seleccionar con clic (clic → 2 frames),
 *  - deltas remotos: un «agente» edita por RPC a ~30 lotes/s mientras se mide el editor en reposo,
 *  - jav_screenshot de una tarjeta.
 * Entrada real con Input.dispatchMouseEvent (pasa por el mismo camino que el ratón).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { writeFileSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:net";
import { environment, printTable, summarize, type BenchResult } from "./stats.ts";
import { makeDoc } from "./fixtures.ts";
import { assertSafePorts } from "../safePorts.ts";

const arg = (flag: string) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const out = arg("--out");
const frames = Number(arg("--frames") ?? 1100);
const root = resolve(import.meta.dirname, "../..");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function freePort() {
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((r) => server.close(() => r()));
  return port;
}
async function until<T>(read: () => Promise<T>, tries = 300): Promise<NonNullable<T>> {
  for (let n = 0; n < tries; n++) {
    const result = await read().catch(() => null);
    if (result) return result;
    await sleep(100);
  }
  throw new Error("bench editor: tiempo de espera agotado");
}

const results: (BenchResult & { longTasks?: number; longTaskMaxMs?: number; heapMB?: number })[] = [];
/** Escribe lo medido hasta ahora: si un escenario tumba la página, no se pierde lo anterior. */
const flush = () => {
  if (out) writeFileSync(resolve(out), JSON.stringify({ suite: "editor", env: environment(), partial: true, results }, null, 2) + "\n");
};
const asResult = (name: string, samples: number[]): BenchResult => ({
  name, ...summarize(samples), gc: { samplesWithGc: 0, gcPauses: 0, gcTotalMs: 0, p99WithoutGc: "insuficiente" },
});

const RECORDER = `
  window.__bench = { frames: [], long: [], msgs: [], recording: false, last: 0 };
  new PerformanceObserver((l) => { if (window.__bench.recording) for (const e of l.getEntries()) window.__bench.long.push(e.duration); })
    .observe({ entryTypes: ["longtask"] });
  const loop = (t) => { const b = window.__bench; if (b.recording && b.last) b.frames.push(t - b.last); b.last = t; requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  // Coste síncrono de cada mensaje del servidor (parseo + store) y hasta el siguiente frame pintado.
  const Native = window.WebSocket;
  window.WebSocket = class extends Native {
    constructor(...a) {
      super(...a);
      const add = this.addEventListener.bind(this);
      this.addEventListener = (type, fn, opts) => add(type, type !== "message" ? fn : (ev) => {
        const t0 = performance.now(); fn(ev); const t1 = performance.now();
        if (window.__bench.recording && String(ev.data).startsWith('{"type":"doc')) requestAnimationFrame(() => requestAnimationFrame((t2) => window.__bench.msgs.push([t1 - t0, performance.now() - t0])));
      }, opts);
      let handler = null;
      Object.defineProperty(this, "onmessage", { get: () => handler, set: (fn) => { handler = fn; } });
      add("message", (ev) => { if (!handler) return; const t0 = performance.now(); handler.call(this, ev); const t1 = performance.now();
        if (window.__bench.recording && String(ev.data).startsWith('{"type":"doc')) requestAnimationFrame(() => requestAnimationFrame(() => window.__bench.msgs.push([t1 - t0, performance.now() - t0]))); });
    }
  };
`;

async function suite(label: string, cards: number) {
  const tmp = await mkdtemp(join(tmpdir(), "jav-bench-editor-"));
  const children: ChildProcess[] = [];
  let ws: WebSocket | undefined;
  try {
    const port = await freePort();
    const debugPort = await freePort();
    assertSafePorts({ server: port, browser: debugPort });
    const docs = join(tmp, "documents");
    await mkdir(docs);
    await writeFile(join(docs, "bench.jav"), JSON.stringify(makeDoc(cards)));
    children.push(spawn(process.execPath, ["--import", "tsx", "src/server/main.ts"], {
      cwd: root, env: { ...process.env, JAV_PORT: String(port), JAV_DOCS_DIR: docs, JAV_PRIVATE_DIR: join(tmp, "private"), JAV_SPAWN: "0", ...(process.env.BENCH_DIST_DIR ? { JAV_DIST_DIR: resolve(process.env.BENCH_DIST_DIR) } : {}), JAV_EXPORT_SANDBOX: join(tmp, "exports"), JAV_SKILLS_DIR: join(tmp, "skills"), JAV_FONTS_OFFLINE: "1" },
      stdio: ["ignore", "ignore", "inherit"],
    }));
    await until(async () => (await fetch(`http://127.0.0.1:${port}/api/health`)).ok);
    children.push(spawn(process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
      "--headless=new", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${join(tmp, "chrome")}`, "--window-size=1440,900",
      "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "about:blank",
    ], { stdio: "ignore" }));
    const target = await until(async () => {
      const list = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json() as { type: string; webSocketDebuggerUrl: string }[];
      return list.find((t) => t.type === "page");
    });
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => (ws!.onopen = r));
    let seq = 0;
    const waiting = new Map<number, (value: any) => void>();
    const errors: string[] = [];
    ws.onmessage = (event) => {
      const m = JSON.parse(String(event.data));
      if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); }
      if (m.method === "Runtime.exceptionThrown") errors.push(String(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).split("\n")[0]);
    };
    const send = async (method: string, params = {}) => {
      const id = ++seq;
      let timer: ReturnType<typeof setTimeout>;
      const result = await new Promise<any>((res, rej) => {
        timer = setTimeout(() => { waiting.delete(id); rej(new Error(`CDP timeout: ${method}`)); }, 60_000);
        waiting.set(id, res);
        ws!.send(JSON.stringify({ id, method, params }));
      }).finally(() => clearTimeout(timer));
      if (result.error) throw new Error(JSON.stringify(result.error));
      return result.result;
    };
    const evaluate = async (expression: string) => {
      const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
      return r.result.value;
    };
    const rpc = async (method: string, params: Record<string, unknown>) => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rpc`, { method: "POST", headers: { "content-type": "application/json", "x-jav-client": "mcp" }, body: JSON.stringify({ method, params }) });
      const json = await res.json() as { ok: boolean; error?: string; result?: unknown };
      if (!json.ok) throw new Error(`rpc ${method}: ${json.error}`);
      return json.result;
    };
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Performance.enable");
    await send("Page.addScriptToEvaluateOnNewDocument", { source: RECORDER });
    const t0 = performance.now();
    await send("Page.navigate", { url: `http://127.0.0.1:${port}/?view=editor` });
    // El culling actual no monta todos los nodos: la carga exige el lienzo y una fila, no el DOM completo.
    await until(() => evaluate(`!!document.querySelector('[data-jav-world] [data-jav-id]') && !!document.querySelector('[role="treeitem"]')`));
    const loadMs = performance.now() - t0;
    results.push({ ...asResult(`carga hasta ver nodos · ${label}`, [loadMs]) });
    await sleep(1500);
    // Heap vivo: GC forzado antes de leer, si no JSHeapUsedSize incluye basura y el número es ruido.
    const heapMB = async () => (await send("HeapProfiler.collectGarbage"), await send("Performance.getMetrics")).metrics.find((m: { name: string }) => m.name === "JSHeapUsedSize").value / 1024 / 1024;
    const vp = await evaluate(`(() => { const r = document.querySelector('[data-jav-world]').parentElement.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`) as { x: number; y: number };

    /** Graba frames mientras `drive` genera entrada; descarta los 30 primeros (calentamiento). */
    // BENCH_PROFILE_DIR: perfil de CPU de Chrome por escenario (.cpuprofile); úsalo con BENCH_DIST_DIR sin minificar.
    const profileDir = process.env.BENCH_PROFILE_DIR;
    // BENCH_TRACE=1: traza de Chrome por escenario; resume el tiempo del hilo principal por tipo de evento.
    const traced = async (name: string, work: () => Promise<void>) => {
      const events: { name: string; ph: string; dur?: number; tid: number }[] = [];
      const onData = (event: MessageEvent) => {
        const m = JSON.parse(String(event.data));
        if (m.method === "Tracing.dataCollected") events.push(...m.params.value);
      };
      ws!.addEventListener("message", onData);
      await send("Tracing.start", { categories: "devtools.timeline,disabled-by-default-devtools.timeline", transferMode: "ReportEvents" });
      await work();
      const done = new Promise<void>((r) => ws!.addEventListener("message", (e) => JSON.parse(String(e.data)).method === "Tracing.tracingComplete" && r()));
      await send("Tracing.end");
      await done;
      ws!.removeEventListener("message", onData);
      const main = events.find((e) => e.name === "RunTask")?.tid;
      const by = new Map<string, number>();
      for (const e of events) if (e.ph === "X" && e.tid === main && e.dur) by.set(e.name, (by.get(e.name) ?? 0) + e.dur / 1000);
      console.error(`· traza ${name} ${label}:`, [...by].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => `${k} ${Math.round(v)}ms`).join(" · "));
    };
    const profiled = async (name: string, work: () => Promise<void>) => {
      if (process.env.BENCH_TRACE) return traced(name, work);
      if (!profileDir) return work();
      await send("Profiler.enable");
      await send("Profiler.setSamplingInterval", { interval: 200 });
      await send("Profiler.start");
      await work();
      const { profile } = await send("Profiler.stop");
      await mkdir(profileDir, { recursive: true });
      await writeFile(join(resolve(profileDir), `${label}-${name.replace(/[^\w]+/g, "-")}.cpuprofile`), JSON.stringify(profile));
    };
    /** Si el hilo principal no responde, se anota «saturado» y se espera a que vacíe su cola antes de seguir. */
    const drain = async () => {
      for (let i = 0; i < 10; i++) if (await evaluate("1").then(() => true, () => false)) return;
      throw new Error("bench editor: la página no se recuperó tras 10 min");
    };
    // BENCH_SKIP=pan,zoom,…: salta escenarios cuyo nombre empiece así (para medir solo una parte).
    const skip = (process.env.BENCH_SKIP ?? "").split(",").filter(Boolean);
    const scenario = async (name: string, drive: () => Promise<void>) => {
      if (skip.some((k) => name.startsWith(k))) return;
      try {
        await runScenario(name, drive);
      } catch (err) {
        console.error(`· ${name} ${label}: SATURADO (${(err as Error).message})`);
        results.push({ ...asResult(`frame ${name} · ${label} (SATURADO: el hilo principal no respondió en 60 s)`, []) });
        await drain();
        await evaluate(`window.__bench.recording = false`).catch(() => {});
      }
    };
    const runScenario = async (name: string, drive: () => Promise<void>) => {
      try {
        await measureScenario(name, drive);
      } finally {
        flush();
      }
    };
    const measureScenario = async (name: string, drive: () => Promise<void>) => {
      await evaluate(`Object.assign(window.__bench, { frames: [], long: [], msgs: [], recording: true, last: 0 })`);
      await profiled(name, drive);
      const b = await evaluate(`(() => { window.__bench.recording = false; return { frames: window.__bench.frames, long: window.__bench.long, msgs: window.__bench.msgs }; })()`) as { frames: number[]; long: number[]; msgs: [number, number][] };
      const heap = await heapMB();
      results.push({ ...asResult(`frame ${name} · ${label}`, b.frames.slice(30)), longTasks: b.long.length, longTaskMaxMs: Math.round(Math.max(0, ...b.long)), heapMB: Math.round(heap) });
      if (b.msgs.length) {
        results.push(asResult(`mensaje doc (síncrono) ${name} · ${label}`, b.msgs.map((m) => m[0])));
        results.push(asResult(`mensaje doc → pintado ${name} · ${label}`, b.msgs.map((m) => m[1])));
      }
      console.error(`· ${name} ${label}: ${b.frames.length} frames, ${b.long.length} long tasks`);
    };
    const mouse = (type: string, x: number, y: number, extra: Record<string, unknown> = {}) =>
      send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" && !extra.buttons ? "none" : "left", ...extra });
    const waitFrame = () => evaluate(`new Promise(r => requestAnimationFrame(() => r(0)))`);

    // Dos tarjetas visibles y sin nada encima (elementFromPoint dentro de la tarjeta) para arrastrar y clicar.
    const picks = await evaluate(`(() => [...document.querySelectorAll('[data-jav-world] [data-jav-id$="-card"]')].map(e => {
      const r = e.getBoundingClientRect(); const x = r.x + Math.min(10, r.width / 3), y = r.y + Math.min(10, r.height / 3);
      const hit = document.elementFromPoint(x, y); return r.width > 6 && hit && e.contains(hit) ? { x, y } : null; }).filter(Boolean).slice(0, 2))()`) as { x: number; y: number }[];
    const card = picks[0] ?? null;
    const other = picks[1] ?? picks[0];
    if (card) {
      await scenario("arrastrar tarjeta", async () => {
        for (let round = 0; round < Math.ceil(frames / 100); round++) {
          await mouse("mousePressed", card.x, card.y, { buttons: 1, clickCount: 1 });
          for (let i = 1; i <= 100; i++) {
            await mouse("mouseMoved", card.x + (i % 50) * 2, card.y + (i % 50), { buttons: 1 });
            await waitFrame();
          }
          await mouse("mouseReleased", card.x, card.y, { buttons: 0, clickCount: 1 });
          await sleep(30);
        }
      });
      const clicks: number[] = [];
      await evaluate(`window.__bench.recording = true`);
      await profiled("clic", async () => { for (let i = 0; i < Number(process.env.BENCH_CLICKS ?? 1100); i++) {
        const { x, y } = i % 2 ? card : other!;
        const s = performance.now();
        await mouse("mousePressed", x, y, { buttons: 1, clickCount: 1 });
        await mouse("mouseReleased", x, y, { buttons: 0, clickCount: 1 });
        await evaluate(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(0))))`);
        clicks.push(performance.now() - s);
      } });
      await evaluate(`window.__bench.recording = false`);
      results.push(asResult(`clic seleccionar → 2 frames · ${label}`, clicks));
      if (process.env.BENCH_DEBUG) console.error("· capas:", JSON.stringify(await evaluate(`(() => ({ tabbable: document.querySelectorAll('[role="treeitem"][tabindex="0"]').length, selected: [...document.querySelectorAll('[role="treeitem"][aria-selected="true"]')].map(e => e.dataset.layerId) }))()`)));
      if (process.env.BENCH_DEBUG) for (let i = 0; i < clicks.length; i += Math.max(1, Math.floor(clicks.length / 10))) console.error(`· clic #${i}: ${Math.round(clicks[i]!)} ms`);
      flush();
      await mouse("mousePressed", 5, vp.y, { buttons: 1, clickCount: 1 });
      await mouse("mouseReleased", 5, vp.y, { buttons: 0, clickCount: 1 });
    } else console.error("· no se encontró una tarjeta visible para arrastrar");

    await scenario("pan rueda", async () => {
      for (let i = 0; i < frames; i++) {
        await mouse("mouseWheel", vp.x, vp.y, { deltaX: i % 200 < 100 ? 6 : -6, deltaY: 4 * Math.sin(i / 30), button: "none" });
        await waitFrame();
      }
    });
    await scenario("zoom ⌘rueda", async () => {
      for (let i = 0; i < frames; i++) {
        await mouse("mouseWheel", vp.x, vp.y, { deltaX: 0, deltaY: i % 120 < 60 ? -8 : 8, modifiers: 4, button: "none" });
        await waitFrame();
      }
    });
    // Recentrar en el inicio de las tarjetas para arrastrar y clicar sobre algo visible.
    await scenario("reposo + agente editando 30/s", async () => {
      const end = performance.now() + (frames / 60) * 1000;
      let i = 0;
      while (performance.now() < end) {
        await rpc("batch", { agent: "Bench · Diseñador", ops: [{ op: "update", id: `c${(i * 13) % cards}-title`, props: { text: `a${i}` } }] });
        i++;
        await sleep(33);
      }
    });

    const shots: number[] = [];
    let shotFails = 0;
    for (let i = 0; i < 60; i++) {
      const s = performance.now();
      try {
        await rpc("screenshot", { id: `c${i % cards}-card` });
        shots.push(performance.now() - s);
      } catch (err) {
        shotFails++;
        if (shotFails === 1) console.error(`· screenshot falla: ${(err as Error).message} tras ${Math.round(performance.now() - s)} ms`);
        if (shotFails >= 3) break;
      }
    }
    results.push(asResult(`jav_screenshot tarjeta · ${label}${shotFails ? ` (${shotFails} fallos)` : ""}`, shots));
    if (errors.length) {
      console.error("errores de JS:", errors);
      process.exitCode = 1;
    }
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
}

if (!process.env.BENCH_ONLY_10K) await suite("1k", 100);
try {
  await suite("10k", 1000);
} finally {
  flush();
}
printTable(results);
for (const r of results) if (r.longTasks !== undefined) console.log(`${r.name}: long tasks ${r.longTasks} (máx ${r.longTaskMaxMs} ms), heap ${r.heapMB} MB`);
if (out) await writeFile(resolve(out), JSON.stringify({ suite: "editor", env: environment(), results }, null, 2) + "\n");
