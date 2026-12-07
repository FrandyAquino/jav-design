/**
 * Spike LOD (docs/perf/ULTRAREVIEW.md · §6): fidelidad de píxeles del mapa de bits frente al DOM e invalidación por
 * edición, sobre la app EMPAQUETADA con documentos aislados. Solo herramientas de desarrollo; rama descartable.
 *
 *   npx tsx scripts/perf/lod-spike.ts [--nodes 10000] [--app <ejecutable>] [--out <dir>] [--zooms fit,0.12] [--skip-invalidation]
 *
 * Fidelidad: misma cámara con `jav.lod` encendido (tras rasterizar) y apagado (DOM), captura del viewport y
 * comparación por píxeles decodificados (exactos y con tolerancia 32/255). Invalidación: 10 lotes remotos sobre una
 * tarjeta cubierta; frame del `doc:delta` (mensaje → final del frame) y tiempo hasta que su mapa de bits vuelve.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ROOT, sleep, startSession, until, type Session } from "../benchmark/harness.ts";
import { sizedDoc } from "./fixtures.ts";

// CDP y resultados del navegador: JSON externo sin tipar.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const argv = process.argv.slice(2);
const arg = (name: string) => { const i = argv.indexOf(`--${name}`); return i < 0 ? undefined : argv[i + 1]; };
const NODES = Number(arg("nodes") ?? 10_000);
const ZOOMS = (arg("zooms") ?? "fit,0.12").split(",");
const OUT = resolve(arg("out") ?? join(ROOT, ".factory/perf/lod-spike", `${NODES}-${new Date().toISOString().replace(/[:.]/g, "-")}`));
process.env.JAV_BENCH_DESKTOP = resolve(arg("app") ?? join(ROOT, "release/mac-arm64/Jav Design.app/Contents/MacOS/Jav Design"));
mkdirSync(OUT, { recursive: true });
const log = (m: string) => process.stderr.write(`[lod-spike] ${m}\n`);
const r1 = (v: number) => Math.round(v * 10) / 10;

/** Tiempo de los `doc:delta`: del mensaje al final del frame siguiente (rAF + tarea). */
const TIMING = String.raw`(() => {
  const T = window.__lodT = { msgs: [] };
  const post = (fn) => { const c = new MessageChannel(); c.port1.onmessage = () => fn(performance.now()); c.port2.postMessage(0); };
  const Native = window.WebSocket;
  window.WebSocket = class extends Native {
    constructor(...a) {
      super(...a);
      const add = this.addEventListener.bind(this);
      const wrap = (fn) => (ev) => {
        const s = typeof ev.data === "string" ? ev.data : "";
        const t0 = performance.now(); fn.call(this, ev); const t1 = performance.now();
        if (s.startsWith('{"type":"doc:delta')) { const rec = { at: t0, sync: t1 - t0, frame: null }; T.msgs.push(rec); requestAnimationFrame(() => post((t) => { rec.frame = t - t0; })); }
      };
      this.addEventListener = (type, fn, opts) => add(type, type === "message" ? wrap(fn) : fn, opts);
      let handler = null;
      Object.defineProperty(this, "onmessage", { get: () => handler, set: (fn) => { handler = fn; } });
      add("message", wrap((ev) => handler?.call(this, ev)));
    }
  };
})();`;

const { doc } = sizedDoc(NODES);
const pageId = doc.pages[0]!.id;
const cameraKey = `jav.camera.benchmark.${pageId}`;

