/**
 * Arnés de la investigación de rendimiento (docs/perf/ULTRAREVIEW.md). Solo herramientas de desarrollo: no cambia el
 * producto. Mide la app de escritorio EMPAQUETADA (build de producción) con perfil, documentos y servidor aislados.
 *
 *   npm run perf:ultrareview                                   → todo con los valores por defecto
 *   npx tsx scripts/perf/ultrareview.ts [--sizes 100,1000,10000,50000] [--runs 3] [--cold 6]
 *     [--app "/ruta/Jav Design.app/Contents/MacOS/Jav Design"] [--out docs/perf/evidence/<id>]
 *     [--skip-cold] [--no-trace] [--profile 10000,50000] [--heap 10000] [--startup-trace] [--skip escenario,…]
 *     [--text-commits N]
 *
 * Por tamaño y corrida: abrir documento, pan, zoom, seleccionar, shift-seleccionar, recuadro, arrastrar, mover con
 * flechas (+ guardado en disco), deshacer/rehacer, editar texto, paleta ⌘K, lote remoto (agente), capturas, encajar
 * todo + pan/zoom con todo visible; RSS por proceso, heap y contadores DOM. Latencia = `event.timeStamp` → final del
 * primer frame del hilo principal tras el efecto (rAF + MessageChannel): incluye JS, estilo, layout y paint del hilo
 * principal; no incluye ráster/composición en GPU ni el escaneo del panel (suelo físico: vsync).
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, watch, writeFileSync, mkdirSync, statSync } from "node:fs";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { loadavg, tmpdir, cpus, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { ROOT, freePort, sleep, startSession, until, type Page, type Session } from "../benchmark/harness.ts";
import { nativeSmokeArgs } from "../desktop-smoke-args.ts";
import { sizedDoc } from "./fixtures.ts";

// CDP: JSON externo sin tipar.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const argv = process.argv.slice(2);
const arg = (name: string) => { const i = argv.indexOf(`--${name}`); return i < 0 ? undefined : argv[i + 1]; };
const flag = (name: string) => argv.includes(`--${name}`);
const list = (v: string | undefined, d: number[]) => (v ? v.split(",").map(Number).filter((n) => n > 0) : d);
const SIZES = list(arg("sizes"), [100, 1000, 10_000, 50_000]);
const RUNS = Number(arg("runs") ?? 3);
const COLD = flag("skip-cold") ? 0 : Number(arg("cold") ?? 6);
const PROFILE_SIZES = list(arg("profile"), [10_000, 50_000]);
const HEAP_SIZES = list(arg("heap"), []);
const TRACE = !flag("no-trace");
/** Escenarios que no se miden (comparaciones A/B rápidas): `--skip screenshot-page,undo,redo`. */
const SKIP = new Set((arg("skip") ?? "").split(",").filter(Boolean));
const WORK_ZOOM = Number(arg("zoom") ?? 0.6);
/** Muestras extra de «confirmar texto» por corrida (`text-commit-repeat`, docs/perf/HISTORY.md); 0 = no se mide. */
const TEXT_COMMITS = Number(arg("text-commits") ?? 0);
/** Hoja CSS de prueba inyectada tras abrir (spikes de pintado: mide el techo de una regla sin tocar el editor). */
const INJECT_CSS = arg("inject-css") ? readFileSync(resolve(arg("inject-css")!), "utf8") : undefined;
const APP = resolve(arg("app") ?? join(ROOT, "release/mac-arm64/Jav Design.app/Contents/MacOS/Jav Design"));
const STAMP = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const OUT = resolve(arg("out") ?? join(ROOT, "docs/perf/evidence", STAMP));
/** Trazas, perfiles y heap snapshots (cientos de MB): fuera de git, en `.factory/` (ignorado). */
const RAW = resolve(arg("raw") ?? join(ROOT, ".factory/perf/ultrareview", STAMP));
mkdirSync(OUT, { recursive: true });
mkdirSync(RAW, { recursive: true });
process.env.JAV_BENCH_DESKTOP = APP;

const log = (s: string) => process.stderr.write(`[ultrareview ${new Date().toISOString().slice(11, 19)}] ${s}\n`);
const r1 = (v: number) => Math.round(v * 10) / 10;
function pct(values: number[], q: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return r1(s[lo]! + (s[hi]! - s[lo]!) * (pos - lo));
}
const stats = (v: number[]) => ({ n: v.length, p50: pct(v, 0.5), p95: pct(v, 0.95), max: v.length ? r1(Math.max(...v)) : null });

// ── Entorno ─────────────────────────────────────────────────────────

function environment() {
  const sh = (cmd: string, args: string[]) => { try { return execFileSync(cmd, args, { encoding: "utf8" }).trim(); } catch { return "?"; } };
  const receiptPath = join(ROOT, "release/mac-arm64-receipt.json");
  const receipt = existsSync(receiptPath) ? JSON.parse(readFileSync(receiptPath, "utf8")) : null;
  return {
    cpu: sh("sysctl", ["-n", "machdep.cpu.brand_string"]), cores: cpus().length, memGB: Math.round(totalmem() / 1024 ** 3),
    os: `${sh("sw_vers", ["-productName"])} ${sh("sw_vers", ["-productVersion"])} (${sh("sw_vers", ["-buildVersion"])})`,
    displays: sh("system_profiler", ["SPDisplaysDataType", "-detailLevel", "mini"]).split("\n").filter((l) => /Resolution|Refresh|Display Type|Chipset/.test(l)).map((l) => l.trim()),
    node: process.version, commit: sh("git", ["rev-parse", "HEAD"]), branch: sh("git", ["rev-parse", "--abbrev-ref", "HEAD"]),
    dirty: sh("git", ["status", "--porcelain"]).length > 0, app: APP,
    receipt: receipt && { commit: receipt.commit, dirty: receipt.dirty, builtAt: receipt.builtAt, electron: receipt.electron, buildId: receipt.buildId },
    loadAvgStart: loadavg().map(r1), date: new Date().toISOString(),
  };
}

// ── Procesos y memoria ──────────────────────────────────────────────

interface Proc { pid: number; ppid: number; pgid: number; rssKB: number; comm: string }
function procs(): Proc[] {
  // `command` (no `comm`): el proceso GPU de macOS es «… Helper --type=gpu-process», sin sufijo en el nombre.
  return execFileSync("ps", ["-axo", "pid=,ppid=,pgid=,rss=,command="], { encoding: "utf8" }).split("\n").flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    return m ? [{ pid: +m[1]!, ppid: +m[2]!, pgid: +m[3]!, rssKB: +m[4]!, comm: m[5]! }] : [];
  });
}
/** Mata la app lanzada con `--remote-debugging-port=<port>` y todos sus descendientes, y espera a que salgan. */
async function killByDebugPort(port: number) {
  const list = () => execFileSync("ps", ["-axo", "pid=,ppid=,command="], { encoding: "utf8" }).split("\n").flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    return m ? [{ pid: +m[1]!, ppid: +m[2]!, cmd: m[3]! }] : [];
  });
  const owned = () => {
    const all = list();
    const ids = new Set(all.filter((p) => p.cmd.includes(`--remote-debugging-port=${port}`)).map((p) => p.pid));
    for (let grew = true; grew;) { grew = false; for (const p of all) if (ids.has(p.ppid) && !ids.has(p.pid)) { ids.add(p.pid); grew = true; } }
    return [...ids];
  };
  for (const sig of ["SIGTERM", "SIGKILL"] as const) {
    for (const pid of owned()) { try { process.kill(pid, sig); } catch { /* ya salió */ } }
    for (let i = 0; i < 50 && owned().length; i++) await sleep(100);
    if (!owned().length) return;
  }
  throw new Error(`no se pudo cerrar la app del puerto ${port}: ${owned().join(", ")}`);
}

