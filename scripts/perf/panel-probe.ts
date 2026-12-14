/**
 * Sonda del chrome del editor: cuánto hilo principal cuesta cada fotograma al arrastrar el borde de un panel
 * (capas, panel derecho, navegador integrado) y cada cambio de pestaña. Solo herramienta de desarrollo.
 *
 *   npx vite build --sourcemap --minify false --outDir <dir>     (nombres reales en la atribución)
 *   npx tsx scripts/perf/panel-probe.ts --dist <dir> [--nodes 2000] [--steps 60] [--out <dir>]
 *
 * Por paso: `Performance.getMetrics` antes y después de un movimiento y dos fotogramas (tarea, script, estilo, layout).
 * Por gesto: perfil de CPU (tiempo propio por función) y, con el gancho de DevTools, cuántas veces renderizó cada componente.
 * Chrome sin ventana no compone como Electron: los números son de hilo principal, no de fotogramas pintados.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ROOT, sleep, startSession, until } from "../benchmark/harness.ts";
import { WS_HOOK } from "../shots/agentGroups.ts";
import { CAPTURE_HOOK } from "../shots/capture.ts";
import { sizedDoc } from "./fixtures.ts";

// CDP: JSON externo sin tipar.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const argv = process.argv.slice(2);
const arg = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const NODES = Number(arg("nodes") ?? 2000);
const STEPS = Number(arg("steps") ?? 60);
const OUT = resolve(arg("out") ?? join(ROOT, ".factory/perf/panel-probe", new Date().toISOString().replace(/[:.]/g, "-")));
mkdirSync(OUT, { recursive: true });
const log = (m: string) => console.error(`[panel-probe] ${m}`);

/** Cuenta renders por componente (bit `PerformedWork`) entre `reset()` y `read()`. */
const RENDER_HOOK = String.raw`(() => {
  const R = window.__rr = { roots: new Set(), commits: 0, counts: new Map() };
  const fnOf = (f) => f.tag === 11 ? f.type && f.type.render : f.tag === 14 ? f.type && f.type.type : (f.tag === 0 || f.tag === 1 || f.tag === 15) ? f.type : null;
  const walk = (visit) => { for (const root of R.roots) { const stack = [root.current]; while (stack.length) { const f = stack.pop(); visit(f); if (f.sibling) stack.push(f.sibling); if (f.child) stack.push(f.child); } } };
  const collect = () => walk((f) => { if (f.flags & 1) { const fn = fnOf(f); const name = typeof fn === "function" ? (fn.displayName || fn.name || "(anónimo)") : null; if (name) R.counts.set(name, (R.counts.get(name) || 0) + 1); f.flags &= ~1; } });
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { supportsFiber: true, isDisabled: false, renderers: new Map(),
    inject() { return 1; }, onCommitFiberRoot(_id, root) { R.roots.add(root); R.commits++; collect(); }, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {}, setStrictMode() {}, checkDCE() {} };
  R.reset = () => { R.commits = 0; R.counts = new Map(); };
  R.read = () => ({ commits: R.commits, counts: [...R.counts.entries()].sort((a, b) => b[1] - a[1]) });
})();`;

const { doc } = sizedDoc(NODES);
const session = await startSession({ docs: { benchmark: doc }, distDir: arg("dist") });
const { page } = session;
const result: Record<string, unknown> = { nodes: NODES, steps: STEPS, runtime: session.runtime };

const frames = (n = 2) => page.evaluate(`new Promise((r) => { let i = ${n}; const f = () => (--i <= 0 ? r(true) : requestAnimationFrame(f)); requestAnimationFrame(f); })`);
const mouse = (type: string, x: number, y: number, extra: Record<string, unknown> = {}) => page.send("Input.dispatchMouseEvent", { type, x, y, button: "none", ...extra });
const KEYS = ["TaskDuration", "ScriptDuration", "RecalcStyleDuration", "LayoutDuration", "LayoutCount", "RecalcStyleCount"] as const;
type Sample = Record<(typeof KEYS)[number], number>;
const metrics = async (): Promise<Sample> => {
  const { metrics: list } = await page.send("Performance.getMetrics");
  const out = {} as Sample;
  for (const k of KEYS) out[k] = (list as { name: string; value: number }[]).find((m) => m.name === k)?.value ?? 0;
  return out;
};
const pct = (values: number[], p: number) => { const s = [...values].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0; };
const round = (v: number) => Math.round(v * 100) / 100;