async function openWith(s: Session, lod: "on" | "off", camera: Json | null) {
  const pre = `try{${lod === "off" ? `localStorage.setItem("jav.lod","off")` : `localStorage.removeItem("jav.lod")`};${camera ? `localStorage.setItem(${JSON.stringify(cameraKey)},${JSON.stringify(JSON.stringify(camera))})` : ""}}catch{};`;
  const t = Date.now();
  await s.open(pre + TIMING);
  log(`abierto (${lod}) en ${Date.now() - t} ms`);
  await until(() => s.page.evaluate(`(()=>{const w=document.querySelector('[data-jav-world]');return !!w&&!!document.querySelector('[role="treeitem"]')})()`), 300_000, 50);
  await until(() => s.page.evaluate(`!document.querySelector('[data-jav-icon-pending]') && document.fonts.status === 'loaded'`), 60_000).catch(async (e) => {
    log(`estado: ${JSON.stringify(await s.page.evaluate(`({pending:document.querySelectorAll('[data-jav-icon-pending]').length,fonts:document.fonts.status,world:document.querySelector('[data-jav-world]')?.children.length,lod:window.__javLod??null})`))}`);
    throw e;
  });
  await sleep(1500);
  if (lod === "on") await until(() => s.page.evaluate(`window.__javLod?.ready === true`), 300_000, 50).catch(() => log("aviso: el LOD no terminó (¿zoom por encima del umbral?)"));
  await sleep(800);
}

const viewportClip = (s: Session) => s.page.evaluate<Json>(`(()=>{const r=document.querySelector('[data-jav-world]').parentElement.getBoundingClientRect();
  return {x:Math.round(r.left)+60,y:Math.round(r.top)+60,width:Math.round(r.width)-120,height:Math.round(r.height)-120,scale:1}})()`);

async function capture(s: Session, clip: Json, name: string, hideLabels = false) {
  await s.page.evaluate(`(()=>{let st=document.getElementById('lod-spike-labels');if(!st){st=document.createElement('style');st.id='lod-spike-labels';document.head.appendChild(st)}st.textContent=${hideLabels} ? '[data-jav-label]{visibility:hidden!important}' : ''})()`);
  // Sin overlays de selección/hover: el puntero lejos del lienzo.
  await s.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
  await sleep(200);
  const r = await s.page.send("Page.captureScreenshot", { format: "png", clip });
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.data, "base64"));
  return r.data as string;
}

const compare = (s: Session, a: string, b: string) => s.page.evaluate<Json>(`(async () => {
  const load = async (d) => { const img = new Image(); img.src = 'data:image/png;base64,' + d; await img.decode(); return img; };
  const [ia, ib] = await Promise.all([load(${JSON.stringify(a)}), load(${JSON.stringify(b)})]);
  const px = (img) => { const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
  const pa = px(ia), pb = px(ib);
  let any = 0, over32 = 0, maxDelta = 0, sum = 0;
  const n = Math.min(pa.length, pb.length) / 4;
  for (let i = 0; i < n * 4; i += 4) {
    const d = Math.max(Math.abs(pa[i]-pb[i]), Math.abs(pa[i+1]-pb[i+1]), Math.abs(pa[i+2]-pb[i+2]));
    if (d) any++; if (d > 32) over32++; sum += d; maxDelta = Math.max(maxDelta, d);
  }
  return { w: ia.naturalWidth, h: ia.naturalHeight, sameSize: pa.length === pb.length, pixels: n, anyPct: 100 * any / n, over32Pct: 100 * over32 / n, meanDelta: sum / n, maxDelta };
})()`, 120_000);

const report: Json = { nodes: NODES, fidelity: {}, invalidation: {} };
let fitCamera: Json = null;
const errors: string[] = [];
/** Una sesión (app nueva) por apertura: una segunda navegación en la misma app se queda colgada. */
async function withSession<T>(fn: (s: Session) => Promise<T>): Promise<T> {
  const s = await startSession({ docs: { benchmark: doc } });
  try {
    // Como fit-parity: navegar antes de que Inicio cargue deja la navegación colgada.
    await until(() => s.page.evaluate(`document.readyState === 'complete'`), 60_000, 50);
    await sleep(1000);
    const out = await fn(s);
    errors.push(...s.page.errors.slice(0, 5).map(String));
    return out;
  } finally {
    await s.close();
  }
}
const cameraOf = (s: Session) => s.page.evaluate<Json>(`(()=>{const m=new DOMMatrix(document.querySelector('[data-jav-world]').style.transform);return {x:m.e,y:m.f,zoom:m.a}})()`);

