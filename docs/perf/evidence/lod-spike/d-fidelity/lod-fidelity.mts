/**
 * Medida del spike LOD (scratch, fuera del repo): fidelidad en pantalla con LOD frente a DOM a zoom alejado y
 * coste de confirmar una edición con LOD. Servidor/documentos/Chrome aislados (scripts/benchmark/harness.ts).
 *   npx tsx <este archivo> --dist <dir> --out <report.json> [--shots <dir>]
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { benchmarkDocument } from "/Users/frandyaquino/jav-design/scripts/benchmark/fixtures.ts";
import { casesDocument } from "/Users/frandyaquino/jav-design/scripts/benchmark/qaFixtures.ts";
import { sleep, startSession, until, type Session } from "/Users/frandyaquino/jav-design/scripts/benchmark/harness.ts";

const arg = (n: string) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const distDir = resolve(arg("dist")!);
const outFile = resolve(arg("out")!);
const shotsDir = arg("shots") ? resolve(arg("shots")!) : undefined;
if (shotsDir) await mkdir(shotsDir, { recursive: true });

const init = (docId: string, camera: { x: number; y: number; zoom: number }, lod: boolean) => `try{
  ${lod ? `localStorage.removeItem("jav.lod")` : `localStorage.setItem("jav.lod","off")`};
  localStorage.setItem(${JSON.stringify(`jav.camera.${docId}.page-1`)}, ${JSON.stringify(JSON.stringify(camera))});
}catch{}`;

const viewportRect = (s: Session) => s.page.evaluate<{ x: number; y: number; width: number; height: number }>(`(() => {
  const r = document.querySelector('[data-jav-world]').parentElement.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height }; })()`);

const settle = async (s: Session, lod: boolean) => {
  await s.page.evaluate(`document.fonts.ready`);
  await until(() => s.page.evaluate(`!document.querySelector('[data-jav-icon-pending]') && document.fonts.status === 'loaded'`), 120_000);
  await sleep(1200);
  if (lod) await until(() => s.page.evaluate(`window.__javLod?.ready ? true : null`), 300_000, 50);
  await sleep(600);
  await s.page.evaluate(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
};

interface Capture { png: string; lod: unknown; mounted: unknown; readyMs: number; edit?: unknown }

async function capture(name: string, docId: string, doc: ReturnType<typeof benchmarkDocument>, camera: { x: number; y: number; zoom: number }, lod: boolean, editId?: string): Promise<Capture> {
  const s = await startSession({ docs: { [docId]: doc }, distDir, width: 1440, height: 900 });
  try {
    const t0 = performance.now();
    await s.open(init(docId, camera, lod));
    await settle(s, lod);
    const readyMs = performance.now() - t0;
    await s.page.evaluate(`(() => { const st = document.createElement('style'); st.textContent = '[data-jav-label-layer]{visibility:hidden!important}'; document.head.appendChild(st); })()`);
    await s.page.evaluate(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
    const clip = await viewportRect(s);
    const shot = await s.page.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 } });
    const png = shot.data as string;
    if (shotsDir) await writeFile(join(shotsDir, `${name}-${lod ? "lod" : "dom"}-nolabels.png`), Buffer.from(png, "base64"));
    const info = await s.page.evaluate(`({ lod: window.__javLod ?? null, layer: !!document.querySelector('[data-jav-lod]'),
      tiles: document.querySelectorAll('[data-jav-lod] canvas').length,
      roots: document.querySelector('[data-jav-world]').children.length, nodes: document.querySelectorAll('[data-jav-world] [data-jav-id]').length,
      zoom: new DOMMatrix(document.querySelector('[data-jav-world]').style.transform).a, dpr: devicePixelRatio })`);
    let edit: unknown;
    if (editId) {
      // Confirmar una edición de una raíz en vista: frames (rAF) durante 2 s desde el RPC.
      await s.page.evaluate(`(() => { window.__edit = []; const f = (t) => { window.__edit.push(t); if (window.__edit.length < 400) requestAnimationFrame(f); }; requestAnimationFrame(f); })()`);
      const tRpc = await s.page.evaluate<number>(`performance.now()`);
      await s.rpc("batch", { ops: [{ op: "update", id: editId, props: { fill: "#e11d48" } }] });
      await sleep(2000);
      edit = await s.page.evaluate(`(() => { const t = window.__edit.filter(x => x >= ${tRpc}); const g = t.slice(1).map((x, i) => x - t[i]);
        g.sort((a, b) => a - b); const q = (p) => g.length ? Math.round(g[Math.min(g.length - 1, Math.floor(p * g.length))] * 10) / 10 : null;
        return { frames: t.length, p50: q(0.5), p95: q(0.95), max: q(1), over16: g.filter(x => x > 16.7).length, over33: g.filter(x => x > 33.4).length,
          lodAfter: window.__javLod ?? null }; })()`);
    }
    return { png, lod: info, mounted: null, readyMs: Math.round(readyMs), edit };
  } finally {
    await s.close();
  }
}

/** Comparación de píxeles en un Chrome aparte (mismo decodificador). Distinto = cualquier canal; visible = Δ > 16. */
async function compare(a: string, b: string) {
  const s = await startSession({ docs: { x: benchmarkDocument(100) }, distDir, width: 800, height: 600 });
  try {
    await s.open();
    return await s.page.evaluate(`(async () => {
      const load = async (d) => { const img = new Image(); img.src = 'data:image/png;base64,' + d; await img.decode(); return img; };
      const [ia, ib] = await Promise.all([load(${JSON.stringify(a)}), load(${JSON.stringify(b)})]);
      const px = (img) => { const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
        const g = c.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
      const pa = px(ia), pb = px(ib); let diff = 0, visible = 0, maxDelta = 0, sum = 0;
      if (pa.length === pb.length) for (let i = 0; i < pa.length; i += 4) {
        const d = Math.max(Math.abs(pa[i]-pb[i]), Math.abs(pa[i+1]-pb[i+1]), Math.abs(pa[i+2]-pb[i+2]), Math.abs(pa[i+3]-pb[i+3]));
        if (d) { diff++; sum += d; maxDelta = Math.max(maxDelta, d); } if (d > 16) visible++;
      }
      const total = pa.length / 4;
      return { w: ia.naturalWidth, h: ia.naturalHeight, same: ia.naturalWidth === ib.naturalWidth && ia.naturalHeight === ib.naturalHeight,
        diffPct: Math.round(diff / total * 1e4) / 100, visiblePct: Math.round(visible / total * 1e4) / 100, maxDelta, meanDelta: diff ? Math.round(sum / diff * 10) / 10 : 0 };
    })()`, 120_000);
  } finally {
    await s.close();
  }
}