/** Mide una acción: delta de métricas hasta dos fotogramas después. Duraciones en ms. */
async function step(action: () => Promise<unknown>): Promise<Sample> {
  const before = await metrics();
  await action();
  await frames(2);
  const after = await metrics();
  const d = {} as Sample;
  for (const k of KEYS) d[k] = k.endsWith("Count") ? after[k] - before[k] : (after[k] - before[k]) * 1000;
  return d;
}
function summarize(samples: Sample[]) {
  const col = (k: (typeof KEYS)[number]) => samples.map((s) => s[k]);
  return {
    taskMs: { p50: round(pct(col("TaskDuration"), 0.5)), p95: round(pct(col("TaskDuration"), 0.95)), max: round(Math.max(...col("TaskDuration"))) },
    scriptMsP50: round(pct(col("ScriptDuration"), 0.5)),
    styleMsP50: round(pct(col("RecalcStyleDuration"), 0.5)),
    layoutMsP50: round(pct(col("LayoutDuration"), 0.5)),
    layoutsPerStep: round(col("LayoutCount").reduce((a, b) => a + b, 0) / samples.length),
    stylesPerStep: round(col("RecalcStyleCount").reduce((a, b) => a + b, 0) / samples.length),
  };
}

/** Tiempo propio por función del perfil de CPU (ms), las `top` primeras. */
function topSelf(profile: Json, top = 25) {
  const self = new Map<number, number>();
  const dts: number[] = profile.timeDeltas;
  profile.samples.forEach((id: number, i: number) => self.set(id, (self.get(id) ?? 0) + (dts[i] ?? 0) / 1000));
  const by = new Map<string, number>();
  const parent = new Map<number, Json>();
  const byId = new Map<number, Json>();
  for (const node of profile.nodes as Json[]) { byId.set(node.id, node); for (const c of node.children ?? []) parent.set(c, node); }
  const label = (f: Json) => `${f.functionName || "(anónima)"} · ${String(f.url).replace(/^.*\//, "").replace(/\?.*$/, "")}:${f.lineNumber + 1}`;
  /** Dentro del recorrido del gancho de renders (instrumentación de esta sonda): no cuenta. */
  const inHook = (node: Json) => { for (let n = node; n; n = parent.get(n.id)) if (!n.callFrame.url && ["walk", "collect", "onCommitFiberRoot"].includes(n.callFrame.functionName)) return true; return false; };
  let total = 0;
  for (const node of profile.nodes as Json[]) {
    const ms = self.get(node.id) ?? 0;
    if (!ms) continue;
    const f = node.callFrame;
    if (f.functionName === "(idle)" || f.functionName === "(program)" || inHook(node)) continue;
    total += ms;
    let key = label(f);
    // Nativas (DOM): se atribuyen a quien las llama desde el código de la app.
    if (!f.url) { let n = parent.get(node.id); while (n && !n.callFrame.url) n = parent.get(n.id); key = `${f.functionName || "(nativa)"} ← ${n ? label(n.callFrame) : "raíz"}`; }
    by.set(key, (by.get(key) ?? 0) + ms);
  }
  return { totalMs: round(total), top: [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, top).map(([fn, ms]) => ({ fn, ms: round(ms) })) };
}

async function profiled<T>(name: string, run: () => Promise<T>): Promise<T> {
  await page.evaluate(`(window.__rr.reset(), true)`);
  await page.send("Profiler.start");
  const value = await run();
  const { profile } = await page.send("Profiler.stop");
  const renders = await page.evaluate<{ commits: number; counts: [string, number][] }>(`window.__rr.read()`);
  result[`${name}.cpu`] = topSelf(profile);
  result[`${name}.react`] = { commits: renders.commits, components: renders.counts.slice(0, 40) };
  return value;
}