for (const z of ZOOMS) {
  // Cámara: «fit» = la que el editor elige al abrir (se lee de la apertura con LOD y se reutiliza sin él).
  const camera: Json = z === "fit" ? null : { x: 40, y: 40, zoom: Number(z) };
  const on = await withSession(async (s) => {
    await openWith(s, "on", camera);
    const cam = await cameraOf(s);
    const clip = await viewportClip(s);
    return { cam, clip, lod: await s.page.evaluate<Json>(`window.__javLod ?? null`), mounted: await s.page.evaluate<number>(`document.querySelector('[data-jav-world]').children.length`),
      labels: await s.page.evaluate<number>(`document.querySelectorAll('[data-jav-label]').length`), png: await capture(s, clip, `${z}-lod`), bare: await capture(s, clip, `${z}-lod-sin-etiquetas`, true) };
  });
  if (z === "fit") fitCamera = on.cam;
  const off = await withSession(async (s) => {
    await openWith(s, "off", on.cam);
    const cam = await cameraOf(s);
    const png = await capture(s, on.clip, `${z}-dom`);
    const bare = await capture(s, on.clip, `${z}-dom-sin-etiquetas`, true);
    return { cam, mounted: await s.page.evaluate<number>(`document.querySelector('[data-jav-world]').children.length`), labels: await s.page.evaluate<number>(`document.querySelectorAll('[data-jav-label]').length`),
      diff: await compare(s, on.png, png), content: await compare(s, on.bare, bare) };
  });
  const round = (d: Json) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, typeof v === "number" ? r1((v as number) * 1000) / 1000 : v]));
  report.fidelity[z] = { camera: on.cam, cameraOff: off.cam, mountedRootsWithLod: on.mounted, mountedRootsDom: off.mounted, labelsWithLod: on.labels, labelsDom: off.labels, lod: on.lod,
    withLabels: round(off.diff), contentOnly: round(off.content) };
  log(`fidelidad ${z} (zoom ${r1(on.cam.zoom * 1000) / 1000}): ${JSON.stringify(report.fidelity[z]).slice(0, 400)}`);
}

// Invalidación por edición con el LOD activo (encajado) frente a DOM (LOD apagado), misma cámara.
for (const mode of argv.includes("--skip-invalidation") ? [] : (["on", "off"] as const)) {
  report.invalidation[mode] = await withSession(async (s) => {
    await openWith(s, mode, fitCamera);
    const frames: number[] = [], syncs: number[] = [], back: number[] = [];
    for (let i = 0; i < 10; i++) {
      const before = await s.page.evaluate<number>(`window.__lodT.msgs.length`);
      const t0 = await s.page.evaluate<number>(`performance.now()`);
      await s.rpc("batch", { ops: [{ op: "update", id: "c0-body", props: { text: i % 2 ? "Corto" : "Texto largo para reflujo de varias líneas en el párrafo." } }] });
      const rec = await until(() => s.page.evaluate<Json>(`(()=>{const m=window.__lodT.msgs[${before}];return m&&m.frame!==null?m:null})()`), 10_000, 5);
      frames.push(rec.frame); syncs.push(rec.sync);
      if (mode === "on") {
        // Vuelve a estar cubierta (su mapa de bits nuevo) y desmontada.
        const t = await until(() => s.page.evaluate<number | null>(`(()=>{const l=window.__javLod;return l&&l.ready&&l.lastBatchAt>${t0}&&!document.querySelector('[data-jav-world] > [data-jav-id="c0-card"]')?performance.now():null})()`), 20_000, 10).catch(() => null);
        back.push(t === null ? NaN : t - rec.at);
      }
      await sleep(400);
    }
    const st = (v: number[]) => { const x = [...v].filter(Number.isFinite).sort((a, b) => a - b); return { n: x.length, p50: r1(x[Math.floor((x.length - 1) / 2)] ?? NaN), max: r1(x.at(-1) ?? NaN) }; };
    return { deltaFrame: st(frames), deltaSync: st(syncs), ...(mode === "on" ? { bitmapBack: st(back) } : {}) };
  });
  log(`invalidación ${mode}: ${JSON.stringify(report.invalidation[mode])}`);
}
report.errors = errors;
writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
log(`listo: ${join(OUT, "report.json")}`);
