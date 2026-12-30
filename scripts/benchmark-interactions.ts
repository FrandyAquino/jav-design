/**
 * npx tsx scripts/benchmark-interactions.ts [--fixture pages|mixed] [--doc ruta.jav [--page 1]] [--zoom 1.2] [--dev]
 *   [--only pan,zoom] [--dist ruta/dist] [--backdrop 18] [--css 'regla'] [--profile commit-text,drag] [--out informe.json] [--enforce]
 *
 * Gestos reales por CDP (rueda, ratón, teclado y lotes RPC) sobre un servidor, documentos y Chrome aislados, con
 * trazas de Chrome para separar JS de estilo, layout, paint y layerize. Línea base de la fase 0 del plan
 * `docs/optimize/2026-11-28-performance-plan.md`; los presupuestos de su sección 3 se comprueban al final
 * (`--enforce` sale con 1 si alguno no se cumple). Usa `dist` (o `JAV_DIST_DIR`); `--dev` sirve el editor con Vite.
 * `JAV_BENCH_DESKTOP=<ejecutable>` mide la app empaquetada (como el resto de benchmarks).
 * `--doc` mide una copia de un documento propio: se lee una vez y se escribe solo en la carpeta temporal del
 * harness. El informe guarda recuentos, nunca contenido ni la ruta. `--css` inyecta una hoja para probar una
 * hipótesis antes de tocar el código. `--profile` añade las 25 funciones con más tiempo propio (muestreo de CPU) a
 * los escenarios indicados. `--geometry` ejecuta solo commit-text con atribución de cajas, sin latencias.
 */
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { ROOT, freePort, sleep, startSession, until, type Page } from './benchmark/harness.ts';
import { pagesFixture } from './benchmark/pagesFixture.ts';
import { measureGeometry } from './benchmark/geometryReads.ts';
import { mixedRenderEditFixture } from './benchmark/renderEditFixture.ts';
import { validateDocument } from '../src/core/model/schema.ts';
import { walk } from '../src/core/model/tree.ts';
import type { JavDocument } from '../src/core/model/types.ts';

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
const flag = (name: string) => process.argv.includes(`--${name}`);
const docPath = arg('doc');
const fixtureName = docPath ? 'doc' : arg('fixture') ?? 'pages';
const targetZoom = arg('zoom') === undefined ? 1.2 : Number(arg('zoom'));
const geometry = flag('geometry');
if (geometry && (flag('profile') || flag('enforce') || (flag('only') && arg('only') !== 'commit-text'))) {
  throw new Error('--geometry requiere una corrida independiente de commit-text, sin --profile ni --enforce');
}
const only = geometry ? ['commit-text'] : arg('only')?.split(',');
const dev = flag('dev');

let doc: JavDocument;
let nodes: number;
if (docPath) {
  doc = validateDocument(JSON.parse(await readFile(resolve(docPath), 'utf8')));
  // El editor abre la primera página: `--page` adelanta otra en la copia temporal (el original no cambia).
  const pageIndex = Number(arg('page') ?? 0);
  if (pageIndex) doc.pages.unshift(...doc.pages.splice(pageIndex, 1));
  nodes = 0;
  walk(doc.pages[0]!.children, () => { nodes++; });
} else if (fixtureName === 'pages') ({ doc, nodes } = pagesFixture({ backdropBlur: Number(arg('backdrop') ?? 0) }));
else if (fixtureName === 'mixed') ({ doc, sourceNodes: nodes } = mixedRenderEditFixture());
else throw new Error(`fixture desconocido: ${fixtureName}`);

// Vite dev necesita que el servidor acepte su origen: puerto libre y `JAV_DEV` antes de arrancar.
const devPort = dev ? await freePort() : 0;
if (dev) { process.env.JAV_DEV = '1'; process.env.JAV_DEV_PORT = String(devPort); }

// CDP: eventos de traza sin tipar (JSON externo).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
interface FrameStats { frames: number; p50: number | null; p95: number | null; max: number | null; over33: number }
interface Result {
  wallMs: number; frame: FrameStats;
  cpu: { taskMs: number; scriptMs: number; styleMs: number; layoutMs: number };
  mainThread: Record<string, number>;
  /** Hilo principal por frame (`TaskDuration` / frames de rAF). */
  taskPerFrameMs: number;
  extra?: Record<string, unknown>;
  hot?: string[];
}

