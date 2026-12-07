/**
 * Perfil del clic de seleccionar (F6, docs/perf/SELECT.md). Solo herramientas de desarrollo: no cambia el producto.
 * Sobre la app EMPAQUETADA con documentos aislados, graba una traza con muestras de CPU (`v8.cpu_profiler`) mientras
 * hace clics de seleccionar, seleccionar raíz y ⇧seleccionar, y reparte SOLO las muestras que caen dentro del despacho
 * de cada `pointerdown` (lo que el arnés llama «síncrono») entre las funciones de `src/` con los sourcemaps de un build
 * idéntico. También suma el estilo/layout nativo dentro del despacho (forzado) y cuántos commits de React hubo.
 *
 *   npx vite build --sourcemap --outDir <dir>            (mismo código que la app)
 *   npx tsx scripts/perf/select-profile.ts --dist <dir> [--nodes 10000] [--reps 24] [--app <ejecutable>] [--out <dir>] [--renders]
 *
 * `--renders` instala un gancho de DevTools mínimo (React llama a `onCommitFiberRoot` también en producción) y, por clic,
 * cuenta las fibras con `PerformedWork` (bit 1 de `flags`: la función del componente se ejecutó) dentro del despacho del
 * `pointerdown` («sync») y en los frames siguientes («después»). El bit no lo lee ninguna lógica de React en producción:
 * limpiarlo entre clics solo sirve para medir. Las funciones se nombran con su `[[FunctionLocation]]` y los sourcemaps.
 */
import { mkdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { SourceMap } from "node:module";
import { join, resolve } from "node:path";
import { ROOT, sleep, startSession, until } from "../benchmark/harness.ts";
import { sizedDoc } from "./fixtures.ts";

// CDP y trazas: JSON externo sin tipar.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const argv = process.argv.slice(2);
const arg = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const NODES = Number(arg("nodes") ?? 10_000);
const REPS = Number(arg("reps") ?? 24);
const DIST = arg("dist") ? resolve(arg("dist")!) : null;
const TOP = Number(arg("top") ?? 30);
/** `--renders`: en vez de trazar, cuenta qué componentes de React renderizan dentro del despacho y después (sin tiempos). */
const RENDERS = argv.includes("--renders");
const OUT = resolve(arg("out") ?? join(ROOT, ".factory/perf/select-profile", `${NODES}-${new Date().toISOString().replace(/[:.]/g, "-")}`));
process.env.JAV_BENCH_DESKTOP = resolve(arg("app") ?? join(ROOT, "release/mac-arm64/Jav Design.app/Contents/MacOS/Jav Design"));
mkdirSync(OUT, { recursive: true });
const log = (m: string) => console.error(`[select-profile] ${m}`);

// ── Sourcemaps (como attribute.ts) ──────────────────────────────────
const maps = new Map<string, SourceMap | null>();
function mapFor(url: string): SourceMap | null {
  if (!DIST) return null;
  const file = url.replace(/^.*\/assets\//, "assets/").replace(/\?.*$/, "");
  if (!file.startsWith("assets/")) return null;
  if (!maps.has(file)) {
    const path = join(DIST, `${file}.map`);
    maps.set(file, existsSync(path) ? new SourceMap(JSON.parse(readFileSync(path, "utf8"))) : null);
  }
  return maps.get(file) ?? null;
}
function where(frame: Json): { fn: string; loc: string; file: string } {
  const map = mapFor(String(frame.url));
  if (map && frame.lineNumber >= 0) {
    const e = map.findEntry(frame.lineNumber, frame.columnNumber) as Json;
    if (e && e.originalSource) {
      const file = String(e.originalSource).replace(/^.*?\/(src\/|node_modules\/)/, "$1");
      return { fn: e.name || frame.functionName || "(anónima)", loc: `${file}:${e.originalLine + 1}`, file };
    }
  }
  const raw = frame.url ? String(frame.url).replace(/^.*\//, "") : `(${frame.functionName || "nativo"})`;
  return { fn: frame.functionName || "(anónima)", loc: `${raw}:${frame.lineNumber + 1}`, file: raw };
}

/** Gancho de DevTools para `--renders` (antes de cargar React). */
const RENDER_HOOK = String.raw`(() => {
  const R = window.__rr = { roots: new Set(), on: false, sync: new Map(), later: new Map(), clicks: 0, commits: 0 };
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { supportsFiber: true, isDisabled: false, renderers: new Map(),
    inject() { return 1; }, onCommitFiberRoot(_id, root) { R.roots.add(root); if (R.on) R.commits++; }, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {}, setStrictMode() {}, checkDCE() {} };
  const fnOf = (f) => f.tag === 11 ? f.type && f.type.render : f.tag === 14 ? f.type && f.type.type : (f.tag === 0 || f.tag === 1 || f.tag === 15) ? f.type : null;
  const walk = (visit) => { for (const root of R.roots) { const stack = [root.current]; while (stack.length) { const f = stack.pop(); visit(f); if (f.sibling) stack.push(f.sibling); if (f.child) stack.push(f.child); } } };
  R.clear = () => walk((f) => { f.flags &= ~1; if (f.alternate) f.alternate.flags &= ~1; });
  R.collect = (into) => walk((f) => { if (f.flags & 1) { const fn = fnOf(f); if (typeof fn === "function") into.set(fn, (into.get(fn) || 0) + 1); } });
  window.addEventListener("pointerdown", (e) => { if (R.on && e.isTrusted) R.clear(); }, true);
  window.addEventListener("pointerdown", (e) => { if (R.on && e.isTrusted) { R.collect(R.sync); R.clear(); R.clicks++; } });
  R.after = () => { R.collect(R.later); };
  R.reset = () => { R.sync = new Map(); R.later = new Map(); R.clicks = 0; R.commits = 0; };
  R.fns = () => { const all = new Set([...R.sync.keys(), ...R.later.keys()]); return [...all]; };
  R.counts = () => R.fns().map((f) => [R.sync.get(f) || 0, R.later.get(f) || 0]);
})();`;

// `--reanalyze <dir>`: vuelve a analizar las trazas guardadas sin lanzar la app.
if (arg("reanalyze")) {
  const dir = resolve(arg("reanalyze")!);
  const out: string[] = [];
  for (const name of ["select", "select-root", "shift-select"]) {
    const file = join(dir, `trace-${name}.json`);
    if (existsSync(file)) out.push(format(name, analyze(JSON.parse(readFileSync(file, "utf8")).traceEvents)));
  }
  console.log(out.join("\n\n"));
  process.exit(0);
}

// ── Sesión ──────────────────────────────────────────────────────────
const { doc } = sizedDoc(NODES);
const session = await startSession({ docs: { benchmark: doc } });
const { page } = session;
const MOD = { ctrl: 2, meta: 4, shift: 8 } as const;
const mouse = (type: string, x: number, y: number, extra: Record<string, unknown> = {}) => page.send("Input.dispatchMouseEvent", { type, x, y, button: "none", ...extra });
const click = async (x: number, y: number, modifiers = 0) => {
  await mouse("mouseMoved", x, y, { modifiers });
  await mouse("mousePressed", x, y, { button: "left", buttons: 1, clickCount: 1, modifiers });
  await mouse("mouseReleased", x, y, { button: "left", clickCount: 1, modifiers });
};
const key = async (k: string, code: string, vk: number, modifiers = 0) => {
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers });
};
const escape = () => key("Escape", "Escape", 27);
const frames2 = () => page.evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");

// Segunda conexión para Tracing (los eventos `dataCollected` no pasan por `page.send`); se abre tras `open()`.
let ws: WebSocket | null = null;
let seq = 0;
const waiting = new Map<number, (m: Json) => void>();
let events: Json[] = [];
let traceDone: (() => void) | null = null;
const scripts = new Map<string, string>();
async function connect() {
  const targets = (await (await fetch(`http://127.0.0.1:${session.debugPort}/json/list`)).json()) as Json[];
  const target = targets.find((t) => t.type === "page" && String(t.url).startsWith(`http://127.0.0.1:${session.port}/`));
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { socket.onopen = ok; socket.onerror = fail; });
  socket.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); }
    else if (m.method === "Tracing.dataCollected") events.push(...m.params.value);
    else if (m.method === "Tracing.tracingComplete") traceDone?.();
    else if (m.method === "Debugger.scriptParsed") scripts.set(m.params.scriptId, m.params.url);
  };
  ws = socket;
}
const send = (method: string, params: Record<string, unknown> = {}) => new Promise<Json>((ok, fail) => {
  const id = ++seq;
  waiting.set(id, (m) => (m.error ? fail(new Error(JSON.stringify(m.error))) : ok(m.result)));
  ws!.send(JSON.stringify({ id, method, params }));
});