/** `--trace`: traza de un gesto por una segunda conexión; ms por tipo de evento del hilo principal (se anidan: no suman). */
async function traced(name: string, run: () => Promise<void>) {
  const targets = (await (await fetch(`http://127.0.0.1:${session.debugPort}/json/list`)).json()) as Json[];
  const target = targets.find((t) => t.type === "page" && String(t.url).startsWith(`http://127.0.0.1:${session.port}/`));
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { socket.onopen = ok; socket.onerror = fail; });
  const events: Json[] = [];
  let done: (() => void) | null = null;
  let started: (() => void) | null = null;
  socket.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id === 1) started?.();
    else if (m.method === "Tracing.dataCollected") events.push(...m.params.value);
    else if (m.method === "Tracing.tracingComplete") done?.();
  };
  const ready = new Promise<void>((r) => { started = r; });
  socket.send(JSON.stringify({ id: 1, method: "Tracing.start", params: { transferMode: "ReportEvents", traceConfig: { includedCategories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "toplevel", "cc", "viz", "gpu"], excludedCategories: ["*"] } } }));
  await ready;
  await run();
  const finished = new Promise<void>((r) => { done = r; });
  socket.send(JSON.stringify({ id: 2, method: "Tracing.end" }));
  await finished;
  socket.close();
  // Hilo principal del renderer: el que más `FunctionCall` tiene.
  const calls = new Map<string, number>();
  for (const e of events) if (e.name === "FunctionCall") calls.set(`${e.pid}:${e.tid}`, (calls.get(`${e.pid}:${e.tid}`) ?? 0) + 1);
  const main = [...calls.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const mainMs = new Map<string, number>();
  const otherMs = new Map<string, number>();
  for (const e of events) {
    if (e.ph !== "X" || !e.dur) continue;
    const into = `${e.pid}:${e.tid}` === main ? mainMs : otherMs;
    into.set(e.name, (into.get(e.name) ?? 0) + e.dur / 1000);
  }
  const top = (m: Map<string, number>, n: number) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k}=${round(v)}`);
  result[`${name}.trace`] = { main: top(mainMs, 30), otherThreads: top(otherMs, 20) };
  log(`${name}.trace main: ${top(mainMs, 30).join(" ")}`);
  log(`${name}.trace otros: ${top(otherMs, 14).join(" ")}`);
}

async function handleCenter(label: string): Promise<{ x: number; y: number } | null> {
  return page.evaluate(`(() => { const h = document.querySelector('[role="separator"][aria-label=${JSON.stringify(label)}]'); if (!h) return null; const r = h.getBoundingClientRect(); return r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`);
}

/** Arrastra un borde `STEPS` pasos de ida y vuelta (±120 px), un movimiento por fotograma. */
async function drag(name: string, label: string) {
  const at = await handleCenter(label);
  if (!at) { result[name] = { skipped: `sin separador «${label}»` }; log(`${name}: sin separador`); return; }
  const samples: Sample[] = [];
  const wrap = argv.includes("--trace") ? (run: () => Promise<void>) => traced(name, run) : (run: () => Promise<void>) => profiled(name, run);
  await wrap(async () => {
    await mouse("mouseMoved", at.x, at.y);
    await mouse("mousePressed", at.x, at.y, { button: "left", buttons: 1, clickCount: 1 });
    await frames(2);
    for (let i = 1; i <= STEPS; i++) {
      const dx = Math.round(Math.sin((i / STEPS) * Math.PI * 2) * 120);
      samples.push(await step(() => mouse("mouseMoved", at.x + dx, at.y, { button: "left", buttons: 1 })));
    }
    await mouse("mouseReleased", at.x, at.y, { button: "left", buttons: 0, clickCount: 1 });
    await frames(3);
  });
  result[name] = summarize(samples);
  log(`${name}: ${JSON.stringify(result[name])}`);
}

async function clickSelector(selector: string): Promise<boolean> {
  const at = await page.evaluate<{ x: number; y: number } | null>(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`);
  if (!at) return false;
  await mouse("mouseMoved", at.x, at.y);
  await mouse("mousePressed", at.x, at.y, { button: "left", buttons: 1, clickCount: 1 });
  await mouse("mouseReleased", at.x, at.y, { button: "left", buttons: 0, clickCount: 1 });
  return true;
}

/** Cambia entre pestañas de una lista, `rounds` vueltas; la primera visita (carga perezosa) se informa aparte. */
async function tabs(name: string, ids: string[], rounds = 4) {
  const first: Record<string, number> = {};
  const warm: Record<string, number[]> = {};
  await profiled(name, async () => {
    for (let r = 0; r < rounds; r++) {
      for (const id of ids) {
        let ok = false;
        const s = await step(async () => { ok = await clickSelector(`#${id}`); });
        if (!ok) continue;
        // Carga perezosa y efectos: se asientan antes de la siguiente pestaña.
        await sleep(250);
        if (r === 0) first[id] = round(s.TaskDuration);
        else (warm[id] ??= []).push(s.TaskDuration);
      }
    }
  });
  result[name] = Object.fromEntries(ids.filter((id) => id in first).map((id) => [id, { firstMs: first[id], warmP50Ms: round(pct(warm[id] ?? [], 0.5)), warmMaxMs: round(Math.max(0, ...(warm[id] ?? []))) }]));
  log(`${name}: ${JSON.stringify(result[name])}`);
}