/** RSS por rol (MB) de la app (grupo de la app y el del servidor hijo). `ps rss` incluye memoria compartida. */
function rssByRole(appPid: number, serverPid: number): Record<string, number> {
  const all = procs();
  const mine = all.filter((p) => p.pgid === appPid || p.pgid === serverPid || p.ppid === appPid || p.pid === appPid);
  const out: Record<string, number> = {};
  for (const p of mine) {
    const role = p.pid === appPid ? "main" : p.pid === serverPid ? "server" : /--type=renderer/.test(p.comm) ? "renderer"
      : /--type=gpu-process/.test(p.comm) ? "gpu" : /Helper/.test(p.comm) ? "utility" : /chrome|Chrom/i.test(p.comm) ? "chrome" : "other";
    out[role] = r1((out[role] ?? 0) + p.rssKB / 1024);
  }
  out.total = r1(Object.values(out).reduce((a, b) => a + b, 0));
  return out;
}

// ── Segunda conexión CDP (eventos: Tracing, HeapProfiler) ──────────

async function sideChannel(debugPort: number) {
  const targets = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  const target = targets.find((t) => t.type === "page" && t.url.includes("view=editor")) ?? targets.find((t) => t.type === "page");
  assert.ok(target, "sin target CDP");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
  let seq = 0;
  const waiting = new Map<number, (m: Json) => void>();
  const listeners = new Map<string, (p: Json) => void>();
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); }
    else listeners.get(m.method)?.(m.params);
  };
  const send = (method: string, params: Record<string, unknown> = {}) => new Promise<Json>((ok, fail) => {
    const id = ++seq;
    waiting.set(id, (m) => (m.error ? fail(new Error(JSON.stringify(m.error))) : ok(m.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
  const CATS = ["devtools.timeline", "disabled-by-default-devtools.timeline", "toplevel", "blink", "cc", "gpu", "viz", "v8.execute", "blink.user_timing"];
  let events: Json[] = [];
  return {
    send,
    on: (method: string, fn: (p: Json) => void) => listeners.set(method, fn),
    traceStart: async () => {
      events = [];
      listeners.set("Tracing.dataCollected", (p) => events.push(...p.value));
      await send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: CATS, excludedCategories: ["*"] } });
    },
    /** ms por fase en el hilo principal del renderer y ms totales por hilo (compositor, ráster, GPU, viz). */
    traceStop: async (file?: string) => {
      const done = new Promise<void>((r) => listeners.set("Tracing.tracingComplete", () => r()));
      await send("Tracing.end");
      await done;
      if (file) writeFileSync(file, JSON.stringify({ traceEvents: events }));
      const names = new Map<string, string>();
      for (const e of events) if (e.ph === "M" && e.name === "thread_name") names.set(`${e.pid}:${e.tid}`, e.args.name);
      const PHASES: Record<string, string> = {
        FunctionCall: "script", EventDispatch: "script", FireAnimationFrame: "script", TimerFire: "script", RunMicrotasks: "script", "v8.callFunction": "script",
        UpdateLayoutTree: "style", Layout: "layout", PrePaint: "prePaint", Paint: "paint", Layerize: "layerize",
        "PaintArtifactCompositor::Update": "layerize", HitTest: "hitTest", Commit: "commit", MinorGC: "gc", MajorGC: "gc", ParseHTML: "parse",
      };
      const phases: Record<string, number> = {};
      const threads: Record<string, number> = {};
      for (const e of events) {
        if (e.ph !== "X" || typeof e.dur !== "number") continue;
        const thread = names.get(`${e.pid}:${e.tid}`) ?? "?";
        if (thread.startsWith("CrRendererMain")) {
          const phase = PHASES[e.name as string];
          if (phase) phases[phase] = (phases[phase] ?? 0) + e.dur / 1000;
        }
        // Solo tareas de nivel superior por hilo (evita contar anidados dos veces).
        if (e.name === "ThreadControllerImpl::RunTask" || e.name === "RunTask") {
          const key = thread.replace(/\d+$/, "");
          threads[key] = (threads[key] ?? 0) + e.dur / 1000;
        }
      }
      const round = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, r1(v)]).sort((a, b) => (b[1] as number) - (a[1] as number)));
      return { rendererMainPhasesMs: round(phases), threadTaskMs: round(threads) };
    },
    heapSnapshot: async (file: string) => {
      const chunks: string[] = [];
      listeners.set("HeapProfiler.addHeapSnapshotChunk", (p) => chunks.push(p.chunk));
      await send("HeapProfiler.enable");
      await send("HeapProfiler.collectGarbage");
      await send("HeapProfiler.takeHeapSnapshot", { reportProgress: false, captureNumericValue: false });
      const text = chunks.join("");
      writeFileSync(file, text);
      return analyzeHeap(text);
    },
    close: () => ws.close(),
  };
}

/** Recuento de nodos «Detached …» y los constructores con más tamaño propio. */
function analyzeHeap(text: string) {
  const snap = JSON.parse(text) as { snapshot: { meta: { node_fields: string[]; node_types: (string[] | string)[] } }; nodes: number[]; strings: string[] };
  const f = snap.snapshot.meta.node_fields, width = f.length, nameAt = f.indexOf("name"), sizeAt = f.indexOf("self_size"), typeAt = f.indexOf("type");
  const types = snap.snapshot.meta.node_types[typeAt] as string[];
  let detached = 0, detachedBytes = 0, total = 0;
  const byName = new Map<string, number>();
  for (let i = 0; i < snap.nodes.length; i += width) {
    const name = snap.strings[snap.nodes[i + nameAt]!]!, size = snap.nodes[i + sizeAt]!, type = types[snap.nodes[i + typeAt]!];
    total += size;
    if (name.startsWith("Detached ")) { detached++; detachedBytes += size; }
    if (type === "object" || type === "native") byName.set(name, (byName.get(name) ?? 0) + size);
  }
  return {
    totalMB: r1(total / 1048576), detachedNodes: detached, detachedMB: r1(detachedBytes / 1048576),
    topSelfSizeMB: [...byName].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, v]) => `${k.slice(0, 60)}: ${r1(v / 1048576)}`),
  };
}

// ── Script de medida inyectado antes de cargar el editor ───────────