/** Segunda conexión CDP solo para `Tracing` (la del harness no entrega eventos). */
async function tracer(debugPort: number | undefined) {
  if (!debugPort) return null;
  const list = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
  const target = list.find((t) => t.type === 'page');
  if (!target) return null;
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
  let seq = 0;
  const waiting = new Map<number, () => void>();
  let events: Json[] = [];
  let complete: (() => void) | undefined;
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id) { waiting.get(m.id)?.(); waiting.delete(m.id); }
    else if (m.method === 'Tracing.dataCollected') events.push(...m.params.value);
    else if (m.method === 'Tracing.tracingComplete') complete?.();
  };
  const send = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<void>((ok) => { const id = ++seq; waiting.set(id, ok); ws.send(JSON.stringify({ id, method, params })); });
  const CATS = ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'toplevel', 'blink', 'cc'];
  return {
    start: async () => { events = []; await send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: CATS, excludedCategories: ['*'] } }); },
    /** Milisegundos del hilo principal del renderer por fase del ciclo de vida. */
    stop: async (): Promise<Record<string, number>> => {
      const done = new Promise<void>((r) => { complete = r; });
      await send('Tracing.end');
      await done;
      const names = new Map<string, string>();
      for (const e of events) if (e.ph === 'M' && e.name === 'thread_name') names.set(`${e.pid}:${e.tid}`, e.args.name);
      const PHASES: Record<string, string> = {
        FunctionCall: 'script', EventDispatch: 'script', FireAnimationFrame: 'script', TimerFire: 'script', RunMicrotasks: 'script',
        UpdateLayoutTree: 'style', Layout: 'layout', PrePaint: 'prePaint', Paint: 'paint', Layerize: 'layerize',
        'PaintArtifactCompositor::Update': 'layerize', HitTest: 'hitTest', Commit: 'commit', MinorGC: 'gc', MajorGC: 'gc',
      };
      const out: Record<string, number> = {};
      for (const e of events) {
        if (e.ph !== 'X' || typeof e.dur !== 'number') continue;
        if (!names.get(`${e.pid}:${e.tid}`)?.startsWith('CrRendererMain')) continue;
        const phase = PHASES[e.name as string];
        if (phase) out[phase] = (out[phase] ?? 0) + e.dur / 1000;
      }
      return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, Math.round(v * 10) / 10]));
    },
    close: () => ws.close(),
  };
}

const metrics = async (page: Page) => Object.fromEntries(((await page.send('Performance.getMetrics')).metrics as { name: string; value: number }[]).map((m) => [m.name, m.value]));
const twoFrames = `new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))`;