const report: Json = { nodes: NODES, reps: REPS, app: process.env.JAV_BENCH_DESKTOP, scenarios: {} };
try {
  await session.open(RENDERS ? RENDER_HOOK : undefined);
  await connect();
  if (RENDERS) await send("Debugger.enable");
  await until(() => page.evaluate(`!!document.querySelector('[data-jav-world]')?.children.length && !document.querySelector('[data-jav-icon-pending]') && document.fonts.status === 'loaded'`), 300_000, 50);
  await sleep(1500);
  // Vista de trabajo como el arnés: zoom 0,6 y la primera tarjeta en la zona libre del lienzo.
  const vp = await page.evaluate<{ x: number; y: number; w: number; h: number }>(`(()=>{const r=document.querySelector('[data-jav-world]').parentElement.getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height}})()`);
  const zoomNow = () => page.evaluate<number>(`new DOMMatrix(document.querySelector('[data-jav-world]').style.transform).a`);
  const cardRect = () => page.evaluate<{ x: number; y: number }>(`(()=>{const w=document.querySelector('[data-jav-world]');const e=w.querySelector('[data-jav-id="c0-card"]');const r=(e||w).getBoundingClientRect();return {x:r.x,y:r.y}})()`);
  const a = await cardRect();
  const z0 = performance.now();
  for (let i = 0; i < 300 && (await zoomNow()) < 0.6 && performance.now() - z0 < 15_000; i++) { await mouse("mouseWheel", a.x, a.y, { deltaX: 0, deltaY: -40, modifiers: MOD.ctrl }); await sleep(16); }
  for (let i = 0; i < 30 && (await zoomNow()) < 0.6; i++) { await key("=", "Equal", 187, MOD.meta); await sleep(400); }
  const free = await page.evaluate<{ left: number }>(`(()=>{const vp=document.querySelector('[data-jav-world]').parentElement.getBoundingClientRect();const y=vp.top+vp.height/2;
    let left=vp.left;while(left<vp.right){const el=document.elementFromPoint(left,y);if(el&&el.closest('[aria-label="Canvas de diseño"]'))break;left+=8}return {left}})()`);
  for (let i = 0; i < 40; i++) {
    const r = await cardRect();
    const dx = r.x - (free.left + 60), dy = r.y - (vp.y + 80);
    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) break;
    await mouse("mouseWheel", vp.x + vp.w / 2, vp.y + vp.h / 2, { deltaX: Math.max(-3000, Math.min(3000, dx)), deltaY: Math.max(-3000, Math.min(3000, dy)) });
    await sleep(60); await frames2();
  }
  await sleep(1500);
  const pointOf = (id: string, label = false) => page.evaluate<{ x: number; y: number } | null>(`(()=>{const id=${JSON.stringify(id)};
    const el=${label ? `[...document.querySelectorAll('[data-jav-label]')].find(e=>e.getAttribute('data-jav-label')===id)` : `document.querySelector('[data-jav-world] [data-jav-id="'+id+'"]')`};if(!el)return null;
    const vp=document.querySelector('[data-jav-world]').parentElement.getBoundingClientRect();const r=el.getBoundingClientRect();
    for(const dy of [0.5,0.3,0.7,0.15])for(const dx of [0.3,0.5,0.15,0.7]){const x=r.x+r.width*dx,y=r.y+r.height*dy;if(x<vp.left+40||x>vp.right-40||y<vp.top+40||y>vp.bottom-40)continue;const hit=document.elementFromPoint(x,y);
      if(hit&&(${label ? `hit.closest('[data-jav-label]')?.getAttribute('data-jav-label')===id` : `hit.closest('[data-jav-id]')?.getAttribute('data-jav-id')===id`}))return{x,y}}return null})()`);
  const cards: string[] = [];
  for (let i = 0; i < 60 && cards.length < 12; i++) if (await pointOf(`c${i}-cover`)) cards.push(`c${i}`);
  report.visibleCards = cards.length;
  log(`${NODES} nodos · ${cards.length} tarjetas visibles`);
  await page.evaluate(`document.querySelector('[aria-label="Canvas de diseño"]')?.focus()`);

  const CATS = ["devtools.timeline", "disabled-by-default-devtools.timeline", "toplevel", "v8.execute", "disabled-by-default-v8.cpu_profiler", "disabled-by-default-v8.cpu_profiler.hires"];
  const run = async (name: string, clickOne: (i: number) => Promise<void>, before?: () => Promise<void>) => {
    await escape(); await escape(); await sleep(200);
    await before?.();
    if (RENDERS) return renders(name, clickOne);
    events = [];
    await send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: CATS, excludedCategories: ["*"] } });
    await sleep(100);
    for (let i = 0; i < REPS; i++) { await frames2(); await clickOne(i); await sleep(140); }
    const done = new Promise<void>((r) => { traceDone = r; });
    await send("Tracing.end");
    await done;
    writeFileSync(join(OUT, `trace-${name}.json`), JSON.stringify({ traceEvents: events }));
    report.scenarios[name] = analyze(events);
    log(`${name}: despacho p50 ${report.scenarios[name].dispatchMs.p50} ms · JS ${report.scenarios[name].jsInDispatchMsPerClick} · estilo/layout ${report.scenarios[name].nativeInDispatchMsPerClick?.style}/${report.scenarios[name].nativeInDispatchMsPerClick?.layout}`);
  };
  /** Componentes renderizados por clic: dentro del despacho del `pointerdown` y en los 2 frames + 150 ms siguientes. */
  const renders = async (name: string, clickOne: (i: number) => Promise<void>) => {
    await page.evaluate("__rr.reset(); __rr.on = true");
    for (let i = 0; i < REPS; i++) {
      await frames2(); await clickOne(i); await frames2(); await sleep(150);
      await page.evaluate("__rr.after(); __rr.clear()");
    }
    const meta = await page.evaluate<Json>("(__rr.on = false, { clicks: __rr.clicks, commits: __rr.commits, counts: __rr.counts() })");
    const { result } = await send("Runtime.evaluate", { expression: "__rr.fns()" });
    const { result: items } = await send("Runtime.getProperties", { objectId: result.objectId, ownProperties: true });
    const rows: [string, number, number][] = [];
    for (const item of items as Json[]) {
      const index = Number(item.name);
      if (!Number.isInteger(index) || !item.value?.objectId) continue;
      const props = await send("Runtime.getProperties", { objectId: item.value.objectId, ownProperties: true });
      const loc = (props.internalProperties as Json[] | undefined)?.find((p) => p.name === "[[FunctionLocation]]")?.value?.value;
      const nameProp = (props.result as Json[]).find((p) => p.name === "name")?.value?.value;
      const w = loc ? where({ url: scripts.get(loc.scriptId) ?? "", lineNumber: loc.lineNumber, columnNumber: loc.columnNumber, functionName: nameProp }) : { fn: String(nameProp), loc: "?" };
      const [sync, later] = meta.counts[index] as [number, number];
      rows.push([`${w.fn} ${w.loc}`, sync / meta.clicks, later / meta.clicks]);
    }
    rows.sort((a, b) => b[1] - a[1] || b[2] - a[2]);
    report.scenarios[name] = { clicks: meta.clicks, commitsPerClick: meta.commits / Math.max(1, meta.clicks), renders: rows };
    log(`${name}: ${meta.clicks} clics · ${rows.filter((r) => r[1] > 0).length} componentes en el despacho`);
  };
  const pick = (i: number) => cards[i % cards.length]!;
  await run("select", async (i) => { const p = await pointOf(`${pick(i)}-cover`); if (p) await click(p.x, p.y); });
  await run("select-root", async (i) => { const p = await pointOf(`${pick(i)}-card`, true); if (p) await click(p.x, p.y); });
  await run("shift-select", async (i) => {
    const p = await pointOf(`${cards[1 + (i % (cards.length - 1))]!}-card`, true);
    if (p) await click(p.x, p.y, MOD.shift);
  }, async () => { const p = await pointOf(`${cards[0]!}-card`, true); if (p) await click(p.x, p.y); await sleep(200); });
} finally {
  (ws as WebSocket | null)?.close();
  await session.close();
}
writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
const text = Object.entries(report.scenarios).map(([k, v]) => (RENDERS ? formatRenders(k, v as Json) : format(k, v as Json))).join("\n\n");
writeFileSync(join(OUT, "report.txt"), text);
console.log(text);
log(`listo: ${OUT}`);
process.exit(0);