const INIT = String.raw`(() => {
  const P = window.__perf = { on: false, ev: [], frames: [], long: [], loaf: [], muts: [], firstTs: null, msgs: [], open: null };
  const post = (fn) => { const c = new MessageChannel(); c.port1.onmessage = () => fn(performance.now()); c.port2.postMessage(0); };
  // Final del frame que sigue: rAF y luego una tarea (después de estilo/layout/paint del hilo principal).
  const afterFrame = (fn) => requestAnimationFrame(() => post(fn));
  let queue = [], armed = false;
  // Por evento: cola (timeStamp → captura en window), despacho síncrono (captura → burbuja en window, incluye los
  // manejadores de la app y las microtareas de React entre medias) y frame (timeStamp → final del frame siguiente).
  const recs = new WeakMap();
  for (const type of ["pointerdown", "pointerup", "pointermove", "wheel", "keydown", "dblclick", "beforeinput"]) {
    window.addEventListener(type, (e) => {
      if (!P.on || !e.isTrusted) return;
      const cap = performance.now();
      const rec = { type, ts: e.timeStamp, queue: cap - e.timeStamp, cap, sync: null, frame: null, trigger: false };
      recs.set(e, rec);
      // El disparador es el primer evento discreto (no los movimientos previos del puntero).
      if (P.firstTs === null && type !== "pointermove" && type !== "pointerup") { P.firstTs = e.timeStamp; rec.trigger = true; }
      queue.push(rec);
      if (!armed) { armed = true; afterFrame((t) => { for (const r of queue) { r.frame = t - r.ts; P.ev.push(r); } queue = []; armed = false; }); }
    }, { capture: true, passive: true });
    window.addEventListener(type, (e) => { const rec = recs.get(e); if (rec) rec.sync = performance.now() - rec.cap; }, { passive: true });
  }
  new MutationObserver(() => {
    if (!P.on) return;
    const m = { at: performance.now(), frame: null };
    P.muts.push(m);
    afterFrame((t) => { m.frame = t; });
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  new PerformanceObserver((l) => { if (P.on) for (const e of l.getEntries()) P.long.push(e.duration); }).observe({ type: "longtask" });
  try {
    new PerformanceObserver((l) => { if (!P.on) return; for (const e of l.getEntries()) P.loaf.push({ d: e.duration, blocking: e.blockingDuration,
      render: e.renderStart ? e.startTime + e.duration - e.renderStart : 0, style: e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0,
      scripts: (e.scripts || []).slice(0, 4).map((s) => ({ src: String(s.sourceURL).replace(/^.*\//, ""), fn: s.sourceFunctionName, inv: s.invoker, d: s.duration, pos: s.sourceCharPosition, forced: s.forcedStyleAndLayoutDuration })) }); })
      .observe({ type: "long-animation-frame" });
  } catch {}
  let last = 0;
  const loop = (t) => { if (P.on && last) P.frames.push(t - last); last = t; requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  // Mensajes del documento por WebSocket: tamaño, coste síncrono del manejador y hasta el final del frame.
  const Native = window.WebSocket;
  window.WebSocket = class extends Native {
    constructor(...a) {
      super(...a);
      const add = this.addEventListener.bind(this);
      const wrap = (fn) => (ev) => {
        const s = typeof ev.data === "string" ? ev.data : "";
        const isDoc = s.startsWith('{"type":"doc');
        const t0 = performance.now(); fn.call(this, ev); const t1 = performance.now();
        if (isDoc) { const rec = { kind: s.slice(9, 30).split('"')[0], bytes: s.length, at: t0, sync: t1 - t0, frame: null }; P.msgs.push(rec); afterFrame((t) => { rec.frame = t - t0; }); }
      };
      this.addEventListener = (type, fn, opts) => add(type, type === "message" ? wrap(fn) : fn, opts);
      let handler = null;
      Object.defineProperty(this, "onmessage", { get: () => handler, set: (fn) => { handler = fn; } });
      add("message", wrap((ev) => handler?.call(this, ev)));
    }
  };
  // Documento listo: mundo con hijos y árbol de capas. Marca el final del frame en que aparece.
  const ready = () => { const w = document.querySelector("[data-jav-world]"); return w && w.children.length > 0 && document.querySelector('[role="treeitem"]'); };
  const watchOpen = () => requestAnimationFrame(() => { if (ready()) post((t) => { P.open = t; }); else watchOpen(); });
  if (location.search.includes("view=editor")) watchOpen();
  P.begin = () => { P.ev = []; P.frames = []; P.long = []; P.loaf = []; P.muts = []; P.msgs = []; P.firstTs = null; P.on = true; };
  P.end = () => { P.on = false; return { ev: P.ev, frames: P.frames, long: P.long, loaf: P.loaf, msgs: P.msgs }; };
  /** Espera a que no haya mutaciones durante quietMs; latencias desde el primer evento de entrada. */
  P.settle = (quietMs, maxMs) => new Promise((done) => {
    const start = performance.now();
    const tick = () => {
      const now = performance.now(), lastMut = P.muts.length ? P.muts[P.muts.length - 1] : null;
      const quiet = lastMut ? now - lastMut.at >= quietMs && lastMut.frame !== null : now - start >= maxMs;
      if (quiet || now - start >= maxMs) {
        const ts = P.firstTs;
        const firstMut = P.muts.find((m) => ts === null || m.at >= ts);
        done({ ts, firstFrame: firstMut && firstMut.frame !== null && ts !== null ? firstMut.frame - ts : null,
          settled: lastMut && lastMut.frame !== null && ts !== null ? lastMut.frame - ts : null, mutations: P.muts.length,
          sync: (P.ev.find((e) => e.trigger) || {}).sync ?? null, queue: (P.ev.find((e) => e.trigger) || {}).queue ?? null, long: P.long.slice(), loaf: P.loaf.slice() });
        P.on = false;
      } else setTimeout(tick, 4);
    };
    setTimeout(tick, 4);
  });
})();`;

// ── Entrada ─────────────────────────────────────────────────────────

const MOD = { alt: 1, ctrl: 2, meta: 4, shift: 8 } as const;
function input(page: Page) {
  const mouse = (type: string, x: number, y: number, extra: Record<string, unknown> = {}) => page.send("Input.dispatchMouseEvent", { type, x, y, button: "none", ...extra });
  const click = async (x: number, y: number, modifiers = 0, clickCount = 1) => {
    await mouse("mouseMoved", x, y, { modifiers });
    await mouse("mousePressed", x, y, { button: "left", buttons: 1, clickCount, modifiers });
    await mouse("mouseReleased", x, y, { button: "left", clickCount, modifiers });
  };
  const key = async (key: string, code: string, vk: number, modifiers = 0, text?: string) => {
    await page.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key, code, windowsVirtualKeyCode: vk, modifiers, ...(text ? { text, unmodifiedText: text } : {}) });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk, modifiers });
  };
  const char = (c: string) => key(c, c === " " ? "Space" : `Key${c.toUpperCase()}`, c.toUpperCase().charCodeAt(0), 0, c);
  return { mouse, click, key, char };
}

// ── Medidas por escenario ───────────────────────────────────────────

interface Continuous { kind: "continuous"; events: number; frameLatency: ReturnType<typeof stats>; handler: ReturnType<typeof stats>; queue: ReturnType<typeof stats>; frames: ReturnType<typeof stats> & { over8_3: number; over16_7: number; over33: number }; longTasks: number; longTaskMax: number | null; loafTop: Json[]; trace?: Json }
interface Discrete { kind: "discrete"; reps: number; firstFrame: ReturnType<typeof stats>; settled: ReturnType<typeof stats>; handler: ReturnType<typeof stats>; queue: ReturnType<typeof stats>; missing: number; longTasks: number; longTaskMax: number | null; loafTop: Json[]; extra?: Json }
interface Wall { kind: "wall"; reps: number; wall: ReturnType<typeof stats>; extra?: Json }
type Result = Continuous | Discrete | Wall;