const session = await startSession({ docs: { benchmark: doc }, distDir: arg('dist') });
const report: Record<string, unknown> = {
  fixture: fixtureName, nodes, dev, targetZoom, runtime: session.runtime, date: new Date().toISOString(),
};
const results: Record<string, Result> = {};
let vite: { close(): Promise<void> } | undefined;
let trace: Awaited<ReturnType<typeof tracer>> = null;
try {
  const { page } = session;
  if (dev) {
    const { createServer } = await import('vite');
    process.env.JAV_PORT = String(session.port);
    const server = await createServer({ configFile: join(ROOT, 'vite.config.ts'), server: { port: devPort, strictPort: true, host: 'localhost' }, logLevel: 'error' });
    await server.listen();
    vite = server;
    const t0 = Date.now();
    await page.send('Page.navigate', { url: `http://localhost:${devPort}/?view=editor` });
    await until(() => page.evaluate(`(() => { const w = document.querySelector('[data-jav-world]'); return w && w.children.length > 0 && document.querySelector('[role="treeitem"]') ? 1 : null; })()`), 240_000, 25);
    report.loadMs = Date.now() - t0;
  } else {
    const css = arg('css');
    report.css = css ?? null;
    report.loadMs = Math.round(await session.open(css
      ? `document.addEventListener('DOMContentLoaded',()=>{const s=document.createElement('style');s.textContent=${JSON.stringify(css)};document.head.appendChild(s)});`
      : undefined));
  }
  await until(() => page.evaluate(`!document.querySelector('[data-jav-icon-pending]') && document.fonts.status === 'loaded'`));
  await sleep(1500);
  if (!geometry) trace = await tracer(session.debugPort);

  const vp = await page.evaluate<{ x: number; y: number; w: number; h: number }>(`(()=>{const r=document.querySelector('[data-jav-world]').parentElement.getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height}})()`);
  const cx = vp.x + vp.w / 2, cy = vp.y + vp.h / 2;
  const mouse = (type: string, x: number, y: number, extra: Record<string, unknown> = {}) =>
    page.send('Input.dispatchMouseEvent', { type, x, y, button: 'none', ...extra });
  const zoomNow = () => page.evaluate<number>(`new DOMMatrix(document.querySelector('[data-jav-world]').style.transform).a`);
  const mounted = () => page.evaluate<{ roots: number; nodes: number }>(`(()=>{const w=document.querySelector('[data-jav-world]');return {roots:w.children.length,nodes:w.querySelectorAll('[data-jav-id]').length}})()`);

  // Zoom de trabajo con ctrl+rueda, como una persona.
  for (let i = 0; i < 80 && (await zoomNow()) < targetZoom; i++) {
    await mouse('mouseWheel', cx, cy, { deltaX: 0, deltaY: -40, modifiers: 2 });
    await sleep(20);
  }
  await sleep(800);
  report.zoom = await zoomNow();
  report.mountedAtStart = await mounted();

  async function scenario(name: string, run: () => Promise<Record<string, unknown> | void>) {
    if (only && !only.includes(name)) return;
    await page.evaluate(twoFrames);
    if (geometry) {
      report.geometry = await measureGeometry(page, async () => {
        await run();
        await page.evaluate(twoFrames);
      });
      return;
    }
    await page.evaluate(`(()=>{window.__f=[];let last=performance.now();window.__on=true;const t=()=>{const n=performance.now();window.__f.push(n-last);last=n;if(window.__on)requestAnimationFrame(t)};requestAnimationFrame(t)})()`);
    await trace?.start();
    const profile = (arg('profile') ?? '').split(',').includes(name);
    if (profile) {
      await page.send('Profiler.enable');
      await page.send('Profiler.setSamplingInterval', { interval: 200 });
      await page.send('Profiler.start');
    }
    const before = await metrics(page);
    const t0 = Date.now();
    const extra = await run();
    let hot: string[] | undefined;
    if (profile) {
      const { profile: p } = await page.send('Profiler.stop');
      const self = new Map<string, number>();
      const nodesById = new Map<number, Json>(p.nodes.map((n: Json) => [n.id, n]));
      (p.samples as number[]).forEach((id, i) => {
        const f = nodesById.get(id).callFrame;
        const key = `${f.functionName || '(anónima)'} ${String(f.url).replace(/^.*\/(src|assets)\//, '$1/').replace(/\?.*$/, '')}:${f.lineNumber + 1}`;
        self.set(key, (self.get(key) ?? 0) + (p.timeDeltas[i] ?? 0) / 1000);
      });
      hot = [...self].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => `${v.toFixed(1)} ms ${k}`);
      // Tiempo total (no propio) por archivo del editor: dice qué componente o módulo arrastra el coste.
      const total = new Map<string, number>();
      const parent = new Map<number, number>();
      for (const n of p.nodes as Json[]) for (const c of n.children ?? []) parent.set(c, n.id);
      (p.samples as number[]).forEach((id, i) => {
        const files = new Set<string>();
        for (let at: number | undefined = id; at !== undefined; at = parent.get(at)) {
          const url = String(nodesById.get(at).callFrame.url);
          const m = /\/(src\/[^?]+|features\/[^?]+|state\/[^?]+|lib\/[^?]+|app\/[^?]+|ui\/[^?]+|services\/[^?]+)/.exec(url);
          if (m) files.add(m[1]!);
        }
        for (const f of files) total.set(f, (total.get(f) ?? 0) + (p.timeDeltas[i] ?? 0) / 1000);
      });
      hot.push('— total por archivo —', ...[...total].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => `${v.toFixed(1)} ms ${k}`));
    }
    await page.evaluate(twoFrames);
    const wallMs = Date.now() - t0;
    const after = await metrics(page);
    const mainThread = (await trace?.stop()) ?? {};
    const frames = (await page.evaluate<number[]>(`(()=>{window.__on=false;return window.__f})()`)).slice(1);
    const sorted = [...frames].sort((a, b) => a - b);
    const q = (p: number) => sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]! * 10) / 10 : null;
    const ms = (key: string) => Math.round((after[key]! - before[key]!) * 10000) / 10;
    const cpu = { taskMs: ms('TaskDuration'), scriptMs: ms('ScriptDuration'), styleMs: ms('RecalcStyleDuration'), layoutMs: ms('LayoutDuration') };
    const result: Result = {
      wallMs, cpu, mainThread,
      frame: { frames: frames.length, p50: q(0.5), p95: q(0.95), max: q(1), over33: frames.filter((f) => f > 33.4).length },
      taskPerFrameMs: frames.length ? Math.round(cpu.taskMs / frames.length * 100) / 100 : 0,
      ...(extra ? { extra } : {}),
      ...(hot ? { hot } : {}),
    };
    results[name] = result;
    process.stderr.write(`${name}: ${cpu.taskMs} ms CPU, ${result.taskPerFrameMs} ms/frame, ${result.frame.over33} frames >33 ms ${JSON.stringify(mainThread)}\n`);
    await sleep(400);
  }

  await scenario('pan', async () => {
    for (let i = 0; i < 90; i++) { await mouse('mouseWheel', cx, cy, { deltaX: i < 45 ? 14 : -14, deltaY: i < 45 ? 9 : -9 }); await sleep(12); }
  });
  await scenario('zoom', async () => {
    for (let i = 0; i < 60; i++) { await mouse('mouseWheel', cx, cy, { deltaX: 0, deltaY: i < 30 ? -6 : 6, modifiers: 2 }); await sleep(12); }
  });
  await scenario('hover', async () => {
    for (let i = 0; i < 120; i++) { await mouse('mouseMoved', vp.x + 80 + (vp.w - 160) * (i / 120), vp.y + 120 + (vp.h - 240) * ((i * 7 % 120) / 120)); await sleep(8); }
  });

  // Una tarjeta visible dentro de una fila de auto layout: clic y arrastre = reordenar.
  const card = await page.evaluate<{ x: number; y: number; id: string } | null>(`(()=>{const vp=document.querySelector('[data-jav-world]').parentElement.getBoundingClientRect();for(const el of document.querySelectorAll('[data-jav-world] [data-jav-id]')){const id=el.getAttribute('data-jav-id');if(!/^(card|container)-/.test(id))continue;const r=el.getBoundingClientRect();const x=r.left+Math.min(10,r.width/2),y=r.top+Math.min(10,r.height/2);if(x>vp.left+100&&x<vp.right-260&&y>vp.top+100&&y<vp.bottom-200&&document.elementFromPoint(x,y)?.closest('[data-jav-id]'))return {x,y,id}}return null})()`);
  report.dragTarget = card?.id ?? null;
  if (card) {
    await scenario('select', async () => {
      await mouse('mousePressed', card.x, card.y, { button: 'left', clickCount: 1, buttons: 1 });
      await mouse('mouseReleased', card.x, card.y, { button: 'left', clickCount: 1 });
      await sleep(300);
    });
    await scenario('drag', async () => {
      await mouse('mousePressed', card.x, card.y, { button: 'left', clickCount: 1, buttons: 1 });
      for (let i = 1; i <= 90; i++) { await mouse('mouseMoved', card.x + i * 3, card.y + i * 0.5, { button: 'left', buttons: 1 }); await sleep(10); }
      // Escape cancela: el documento no cambia entre ejecuciones.
      await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await mouse('mouseReleased', card.x + 270, card.y + 45, { button: 'left', clickCount: 1 });
      await sleep(400);
      return { movesPerGesture: 90 };
    });
  }

  // Lotes desde fuera (como un agente): reflow de texto y solo color. Mide el coste del cliente por commit.
  const textId = await page.evaluate<string | null>(`(()=>{const vp=document.querySelector('[data-jav-world]').parentElement.getBoundingClientRect();for(const el of document.querySelectorAll('[data-jav-world] [data-jav-type="text"]')){const r=el.getBoundingClientRect();if(r.width>120&&r.left>vp.left&&r.top>vp.top+50&&r.bottom<vp.bottom)return el.getAttribute('data-jav-id')}return null})()`);
  report.commitTarget = textId;
  if (geometry && !textId) throw new Error('Falta un texto visible para medir commit-text');
  if (textId) {
    const rectReads = `window.__rr=0;if(!window.__rrOn){window.__rrOn=1;const o=Element.prototype.getBoundingClientRect;Element.prototype.getBoundingClientRect=function(){window.__rr++;return o.call(this)}}`;
    for (const [name, props] of [
      ['commit-text', (i: number) => ({ text: i % 2 ? 'Corto' : 'Texto sintético mucho más largo que antes para cambiar el número de líneas y el alto de toda la página.' })],
      ['commit-color', (i: number) => ({ color: i % 2 ? '#111111' : '#222222' })],
    ] as const) {
      await scenario(name, async () => {
        if (!geometry) await page.evaluate(rectReads);
        const server: number[] = [];
        for (let i = 0; i < 20; i++) {
          const t0 = performance.now();
          const update = props(i);
          await session.rpc('batch', { ops: [{ op: 'update', id: textId, props: update }] });
          server.push(performance.now() - t0);
          if (geometry && 'text' in update) {
            const selector = `'[data-jav-world] [data-jav-id="' + CSS.escape(${JSON.stringify(textId)}) + '"]'`;
            await until(() => page.evaluate(`document.querySelector(${selector})?.textContent === ${JSON.stringify(update.text)}`), 5000, 5);
          }
          await page.evaluate(twoFrames);
        }
        if (geometry) return;
        server.sort((a, b) => a - b);
        return { commits: 20, rpcMedianMs: Math.round(server[10]! * 10) / 10, rectReadsPerCommit: Math.round((await page.evaluate<number>('window.__rr')) / 20) };
      });
    }
  }

  // ¿Desmonta el culling? Se aleja la cámara muchas pantallas sin cambiar el zoom.
  if (!only || only.includes('culling')) {
    for (let i = 0; i < 60; i++) await mouse('mouseWheel', cx, cy, { deltaX: 0, deltaY: -600 });
    await sleep(1500);
    report.cullingAfterPanAway = await page.evaluate(`(()=>{const w=document.querySelector('[data-jav-world]');const vp=w.parentElement.getBoundingClientRect();let visible=0;for(const r of w.children){const b=r.getBoundingClientRect();if(b.right>vp.left&&b.left<vp.right&&b.bottom>vp.top&&b.top<vp.bottom)visible++}return {mountedRoots:w.children.length,visibleRoots:visible,mountedNodes:w.querySelectorAll('[data-jav-id]').length}})()`);
  }
  report.heapMB = await page.evaluate(`performance.memory ? Math.round(performance.memory.usedJSHeapSize/1048576) : null`);
  assert.deepEqual(page.errors, [], 'el editor no debe lanzar errores de JavaScript');
} finally {
  trace?.close();
  await vite?.close().catch(() => {});
  await session.close();
}