async function main() {
  for (const source of [WS_HOOK, CAPTURE_HOOK, RENDER_HOOK]) await page.send("Page.addScriptToEvaluateOnNewDocument", { source });
  await session.open();
  await page.send("Profiler.enable");
  await page.send("Profiler.setSamplingInterval", { interval: 200 });
  await sleep(1500);
  // `--css "<reglas>"`: experimento de estilos sin tocar el producto.
  if (arg("css")) await page.evaluate(`(() => { const s = document.createElement("style"); s.textContent = ${JSON.stringify(arg("css"))}; document.head.append(s); return true; })()`);
  // Una capa seleccionada: el panel derecho con contenido real.
  await clickSelector('[role="treeitem"]');
  await sleep(400);

  // `--micro`: cambios mínimos y aislados FUERA del lienzo, para separar qué tipo de cambio paga el coste del documento.
  if (argv.includes("--micro")) {
    result.world = await page.evaluate(`(() => { const all = [...document.querySelectorAll("[data-jav-world] *")]; const c = { total: all.length, transform: 0, opacity: 0, overflow: 0, clipPath: 0, filter: 0, willChange: 0, positioned: 0, isolate: 0, contain: 0, blend: 0 };
      for (const el of all) { const s = getComputedStyle(el); if (s.transform !== "none") c.transform++; if (s.opacity !== "1") c.opacity++; if (s.overflow !== "visible") c.overflow++; if (s.clipPath !== "none") c.clipPath++; if (s.filter !== "none") c.filter++; if (s.willChange !== "auto") c.willChange++; if (s.position !== "static") c.positioned++; if (s.isolation !== "auto") c.isolate++; if (s.contain !== "none") c.contain++; if (s.mixBlendMode !== "normal") c.blend++; } return c; })()`);
    log(`world: ${JSON.stringify(result.world)}`);
    await page.evaluate(`(() => { const d = document.createElement("div"); d.id = "probe-box"; d.style.cssText = "position:fixed;right:8px;top:8px;width:20px;height:20px;background:#f00;z-index:99999"; document.body.append(d); const t = d.cloneNode(); t.id = "probe-layer"; t.style.top = "40px"; t.style.willChange = "transform"; document.body.append(t); window.__n = 0; return true; })()`);
    await frames(4);
    const cases: Record<string, string> = {
      "micro.paint-only(color)": `document.getElementById("probe-box").style.background = (++window.__n % 2) ? "#0f0" : "#f00"`,
      "micro.layout(width 20↔21px)": `document.getElementById("probe-box").style.width = (++window.__n % 2) ? "21px" : "20px"`,
      "micro.transform(capa compuesta)": `document.getElementById("probe-layer").style.transform = "translateX(" + (-(++window.__n % 50)) + "px)"`,
    };
    for (const [name, js] of Object.entries(cases)) {
      const samples: Sample[] = [];
      const run = async () => { for (let i = 0; i < 40; i++) samples.push(await step(() => page.evaluate(`(${js}, true)`))); };
      if (argv.includes("--trace")) await traced(name, run); else await run();
      result[name] = summarize(samples);
      log(`${name}: ${JSON.stringify((result[name] as { taskMs: unknown }).taskMs)}`);
    }
    return;
  }
  // Suelo de la sonda: un paso sin acción (lo que cuesta medir).
  const idle: Sample[] = [];
  for (let i = 0; i < 30; i++) idle.push(await step(async () => {}));
  result.baseline = summarize(idle);
  log(`baseline: ${JSON.stringify(result.baseline)}`);
  await drag("resize.layers", "Ancho del panel de capas");
  await drag("resize.right(design)", "Ancho del panel derecho");
  if (!argv.includes("--only-resize")) await tabs("tabs.left", ["left-tab-layers", "left-tab-libraries", "left-tab-slides"]);
  await clickSelector("#left-tab-layers");
  if (!argv.includes("--only-resize")) await tabs("tabs.right", ["inspector-tab-design", "inspector-tab-variables", "inspector-tab-agent", "inspector-tab-code", "inspector-tab-dev"]);
  await clickSelector("#inspector-tab-agent");
  await sleep(400);
  await drag("resize.right(agent)", "Ancho del panel derecho");
  await clickSelector("#inspector-tab-design");
  await sleep(300);

  // Navegador integrado (como en `scripts/shots/capture.ts`: `capture:state` con `embedded`, sin Electron).
  await page.evaluate(`(() => { window.__javCaptureCfg = { open: "ok", url: "https://example.com/", remember: true, browserOpen: false, embedded: true }; window.__javCaptureOn = true; window.dispatchEvent(new Event("jav:capture-web")); return true; })()`);
  const slot = await until(() => page.evaluate<boolean>(`!!document.querySelector("[data-capture-view]")`), 8000, 100).catch(() => false);
  if (slot) {
    await sleep(500);
    await drag("resize.browser", "Ancho de la vista de captura");
    await drag("resize.right(con navegador)", "Ancho del panel derecho");
  } else {
    result["resize.browser"] = { skipped: "no apareció la zona del navegador" };
    log("resize.browser: no apareció la zona");
  }
  result.errors = page.errors;
}
try {
  await main();
} finally {
  writeFileSync(join(OUT, "report.json"), JSON.stringify(result, null, 2));
  log(`informe en ${join(OUT, "report.json")}`);
  await session.close();
}