const loafTop = (loaf: Json[]) => [...loaf].sort((a, b) => b.d - a.d).slice(0, 3).map((l) => ({ d: r1(l.d), blocking: r1(l.blocking), render: r1(l.render), style: r1(l.style), scripts: l.scripts.map((s: Json) => ({ ...s, d: r1(s.d), forced: r1(s.forced ?? 0) })) }));

async function continuous(page: Page, run: () => Promise<void>, types: string[]): Promise<Continuous> {
  await page.evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
  await page.evaluate("__perf.begin()");
  await run();
  await sleep(120);
  const d = await page.evaluate<Json>("__perf.end()");
  const ev = (d.ev as Json[]).filter((e) => types.includes(e.type));
  const frames = (d.frames as number[]).slice(1);
  return {
    kind: "continuous", events: ev.length,
    frameLatency: stats(ev.map((e) => e.frame).filter((v: number | null) => v !== null)),
    handler: stats(ev.map((e) => e.sync).filter((v: number | null) => v !== null)),
    queue: stats(ev.map((e) => e.queue).filter((v: number | null) => v !== null)),
    frames: { ...stats(frames), over8_3: frames.filter((f) => f > 8.6).length, over16_7: frames.filter((f) => f > 17.2).length, over33: frames.filter((f) => f > 33.8).length },
    longTasks: d.long.length, longTaskMax: d.long.length ? r1(Math.max(...d.long)) : null, loafTop: loafTop(d.loaf),
  };
}

async function discrete(page: Page, reps: number, action: (i: number) => Promise<void>, opts: { quietMs?: number; maxMs?: number; between?: (i: number) => Promise<void> } = {}): Promise<Discrete> {
  const first: number[] = [], settled: number[] = [], handler: number[] = [], queue: number[] = [], long: number[] = [], loaf: Json[] = [];
  let missing = 0;
  for (let i = 0; i < reps; i++) {
    await page.evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
    await page.evaluate("__perf.begin()");
    await action(i);
    const r = await page.evaluate<Json>(`__perf.settle(${opts.quietMs ?? 120}, ${opts.maxMs ?? 4000})`, 60_000);
    if (r.firstFrame === null) missing++;
    else { first.push(r.firstFrame); settled.push(r.settled); }
    if (r.sync !== null) handler.push(r.sync);
    if (r.queue !== null) queue.push(r.queue);
    long.push(...r.long); loaf.push(...r.loaf);
    await opts.between?.(i);
  }
  return { kind: "discrete", reps, firstFrame: stats(first), settled: stats(settled), handler: stats(handler), queue: stats(queue), missing, longTasks: long.length, longTaskMax: long.length ? r1(Math.max(...long)) : null, loafTop: loafTop(loaf) };
}

async function wall(reps: number, fn: (i: number) => Promise<Json | void>): Promise<Wall> {
  const t: number[] = [];
  let extra: Json;
  for (let i = 0; i < reps; i++) { const t0 = performance.now(); extra = await fn(i) ?? extra; t.push(performance.now() - t0); }
  return { kind: "wall", reps, wall: stats(t), extra };
}

// ── Arranque en frío ────────────────────────────────────────────────