// ── Análisis ────────────────────────────────────────────────────────

function pct(v: number[], q: number) {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b), pos = (s.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return Math.round((s[lo]! + (s[hi]! - s[lo]!) * (pos - lo)) * 100) / 100;
}

function analyze(all: Json[]) {
  const names = new Map<string, string>();
  for (const e of all) if (e.ph === "M" && e.name === "thread_name") names.set(`${e.pid}:${e.tid}`, e.args.name);
  const main = all.filter((e) => String(names.get(`${e.pid}:${e.tid}`) ?? "").startsWith("CrRendererMain"));
  const mainKey = main[0] ? `${main[0].pid}:${main[0].tid}` : "";
  const mainPid = main[0]?.pid;
  const windows = main.filter((e) => e.ph === "X" && e.name === "EventDispatch" && e.args?.data?.type === "pointerdown").map((e) => ({ start: e.ts as number, end: (e.ts + e.dur) as number }));
  const inside = (t: number) => windows.some((w) => t >= w.start && t <= w.end);
  // Fases nativas dentro del despacho (estilo y layout forzados por lecturas de geometría o por `focus()`).
  const native: Record<string, number> = {};
  const PH: Record<string, string> = { UpdateLayoutTree: "style", Layout: "layout", "Document::updateStyleAndLayout": "style", HitTest: "hitTest", MinorGC: "gc", MajorGC: "gc", "BlinkGC.AtomicPhase": "gc" };
  for (const e of main) if (e.ph === "X" && PH[e.name] && inside(e.ts)) native[PH[e.name]!] = (native[PH[e.name]!] ?? 0) + e.dur / 1000;
  // Muestras de CPU del hilo principal: Profile + ProfileChunk (mismo reloj que `ts`).
  const nodes = new Map<number, Json>(), parent = new Map<number, number>();
  const samples: { t: number; id: number }[] = [];
  const starts = new Map<string, number>();
  // El «Profile» sale en el hilo perfilado; sus «ProfileChunk», en el hilo del muestreador del mismo proceso.
  for (const e of all) if (e.name === "Profile" && `${e.pid}:${e.tid}` === mainKey) starts.set(`${e.pid}:${e.id}`, e.args.data.startTime);
  const clock = new Map<string, number>();
  for (const e of all) {
    const pk = `${e.pid}:${e.id}`;
    if (e.name !== "ProfileChunk" || e.pid !== mainPid || !starts.has(pk)) continue;
    const cp = e.args.data.cpuProfile ?? {};
    for (const n of cp.nodes ?? []) { nodes.set(n.id, n); if (n.parent !== undefined) parent.set(n.id, n.parent); }
    let t = clock.get(pk) ?? starts.get(pk)!;
    const deltas: number[] = e.args.data.timeDeltas ?? [];
    (cp.samples ?? []).forEach((id: number, i: number) => { t += deltas[i] ?? 0; samples.push({ t, id }); });
    clock.set(pk, t);
  }
  samples.sort((a, b) => a.t - b.t);
  const byFn = new Map<string, number>(), byFile = new Map<string, number>(), self = new Map<string, number>();
  let js = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!;
    if (!inside(s.t)) continue;
    const dt = ((samples[i + 1]?.t ?? s.t) - s.t) / 1000;
    if (dt <= 0 || dt > 2) continue;
    const leaf = nodes.get(s.id);
    if (!leaf) continue;
    const lf = String(leaf.callFrame.functionName);
    if (lf === "(idle)" || lf === "(program)" || lf === "(garbage collector)") { self.set(lf, (self.get(lf) ?? 0) + dt); continue; }
    js += dt;
    const w = where(leaf.callFrame);
    self.set(`${w.fn} ${w.loc}`, (self.get(`${w.fn} ${w.loc}`) ?? 0) + dt);
    const fns = new Set<string>(), files = new Set<string>();
    for (let at: number | undefined = s.id; at !== undefined; at = parent.get(at)) {
      const n = nodes.get(at); if (!n) break;
      const x = where(n.callFrame);
      if (x.file.startsWith("src/")) { fns.add(`${x.fn} ${x.loc}`); files.add(x.file); }
    }
    for (const f of fns) byFn.set(f, (byFn.get(f) ?? 0) + dt);
    for (const f of files) byFile.set(f, (byFile.get(f) ?? 0) + dt);
  }
  const n = windows.length || 1;
  const per = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1]).slice(0, TOP).map(([k, v]) => [k, Math.round((v / n) * 1000) / 1000] as const);
  const durs = windows.map((w) => (w.end - w.start) / 1000);
  return {
    clicks: windows.length, samplesInside: samples.filter((s) => inside(s.t)).length,
    dispatchMs: { p50: pct(durs, 0.5), p95: pct(durs, 0.95), mean: Math.round((durs.reduce((a, b) => a + b, 0) / n) * 100) / 100 },
    jsInDispatchMsPerClick: Math.round((js / n) * 100) / 100,
    nativeInDispatchMsPerClick: Object.fromEntries(Object.entries(native).map(([k, v]) => [k, Math.round((v / n) * 100) / 100])),
    selfPerClick: per(self), inclusiveByFnPerClick: per(byFn), inclusiveByFilePerClick: per(byFile),
  };
}