// Presupuestos del plan (sección 3). Hoy fallan: son el objetivo, no la línea base.
const commitClient = (name: string) => results[name] ? results[name]!.cpu.taskMs / 20 : null;
const budgets = [
  { name: 'pan: hilo principal por frame ≤ 4 ms', value: results.pan?.taskPerFrameMs ?? null, max: 4 },
  { name: 'zoom: frames > 33 ms ≤ 5', value: results.zoom?.frame.over33 ?? null, max: 5 },
  { name: 'drag: JS por movimiento ≤ 1,5 ms', value: results.drag ? Math.round(results.drag.cpu.scriptMs / 90 * 100) / 100 : null, max: 1.5 },
  { name: 'commit (texto): hilo principal del cliente ≤ 16 ms', value: commitClient('commit-text'), max: 16 },
  { name: 'commit (color): hilo principal del cliente ≤ 16 ms', value: commitClient('commit-color'), max: 16 },
].map((b) => ({ ...b, value: b.value === null ? null : Math.round(b.value * 100) / 100, ok: b.value === null ? null : b.value <= b.max }));
if (!geometry) {
  report.results = results;
  report.budgets = budgets;
  for (const b of budgets) process.stderr.write(`${b.ok === null ? '·' : b.ok ? '✓' : '✗'} ${b.name}: ${b.value ?? 'sin dato'}\n`);
}
if (arg('out')) await writeFile(resolve(arg('out')!), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
if (flag('enforce') && budgets.some((b) => b.ok === false)) process.exit(1);
process.exit(0);