async function coldStart(index: number, startupTrace: boolean) {
  const tmp = await mkdtemp(join(tmpdir(), "jav-ultra-cold-"));
  const dirs = Object.fromEntries(["documents", "userData", "private", "fonts", "skills", "models", "downloads"].map((n) => [n, join(tmp, n)]));
  for (const d of Object.values(dirs)) await mkdir(d, { recursive: true });
  await writeFile(join(dirs.documents!, "benchmark.jav"), JSON.stringify(sizedDoc(1000).doc));
  await writeFile(join(dirs.userData!, "window.json"), JSON.stringify({ x: 80, y: 80, width: 1440, height: 900 }));
  const port = await freePort();
  let debugPort = await freePort();
  while (debugPort === port) debugPort = await freePort();
  const report = join(tmp, "startup.json");
  const env: NodeJS.ProcessEnv = { ...process.env, JAV_PORT: String(port), JAV_DOCS_DIR: dirs.documents, JAV_USER_DATA_DIR: dirs.userData, JAV_PRIVATE_DIR: dirs.private,
    JAV_FONTS_CACHE_DIR: dirs.fonts, JAV_FONTS_OFFLINE: "1", JAV_SKILLS_DIR: dirs.skills, JAV_MODELS_DIR: dirs.models, JAV_SMOKE_DOWNLOAD_DIR: dirs.downloads,
    JAV_ALLOW_DEBUG: "1", JAV_REUSE: "0", JAV_SPAWN: "0", JAV_WEB_IMPORT: "0", JAV_STARTUP_REPORT: report };
  for (const k of ["ELECTRON_RUN_AS_NODE", "JAV_DIST_DIR", "JAV_MCP_BUNDLE", "NODE_OPTIONS", "JAV_DEV", "JAV_BENCH_DESKTOP"]) delete env[k];
  const traceFile = join(RAW, "startup-trace.json");
  const extra = startupTrace ? [`--trace-startup=devtools.timeline,toplevel,v8,blink,loading,navigation,startup,browser,ipc,electron`, `--trace-startup-file=${traceFile}`, "--trace-startup-duration=6"] : [];
  const t0 = performance.timeOrigin + performance.now();
  // La app se cierra siempre (también si una medida falla), y se espera a que salga antes de la siguiente.
  try {
    const app = spawn(APP, nativeSmokeArgs("mac", debugPort, extra), { env, detached: true, stdio: "ignore" });
    const marks: Record<string, number> = {};
    const since = () => r1(performance.timeOrigin + performance.now() - t0);
    let serverPid = 0;
    const poll = (async () => {
      let lastPhase = "";
      while (!marks.homeReady || !marks.health) {
        if (!marks.health) {
          const h = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(300) }).then((r) => r.json()).catch(() => null) as Json;
          if (h?.app === "Jav Design") { marks.health = since(); serverPid = h.pid; }
        }
        try {
          const phase = JSON.parse(readFileSync(report, "utf8")).phase as string;
          if (phase !== lastPhase) { marks[`report:${phase}`] = since(); lastPhase = phase; }
        } catch { /* aún no existe */ }
        if (!marks.cdpTarget) {
          const t = await fetch(`http://127.0.0.1:${debugPort}/json/list`, { signal: AbortSignal.timeout(300) }).then((r) => r.json()).catch(() => null) as Json[] | null;
          if (t?.some((x) => x.type === "page" && String(x.url).startsWith(`http://127.0.0.1:${port}/`))) marks.cdpTarget = since();
        }
        if (marks.cdpTarget && !marks.homeReady) marks.homeReady = -1; // se fija abajo con la página
        await sleep(5);
        if (since() > 60_000) throw new Error("arranque: más de 60 s");
      }
    })();
    // Renderer: tiempos propios (timeOrigin absoluto) leídos al conectar.
    await until(async () => marks.cdpTarget, 60_000, 10);
    const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json() as Json[];
    const target = targets.find((x) => x.type === "page" && String(x.url).startsWith(`http://127.0.0.1:${port}/`));
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
    let id = 0;
    const pending = new Map<number, (v: Json) => void>();
    ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); pending.get(m.id)?.(m); pending.delete(m.id); };
    const evaluate = (expression: string) => new Promise<Json>((ok) => { const i = ++id; pending.set(i, (m) => ok(m.result?.result?.value)); ws.send(JSON.stringify({ id: i, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } })); });
    const renderer = await until(() => evaluate(`new Promise(r=>{const home=()=>document.querySelector('[data-jav-home]');const go=()=>{if(document.readyState==='complete'&&home()){
        const nav=performance.getEntriesByType('navigation')[0]||{};const fcp=performance.getEntriesByName('first-contentful-paint')[0];
        let lcp=0;try{new PerformanceObserver(l=>{for(const e of l.getEntries())lcp=e.startTime}).observe({type:'largest-contentful-paint',buffered:true})}catch{}
        setTimeout(()=>r({timeOrigin:performance.timeOrigin,responseEnd:nav.responseEnd,dcl:nav.domContentLoadedEventEnd,load:nav.loadEventEnd,fcp:fcp?fcp.startTime:null,lcp,resources:performance.getEntriesByType('resource').length}),50)}else setTimeout(go,10)};go()})`), 60_000, 20) as Json;
    marks.homeReady = 1;
    await poll;
    ws.close();
    const rel = (v: number | null) => (v === null || v === undefined ? null : r1(renderer.timeOrigin + v - t0));
    const result = {
      index, ...marks, homeReady: undefined,
      rendererNavStart: r1(renderer.timeOrigin - t0), rendererResponseEnd: rel(renderer.responseEnd), rendererDCL: rel(renderer.dcl),
      rendererLoad: rel(renderer.load), fcp: rel(renderer.fcp), lcp: rel(renderer.lcp || null), resources: renderer.resources,
      rss: rssByRole(app.pid!, serverPid),
    };
    return result;
  } finally {
    await killByDebugPort(debugPort);
    await rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

// ── Suite por tamaño ────────────────────────────────────────────────

async function suite(nodes: number, run: number) {
  const { doc, bytes } = sizedDoc(nodes);
  const results: Record<string, Result> = {};
  const memory: Record<string, Json> = {};
  const traces: Record<string, Json> = {};
  const profiles: string[] = [];
  const meta: Record<string, Json> = { nodes, run, docBytes: bytes };
  const t0 = performance.now();
  const session: Session = await startSession({ docs: { benchmark: doc } });
  meta.sessionStartMs = r1(performance.now() - t0);
  const { page } = session;
  const pids = session.runtime.processIds!;
  const io = input(page);
  let side: Awaited<ReturnType<typeof sideChannel>> | undefined;
  try {
    memory.home = rssByRole(pids.app, pids.server);
    // Abrir documento: navegación al editor con el script de medida (página nueva, caché de código V8 caliente).
    const tNav = performance.now();
    await session.open(INIT);
    await until(() => page.evaluate<boolean>("__perf.open !== null"), 300_000, 20);
    const openInfo = await page.evaluate<Json>(`(()=>{const nav=performance.getEntriesByType('navigation')[0];const m=__perf.msgs;const doc=m.find(x=>x.kind==='doc'||x.kind==='doc:snapshot')||m[0];
      return {open:__perf.open,dcl:nav.domContentLoadedEventEnd,responseEnd:nav.responseEnd,docMsg:doc?{at:doc.at,bytes:doc.bytes,sync:doc.sync,frame:doc.frame,kind:doc.kind}:null,msgKinds:m.map(x=>x.kind+':'+x.bytes).slice(0,6)}})()`);
    meta.open = { harnessWallMs: r1(performance.now() - tNav), ...Object.fromEntries(Object.entries(openInfo).map(([k, v]) => [k, typeof v === "number" ? r1(v) : v])) };
    await until(() => page.evaluate(`!document.querySelector('[data-jav-icon-pending]') && document.fonts.status === 'loaded'`), 120_000);
    if (INJECT_CSS !== undefined) {
      await page.evaluate(`(()=>{const s=document.createElement('style');s.dataset.perfInject='';s.textContent=${JSON.stringify(INJECT_CSS)};document.head.append(s)})()`);
      meta.injectCss = INJECT_CSS;
    }
    await sleep(1200);
    meta.mountedAfterOpen = await page.evaluate(`(()=>{const w=document.querySelector('[data-jav-world]');return {roots:w.children.length,nodes:w.querySelectorAll('[data-jav-id]').length,allElements:document.getElementsByTagName('*').length,zoom:new DOMMatrix(w.style.transform).a}})()`);
    memory.afterOpen = { rss: rssByRole(pids.app, pids.server), heap: await page.send("Runtime.getHeapUsage"), dom: await page.send("Memory.getDOMCounters") };
    if (session.debugPort) side = await sideChannel(session.debugPort);

    const vp = await page.evaluate<{ x: number; y: number; w: number; h: number }>(`(()=>{const r=document.querySelector('[data-jav-world]').parentElement.getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height}})()`);
    const cx = vp.x + vp.w / 2, cy = vp.y + vp.h / 2;
    const focusCanvas = () => page.evaluate(`document.querySelector('[aria-label="Canvas de diseño"]')?.focus()`);
    const zoomNow = () => page.evaluate<number>(`new DOMMatrix(document.querySelector('[data-jav-world]').style.transform).a`);
    const mounted = () => page.evaluate(`(()=>{const w=document.querySelector('[data-jav-world]');return {roots:w.children.length,nodes:w.querySelectorAll('[data-jav-id]').length,allElements:document.getElementsByTagName('*').length,zoom:new DOMMatrix(w.style.transform).a}})()`);
    /** Punto visible y clicable de una capa (no tapado por overlays). `label` = etiqueta de la raíz (selecciona la raíz). */
    const pointOf = (id: string, label = false) => page.evaluate<{ x: number; y: number } | null>(`(()=>{const id=${JSON.stringify(id)};
      const el=${label ? `[...document.querySelectorAll('[data-jav-label]')].find(e=>e.getAttribute('data-jav-label')===id)` : `document.querySelector('[data-jav-world] [data-jav-id="'+id+'"]')`};if(!el)return null;
      const vp=document.querySelector('[data-jav-world]').parentElement.getBoundingClientRect();const r=el.getBoundingClientRect();
      for(const dy of [0.5,0.3,0.7,0.15])for(const dx of [0.3,0.5,0.15,0.7]){const x=r.x+r.width*dx,y=r.y+r.height*dy;if(x<vp.left+40||x>vp.right-40||y<vp.top+40||y>vp.bottom-40)continue;const hit=document.elementFromPoint(x,y);
        if(hit&&(${label ? `hit.closest('[data-jav-label]')?.getAttribute('data-jav-label')===id` : `hit.closest('[data-jav-id]')?.getAttribute('data-jav-id')===id`}))return{x,y}}return null})()`);
    const escape = () => io.key("Escape", "Escape", 27);
    await focusCanvas();

    const scenario = async (name: string, fn: () => Promise<Result | null>) => {
      if (SKIP.has(name)) return log(`  ${nodes}#${run} ${name}: saltado (--skip)`);
      try {
        const r = await fn();
        if (r) results[name] = r;
        const brief = r?.kind === "continuous" ? `frameLat p50 ${r.frameLatency.p50} p95 ${r.frameLatency.p95} · frames p95 ${r.frames.p95}`
          : r?.kind === "discrete" ? `settled p50 ${r.settled.p50} p95 ${r.settled.p95} · first p50 ${r.firstFrame.p50} (miss ${r.missing})`
          : r?.kind === "wall" ? `wall p50 ${r.wall.p50} p95 ${r.wall.p95}` : "omitido";
        log(`  ${nodes}#${run} ${name}: ${brief}`);
        // RSS del renderer tras cada escenario: localiza qué gesto hace crecer la memoria nativa.
        (memory.rendererByScenario ??= {})[name] = rssByRole(pids.app, pids.server).renderer;
      } catch (error) {
        results[name] = { kind: "wall", reps: 0, wall: stats([]), extra: { error: String(error instanceof Error ? error.message : error).slice(0, 400) } };
        log(`  ${nodes}#${run} ${name}: ERROR ${String(error).slice(0, 200)}`);
        await escape().catch(() => {});
      }
      await sleep(300);
    };
    const pan = () => continuous(page, async () => {
      for (let i = 0; i < 120; i++) { await io.mouse("mouseWheel", cx, cy, { deltaX: i < 60 ? 14 : -14, deltaY: i < 60 ? 9 : -9 }); await sleep(8); }
    }, ["wheel"]);
    const zoom = () => continuous(page, async () => {
      for (let i = 0; i < 60; i++) { await io.mouse("mouseWheel", cx, cy, { deltaX: 0, deltaY: i < 30 ? -6 : 6, modifiers: MOD.ctrl }); await sleep(8); }
    }, ["wheel"]);

    // 1) Estado al abrir: el editor encaja todo el documento (todo montado y visible). Peor caso de un lienzo DOM.
    await scenario("fit-pan", pan);
    await scenario("fit-zoom", zoom);

    // 2) Zoom de trabajo (0,6: con los paneles abiertos el lienzo libre mide ≈ 840 px y caben ≥ 4 tarjetas) sobre la
    //    primera tarjeta, con ctrl+rueda como una persona.
    const anchor = await page.evaluate<{ x: number; y: number }>(`(()=>{const w=document.querySelector('[data-jav-world]');const e=w.querySelector('[data-jav-id="c0-card"]');const r=(e||w).getBoundingClientRect();return {x:r.x,y:r.y}})()`);
    const zoomStart = performance.now();
    for (let i = 0; i < 300 && (await zoomNow()) < WORK_ZOOM && performance.now() - zoomStart < 15_000; i++) { await io.mouse("mouseWheel", anchor.x, anchor.y, { deltaX: 0, deltaY: -40, modifiers: MOD.ctrl }); await sleep(16); }
    // Con documentos enormes cada paso de rueda tarda cientos de ms: se completa con ⌘= (escalones del editor).
    meta.zoomFallbackSteps = 0;
    for (let i = 0; i < 30 && (await zoomNow()) < WORK_ZOOM; i++) { await io.key("=", "Equal", 187, MOD.meta); meta.zoomFallbackSteps++; await sleep(400); }
    // El ancla queda arriba a la izquierda del viewport: pan para dejar tarjetas a la vista.
    // Zona libre del lienzo: los paneles laterales flotan encima del viewport del mundo.
    const free = await page.evaluate<{ left: number; right: number }>(`(()=>{const vp=document.querySelector('[data-jav-world]').parentElement.getBoundingClientRect();const y=vp.top+vp.height/2;
      const onCanvas=(x)=>{const el=document.elementFromPoint(x,y);return !!el&&!!el.closest('[aria-label="Canvas de diseño"]')};
      let left=vp.left;while(left<vp.right&&!onCanvas(left))left+=8;let right=vp.right-1;while(right>left&&!onCanvas(right))right-=8;return {left,right}})()`);
    meta.freeCanvas = free;
    for (let i = 0; i < 40; i++) {
      const r = await page.evaluate<{ x: number; y: number }>(`(()=>{const w=document.querySelector('[data-jav-world]');const e=w.querySelector('[data-jav-id="c0-card"]');const r=(e||w).getBoundingClientRect();return {x:r.x,y:r.y}})()`);
      const dx = r.x - (free.left + 60), dy = r.y - (vp.y + 80);
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) break;
      await io.mouse("mouseWheel", cx, cy, { deltaX: Math.max(-3000, Math.min(3000, dx)), deltaY: Math.max(-3000, Math.min(3000, dy)) });
      await sleep(60);
      // Con documentos grandes el frame tarda: medir después de que se pinte el paso.
      await page.evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
    }
    await sleep(1500);
    meta.workingView = await mounted();
    const cards: string[] = [];
    for (let i = 0; i < 60 && cards.length < 12; i++) if (await pointOf(`c${i}-cover`)) cards.push(`c${i}`);
    meta.visibleCards = cards.length;
    const emptyPoint = await page.evaluate<{ x: number; y: number } | null>(`(()=>{const vp=document.querySelector('[data-jav-world]').parentElement.getBoundingClientRect();
      for(let y=vp.top+60;y<vp.bottom-60;y+=12)for(let x=vp.left+60;x<vp.right-60;x+=12){const el=document.elementFromPoint(x,y);if(el&&el.closest('[aria-label="Canvas de diseño"]')&&!el.closest('[data-jav-ignore],[data-jav-id],[data-jav-label]'))return{x,y}}return null})()`);

    await scenario("pan", pan);
    await scenario("zoom", zoom);
    await scenario("hover", () => continuous(page, async () => {
      for (let i = 0; i < 120; i++) { await io.mouse("mouseMoved", vp.x + 80 + (vp.w - 160) * (i / 120), vp.y + 120 + (vp.h - 240) * (((i * 7) % 120) / 120)); await sleep(8); }
    }, ["pointermove"]));
    await scenario("select", async () => {
      if (!cards.length) return null;
      return discrete(page, Math.min(12, cards.length), async (i) => { const p = await pointOf(`${cards[i]}-cover`); if (p) await io.click(p.x, p.y); });
    });
    await escape(); await sleep(150);
    await scenario("select-root", async () => {
      if (!cards.length) return null;
      return discrete(page, Math.min(12, cards.length), async (i) => { const p = await pointOf(`${cards[i]}-card`, true); if (p) await io.click(p.x, p.y); });
    });
    await scenario("shift-select", async () => {
      if (cards.length < 3) return null;
      const p0 = await pointOf(`${cards[0]}-card`, true);
      if (p0) await io.click(p0.x, p0.y);
      await sleep(200);
      return discrete(page, Math.min(8, cards.length - 1), async (i) => { const p = await pointOf(`${cards[i + 1]}-card`, true); if (p) await io.click(p.x, p.y, MOD.shift); });
    });
    await escape(); await escape(); await sleep(200);
    await scenario("marquee", async () => {
      if (!emptyPoint) return null;
      return continuous(page, async () => {
        for (let g = 0; g < 3; g++) {
          await io.mouse("mouseMoved", emptyPoint.x, emptyPoint.y);
          await io.mouse("mousePressed", emptyPoint.x, emptyPoint.y, { button: "left", buttons: 1, clickCount: 1 });
          for (let i = 1; i <= 30; i++) { await io.mouse("mouseMoved", emptyPoint.x + i * 18, emptyPoint.y + i * 10, { button: "left", buttons: 1 }); await sleep(8); }
          await io.mouse("mouseReleased", emptyPoint.x + 540, emptyPoint.y + 300, { button: "left", clickCount: 1 });
          await escape(); await sleep(150);
        }
      }, ["pointermove"]);
    });
    await scenario("drag", async () => {
      const p = cards[1] ? await pointOf(`${cards[1]}-card`, true) : null;
      if (!p) return null;
      return continuous(page, async () => {
        for (let g = 0; g < 3; g++) {
          await io.mouse("mouseMoved", p.x, p.y);
          await io.mouse("mousePressed", p.x, p.y, { button: "left", buttons: 1, clickCount: 1 });
          for (let i = 1; i <= 60; i++) { await io.mouse("mouseMoved", p.x + i * 3, p.y + i * 0.6, { button: "left", buttons: 1 }); await sleep(8); }
          await escape(); // cancela: el documento no cambia
          await io.mouse("mouseReleased", p.x + 180, p.y + 36, { button: "left", clickCount: 1 });
          await sleep(200);
        }
      }, ["pointermove"]);
    });
    // Mover con flechas = ida y vuelta por el servidor (ops → commit → doc:delta). También mide el guardado en disco.
    const docFile = join(session.docsDir, "benchmark.jav");
    const saves: number[] = [];
    await scenario("nudge", async () => {
      const p = cards[2] ? await pointOf(`${cards[2]}-card`, true) : null;
      if (!p) return null;
      await io.click(p.x, p.y); await sleep(250); await focusCanvas();
      meta.nudgeSelection = (await session.rpc("getState", { detail: "concise" })).selection;
      let writes: number[] = [];
      const watcher = watch(session.docsDir, (_e, f) => { if (f === "benchmark.jav") writes.push(performance.now()); });
      const r = await discrete(page, 10, async () => {
        writes = [];
        const sent = performance.now();
        await io.key("ArrowRight", "ArrowRight", 39);
        // Guardado: primer evento del archivo tras la tecla (el servidor escribe con rename atómico).
        void until(async () => writes.find((w) => w > sent), 10_000, 5).then((w) => saves.push(w - sent)).catch(() => {});
      }, { between: async () => { await sleep(150); } });
      await sleep(3000);
      watcher.close();
      r.extra = { saveToDiskMs: stats(saves), docFileMB: r1(statSync(docFile).size / 1048576) };
      return r;
    });
    await scenario("undo", () => discrete(page, 8, async () => { await focusCanvas(); await io.key("z", "KeyZ", 90, MOD.meta); }, { between: async () => { await sleep(100); } }));
    await scenario("redo", () => discrete(page, 8, async () => { await focusCanvas(); await io.key("z", "KeyZ", 90, MOD.meta | MOD.shift); }, { between: async () => { await sleep(100); } }));
    await escape(); await escape(); await sleep(200);

    // Editar texto: doble clic en un título → modo edición; teclear; Escape confirma (un commit).
    await scenario("text-enter-edit", async () => {
      const p = cards[3] ? await pointOf(`${cards[3]}-title`) : null;
      if (!p) return null;
      return discrete(page, 1, async () => {
        await io.mouse("mouseMoved", p.x, p.y);
        await io.mouse("mousePressed", p.x, p.y, { button: "left", buttons: 1, clickCount: 1 }); await io.mouse("mouseReleased", p.x, p.y, { button: "left", clickCount: 1 });
        await io.mouse("mousePressed", p.x, p.y, { button: "left", buttons: 1, clickCount: 2 }); await io.mouse("mouseReleased", p.x, p.y, { button: "left", clickCount: 2 });
      }, { quietMs: 200 });
    });
    await scenario("text-type", async () => {
      const editing = await page.evaluate<boolean>(`document.activeElement?.isContentEditable===true`);
      if (!editing) return null;
      await io.key("End", "End", 35);
      const chars = "rendimiento medido";
      return discrete(page, chars.length, (i) => io.char(chars[i]!), { quietMs: 60 });
    });
    await scenario("text-commit", async () => {
      const editing = await page.evaluate<boolean>(`document.activeElement?.isContentEditable===true`);
      if (!editing) return null;
      return discrete(page, 1, () => escape(), { quietMs: 200 });
    });
    await escape(); await escape(); await sleep(200); await focusCanvas();
    // Confirmar texto N veces (una muestra por corrida es poco): doble clic en un título, teclear y Escape medido.
    if (TEXT_COMMITS > 0) await scenario("text-commit-repeat", async () => {
      const enter = async (i: number) => {
        const id = cards[3 + (i % 4)] ?? cards[3];
        const p = id ? await pointOf(`${id}-title`) : null;
        if (!p) throw new Error(`sin título visible para editar (${id})`);
        await io.mouse("mouseMoved", p.x, p.y);
        await io.mouse("mousePressed", p.x, p.y, { button: "left", buttons: 1, clickCount: 1 }); await io.mouse("mouseReleased", p.x, p.y, { button: "left", clickCount: 1 });
        await io.mouse("mousePressed", p.x, p.y, { button: "left", buttons: 1, clickCount: 2 }); await io.mouse("mouseReleased", p.x, p.y, { button: "left", clickCount: 2 });
        await sleep(300);
        if (!(await page.evaluate<boolean>(`document.activeElement?.isContentEditable===true`))) throw new Error("no entró en edición de texto");
        await io.key("End", "End", 35); await io.char("x"); await sleep(200);
      };
      await enter(0);
      return discrete(page, TEXT_COMMITS, () => escape(), { quietMs: 200, between: async (i) => {
        await sleep(400); await escape(); await sleep(200); await focusCanvas();
        if (i + 1 < TEXT_COMMITS) await enter(i + 1);
      } });
    });
    await scenario("palette-open", () => discrete(page, 5, () => io.key("k", "KeyK", 75, MOD.meta), { between: async () => { await escape(); await sleep(200); await focusCanvas(); } }));
    await scenario("palette-type", async () => {
      await io.key("k", "KeyK", 75, MOD.meta); await sleep(300);
      const q = "tarjeta 12";
      const r = await discrete(page, q.length, (i) => io.char(q[i]!), { quietMs: 60 });
      r.extra = { results: await page.evaluate(`document.querySelectorAll('[role="option"]').length`) };
      await escape(); await sleep(200); await focusCanvas();
      return r;
    });
    // Lote remoto (como un agente por MCP): reflujo de texto. Coste del cliente por `doc:delta`.
    await scenario("remote-commit", async () => {
      const textId = cards[4] ? `${cards[4]}-body` : `c0-body`;
      const rpc: number[] = [];
      await page.evaluate("__perf.begin()");
      for (let i = 0; i < 20; i++) {
        const s = performance.now();
        await session.rpc("batch", { ops: [{ op: "update", id: textId, props: { text: i % 2 ? "Corto" : "Texto sintético mucho más largo que antes para cambiar el número de líneas del párrafo." } }] });
        rpc.push(performance.now() - s);
        await page.evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
      }
      await sleep(200);
      const d = await page.evaluate<Json>("__perf.end()");
      const msgs = (d.msgs as Json[]).filter((m) => m.frame !== null);
      return { kind: "wall", reps: 20, wall: stats(rpc), extra: { clientSyncMs: stats(msgs.map((m) => m.sync)), clientToFrameMs: stats(msgs.map((m) => m.frame)), msgBytes: stats(msgs.map((m) => m.bytes)), kinds: [...new Set(msgs.map((m) => m.kind))], longTasks: d.long.length, loafTop: loafTop(d.loaf) } } as Wall;
    });
    await scenario("screenshot-card", () => wall(5, async () => { const r = await session.rpc("screenshot", { id: "c0-card" }); return { keys: Object.keys(r ?? {}).slice(0, 6) }; }));
    await scenario("screenshot-page", () => wall(nodes >= 50_000 ? 1 : 2, async () => { const r = await session.rpc("screenshot", {}); return { width: r?.width, height: r?.height, bytes: typeof r?.data === "string" ? r.data.length : null }; }));
    // Perfil de CPU de una captura de página (S1): `--profile-capture`.
    if (flag("profile-capture") && run === 0) {
      await page.send("Profiler.enable");
      await page.send("Profiler.setSamplingInterval", { interval: 200 });
      await page.send("Profiler.start");
      await session.rpc("screenshot", {});
      const { profile } = await page.send("Profiler.stop");
      const file = join(RAW, `cpu-${nodes}-screenshot-page.cpuprofile`); writeFileSync(file, JSON.stringify(profile)); profiles.push(file);
      log(`  perfil: ${file}`);
    }
    await scenario("search-rpc", () => wall(10, async () => { const r = await session.rpc("searchNodes", { query: "Tarjeta 49" }); return { hits: Array.isArray(r?.results) ? r.results.length : Array.isArray(r) ? r.length : null }; }));

    // 3) Volver a encajar todo (⌘0): remonta el documento entero.
    await focusCanvas();
    await scenario("zoom-to-fit", () => discrete(page, 1, () => io.key("0", "Digit0", 48, MOD.meta), { quietMs: 400, maxMs: 120_000 }));
    meta.mountedAfterFit = await mounted();
    memory.afterScenarios = { rss: rssByRole(pids.app, pids.server), heap: await page.send("Runtime.getHeapUsage"), dom: await page.send("Memory.getDOMCounters") };

    // Fugas: ciclos repetidos de abrir/cerrar la paleta; GC y contadores antes y después.
    await page.send("HeapProfiler.collectGarbage").catch(() => {});
    const before = { heap: await page.send("Runtime.getHeapUsage"), dom: await page.send("Memory.getDOMCounters") };
    for (let i = 0; i < 10; i++) { await focusCanvas(); await io.key("k", "KeyK", 75, MOD.meta); await sleep(120); await escape(); await sleep(120); }
    await page.send("HeapProfiler.collectGarbage").catch(() => {});
    const after = { heap: await page.send("Runtime.getHeapUsage"), dom: await page.send("Memory.getDOMCounters") };
    memory.leakCycle = { paletteCycles: 10, before, after };

    // Pasada con traza (solo la corrida 0): desglose por fase/hilo, sin mezclar con las latencias.
    if (TRACE && run === 0 && side) {
      for (const [name, fn] of [["fit-pan", pan], ["fit-zoom", zoom]] as const) {
        await side.traceStart();
        await fn();
        traces[name] = await side.traceStop(nodes >= 10_000 ? join(RAW, `trace-${nodes}-${name}.json`) : undefined);
      }
      await side.traceStart();
      for (let i = 0; i < 10; i++) await session.rpc("batch", { ops: [{ op: "update", id: "c0-body", props: { text: i % 2 ? "Corto" : "Texto largo para reflujo de varias líneas en el párrafo." } }] });
      await sleep(300);
      traces["remote-commit"] = await side.traceStop();
    }
    // Perfil de CPU (solo corrida 0 y tamaños pedidos): `.cpuprofile` para atribuir con sourcemaps.
    if (run === 0 && PROFILE_SIZES.includes(nodes)) {
      await page.send("Profiler.enable");
      await page.send("Profiler.setSamplingInterval", { interval: 100 });
      for (const [name, fn] of [["fit-pan", pan], ["fit-zoom", zoom]] as const) {
        await page.send("Profiler.start"); await fn();
        const { profile } = await page.send("Profiler.stop");
        const file = join(RAW, `cpu-${nodes}-${name}.cpuprofile`); writeFileSync(file, JSON.stringify(profile)); profiles.push(file);
      }
      await page.send("Profiler.start");
      for (let i = 0; i < 10; i++) await session.rpc("batch", { ops: [{ op: "update", id: "c0-body", props: { text: i % 2 ? "Corto" : "Texto largo para reflujo de varias líneas en el párrafo." } }] });
      await sleep(300);
      const { profile } = await page.send("Profiler.stop");
      const file = join(RAW, `cpu-${nodes}-remote-commit.cpuprofile`); writeFileSync(file, JSON.stringify(profile)); profiles.push(file);
    }
    if (run === 0 && HEAP_SIZES.includes(nodes) && side) memory.heapSnapshot = await side.heapSnapshot(join(RAW, `heap-${nodes}.heapsnapshot`));
    meta.errors = page.errors.slice(0, 10);
    meta.loadAvgEnd = loadavg().map(r1);
  } finally {
    side?.close();
    await session.close();
  }
  return { meta, runtime: session.runtime, memory, results, traces, profiles };
}