function format(name: string, r: Json) {
  const rows = (xs: [string, number][]) => xs.map(([k, v]) => `${v.toFixed(3).padStart(8)} ms  ${k}`).join("\n");
  return `# ${name} (${r.clicks} clics, ${r.samplesInside} muestras)\ndespacho p50 ${r.dispatchMs.p50} · p95 ${r.dispatchMs.p95} · media ${r.dispatchMs.mean} ms\n` +
    `JS por clic ${r.jsInDispatchMsPerClick} ms · nativo por clic ${JSON.stringify(r.nativeInDispatchMsPerClick)}\n\n` +
    `## Inclusivo por archivo (ms por clic)\n${rows(r.inclusiveByFilePerClick)}\n\n## Inclusivo por función\n${rows(r.inclusiveByFnPerClick)}\n\n## Propio\n${rows(r.selfPerClick)}`;
}

function formatRenders(name: string, r: Json) {
  const rows = (r.renders as [string, number, number][]).map(([k, a, b]) => `${a.toFixed(2).padStart(7)} ${b.toFixed(2).padStart(7)}  ${k}`).join("\n");
  return `# ${name} (${r.clicks} clics, ${r.commitsPerClick.toFixed(1)} commits por clic)\n   sync  después  componente (renders por clic)\n${rows}`;
}