const report: Record<string, unknown> = {};
const cases: { name: string; docId: string; doc: ReturnType<typeof benchmarkDocument>; camera: { x: number; y: number; zoom: number }; edit?: string }[] = [
  { name: "bench10k-z0.1", docId: "b10k", doc: benchmarkDocument(10_000), camera: { x: 40, y: 20, zoom: 0.1 }, edit: "frame-500" },
  { name: "bench10k-z0.05", docId: "b10k", doc: benchmarkDocument(10_000), camera: { x: 40, y: 20, zoom: 0.05 } },
  { name: "cases-z0.1", docId: "qa", doc: casesDocument(), camera: { x: 40, y: 20, zoom: 0.1 } },
];
for (const c of cases) {
  const dom = await capture(c.name, c.docId, c.doc, c.camera, false, c.edit);
  const lod = await capture(c.name, c.docId, c.doc, c.camera, true, c.edit);
  const diff = await compare(dom.png, lod.png);
  report[c.name] = { diff, dom: { info: dom.lod, readyMs: dom.readyMs, edit: dom.edit }, lod: { info: lod.lod, readyMs: lod.readyMs, edit: lod.edit } };
  process.stderr.write(`${c.name}: ${JSON.stringify(report[c.name])}\n`);
}
await writeFile(outFile, JSON.stringify(report, null, 2));