// ── Principal ───────────────────────────────────────────────────────

assert.ok(existsSync(APP), `No existe la app empaquetada: ${APP}. Ejecuta antes: npm run desktop:build`);
const env = environment();
if (env.receipt && env.receipt.commit !== env.commit) log(`AVISO: la app es del commit ${env.receipt.commit}, HEAD es ${env.commit}`);
log(`salida: ${OUT} · crudos: ${RAW}`);
const report: Json = { env, raw: RAW, config: { sizes: SIZES, runs: RUNS, cold: COLD, profile: PROFILE_SIZES, heap: HEAP_SIZES, trace: TRACE }, cold: [], sizes: {} };
const save = () => writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2) + "\n");

for (let i = 0; i < COLD; i++) {
  log(`arranque en frío ${i + 1}/${COLD}`);
  report.cold.push(await coldStart(i, flag("startup-trace") && i === COLD - 1).catch((e) => ({ index: i, error: String(e) })));
  save();
}
for (const nodes of SIZES) {
  report.sizes[nodes] = [];
  for (let run = 0; run < RUNS; run++) {
    log(`tamaño ${nodes} · corrida ${run + 1}/${RUNS}`);
    report.sizes[nodes].push(await suite(nodes, run).catch((e) => ({ error: String(e instanceof Error ? e.stack : e).slice(0, 1500) })));
    save();
  }
}
report.env.loadAvgEnd = loadavg().map(r1);
save();
const { summarizeReport } = await import("./summarize.ts");
writeFileSync(join(OUT, "summary.md"), summarizeReport(report));
log(`listo: ${join(OUT, "summary.md")}`);
process.exit(0);
