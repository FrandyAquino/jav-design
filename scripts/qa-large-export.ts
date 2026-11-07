/**
 * QA headless de la exportación de página grande (Sprint 7): la captura por tramos de `screenshot.ts`.
 * Servidor, documentos y Chrome aislados (scripts/benchmark/harness.ts); nada toca documentos reales.
 *
 *   npx vite build --outDir <abs> && npx tsx scripts/qa-large-export.ts --dist <abs> [--baseline <abs>] [--out r.json] [--skip-50k]
 *
 * 1. Escena rica (`richExportDocument`): página entera a 0,5/1/1,25× (PNG, JPEG, WebP) y un nodo con contexto a 1/2×,
 *    con el tope normal (una sola pasada, el camino de siempre) y con el tope bajado a 40 elementos (muchos tramos):
 *    tramos ≈ una pasada con tolerancia medida. Con `--baseline`, una pasada = editor anterior, píxel a píxel.
 * 2. 50k (`benchmarkDocument(50000)`, hash fijado): página en PNG, JPEG, WebP y PDF con el culling encendido; cada
 *    imagen se decodifica y se comprueba que la primera, una del medio y la última raíz pintan su color en su sitio.
 * Un fallo de captura es un fallo del QA (exit 1).
 */
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { benchmarkDocument, fixtureHash, ROOT_GAP, ROOT_SIZE } from "./benchmark/fixtures.ts";
import { richExportDocument } from "./benchmark/qaFixtures.ts";
import { blankDocument } from "../src/core/library/starter.ts";
import { ROOT, sleep, startSession, type Session } from "./benchmark/harness.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const distDir = resolve(arg("dist") ?? join(ROOT, "dist"));
const baselineDir = arg("baseline") ? resolve(arg("baseline")!) : undefined;
const out = arg("out");
const skip50k = process.argv.includes("--skip-50k");
const HASH_50K = "08894ad3af2c89652fd1ad48f30b1c14fdb7f918d1e187948a256470379fd80b";

const results: { name: string; ok: boolean; detail?: unknown }[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  results.push({ name, ok, ...(detail === undefined ? {} : { detail }) });
  process.stderr.write(`${ok ? "✔" : "✖"} ${name}${detail === undefined ? "" : ` — ${JSON.stringify(detail).slice(0, 600)}`}\n`);
}

const init = (docId: string, virtualize: "on" | "off") => `
  try {
    localStorage.setItem("jav.virtualize", ${JSON.stringify(virtualize)});
    localStorage.setItem(${JSON.stringify(`jav.camera.${docId}.page-1`)}, ${JSON.stringify(JSON.stringify({ x: 0, y: 0, zoom: 1 }))});
  } catch {}
`;

const setBudget = (s: Session, budget: number | null) =>
  s.page.evaluate(budget === null ? `localStorage.removeItem("jav.captureLayerBudget")` : `localStorage.setItem("jav.captureLayerBudget", "${budget}")`);

/** Píxeles decodificados de dos imágenes (base64): tamaño, nº de píxeles distintos y mayor diferencia por canal. */
const comparePixels = (s: Session, a: string, b: string, mime: string) =>
  s.page.evaluate<{ wa: number; ha: number; wb: number; hb: number; diff: number; maxDelta: number }>(`(async () => {
    const load = async (d) => { const img = new Image(); img.src = 'data:${mime};base64,' + d; await img.decode(); return img; };
    const [ia, ib] = await Promise.all([load(${JSON.stringify(a)}), load(${JSON.stringify(b)})]);
    const px = (img) => { const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
    const pa = px(ia), pb = px(ib);
    let diff = 0, maxDelta = 0;
    if (pa.length === pb.length) for (let i = 0; i < pa.length; i += 4) {
      const d = Math.max(Math.abs(pa[i]-pb[i]), Math.abs(pa[i+1]-pb[i+1]), Math.abs(pa[i+2]-pb[i+2]), Math.abs(pa[i+3]-pb[i+3]));
      if (d) { diff++; maxDelta = Math.max(maxDelta, d); }
    } else diff = -1;
    return { wa: ia.naturalWidth, ha: ia.naturalHeight, wb: ib.naturalWidth, hb: ib.naturalHeight, diff, maxDelta };
  })()`, 300_000);

type Shot = { data: string; mime: string; width: number; height: number; scale: number; ms: number; warnings?: string[] };

async function shoot(s: Session, method: "screenshot" | "exportImage", params: Record<string, unknown>): Promise<Shot> {
  const t0 = performance.now();
  const r = await s.rpc(method, params);
  const ms = Math.round(performance.now() - t0);
  const format = String(params.format ?? "png");
  const mime = format === "jpeg" || format === "pdf" ? "image/jpeg" : format === "webp" ? "image/webp" : "image/png";
  return { data: r.data, mime, width: r.width, height: r.height, scale: r.scale, ms, ...(r.warnings ? { warnings: r.warnings } : {}) };
}

/** Capturas de la escena rica con el tope de tramo dado (`null` = el normal). */
async function richShots(s: Session, budget: number | null) {
  await setBudget(s, budget);
  return {
    pagePng: await shoot(s, "screenshot", { scale: 1 }),
    pagePng125: await shoot(s, "screenshot", { scale: 1.25 }),
    pagePngHalf: await shoot(s, "screenshot", { scale: 0.5 }),
    pageJpeg: await shoot(s, "exportImage", { format: "jpeg", scale: 1 }),
    pageWebp: await shoot(s, "exportImage", { format: "webp", scale: 1 }),
    context: await shoot(s, "screenshot", { id: "rx-glass", scale: 1, context: 300 }),
    context2x: await shoot(s, "screenshot", { id: "rx-glass", scale: 2, context: 300 }),
  };
}

async function richSuite() {
  const doc = richExportDocument();
  const s = await startSession({ docs: { rich: doc }, distDir });
  let baseline: Awaited<ReturnType<typeof richShots>> | null = null;
  try {
    await s.open(init("rich", "on"));
    await s.page.evaluate(`document.fonts.ready`);
    await sleep(1000);
    const present = await s.page.evaluate<Record<string, boolean>>(`Object.fromEntries(["rx-shadow","rx-rot","rx-img","rx-path","rx-inst","rx-blend","rx-glass","rx-late","rx-group"].map(id => [id, !!document.querySelector('[data-jav-id="' + id + '"]')]))`);
    check("escena rica: todas las capas especiales se pintan en el editor", Object.values(present).every(Boolean), present);
    const single = await richShots(s, null);
    const tiled = await richShots(s, 40);
    await setBudget(s, null);
    for (const k of Object.keys(single) as (keyof typeof single)[]) {
      const c = await comparePixels(s, single[k].data, tiled[k].data, single[k].mime);
      // Tolerancia medida, no exactitud: la fusión de una pasada redondea distinto (Δ ≤ 3) y Chrome rasteriza algún
      // borde antialiasado según lo que comparte la pasada (Δ ≤ 29 en ~60 píxeles); ver docs/sprint7-large-export.md.
      // JPEG y WebP parten del mismo lienzo que el PNG: el codificador con pérdida amplía esas diferencias.
      const frac = c.diff / (c.wa * c.ha);
      const maxFrac = single[k].mime === "image/png" ? 0.002 : 0.02;
      check(`escena rica «${k}»: tramos (tope 40) ≈ una pasada (≤ ${maxFrac * 100} % de píxeles, Δ ≤ 32)`, c.wa === c.wb && c.ha === c.hb && c.diff >= 0 && frac <= maxFrac && c.maxDelta <= 32, { ...c, fraction: frac, msSingle: single[k].ms, msTiled: tiled[k].ms });
    }
    check("sin errores de JS (escena rica)", s.page.errors.length === 0, s.page.errors);
    if (baselineDir) {
      const b = await startSession({ docs: { rich: doc }, distDir: baselineDir });
      try {
        await b.open(init("rich", "on"));
        await b.page.evaluate(`document.fonts.ready`);
        await sleep(1000);
        baseline = await richShots(b, null);
      } finally {
        await b.close();
      }
      for (const k of Object.keys(baseline) as (keyof typeof baseline)[]) {
        const c = await comparePixels(s, baseline[k].data, single[k].data, single[k].mime);
        check(`escena rica «${k}»: una pasada = editor anterior (píxeles)`, c.wa === c.wb && c.ha === c.hb && c.diff === 0, c);
      }
    }
  } finally {
    await s.close();
  }
}

/** Fracción de píxeles del interior de la caja de cada raíz que tienen su color de relleno (y no el del fondo). */
const probe = (s: Session, shot: Shot, boxes: { id: string; x: number; y: number; w: number; h: number; fill: string }[], tolerance: number) =>
  s.page.evaluate<{ id: string; match: number; background: number; samples: number }[]>(`(async () => {
    const img = new Image(); img.src = 'data:${shot.mime};base64,' + ${JSON.stringify(shot.data)}; await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const hex = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
    const bg = (() => { const d = g.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2]]; })();
    const near = (d, i, rgb) => Math.abs(d[i] - rgb[0]) <= ${tolerance} && Math.abs(d[i + 1] - rgb[1]) <= ${tolerance} && Math.abs(d[i + 2] - rgb[2]) <= ${tolerance};
    return ${JSON.stringify(boxes)}.map(b => {
      const x = Math.round(b.x + b.w * 0.15), y = Math.round(b.y + b.h * 0.15), w = Math.max(1, Math.round(b.w * 0.7)), h = Math.max(1, Math.round(b.h * 0.7));
      const d = g.getImageData(x, y, w, h).data; const rgb = hex(b.fill);
      let match = 0, background = 0;
      for (let i = 0; i < d.length; i += 4) { if (near(d, i, rgb)) match++; else if (near(d, i, bg)) background++; }
      return { id: b.id, match: match / (w * h), background: background / (w * h), samples: w * h };
    });
  })()`, 300_000);

async function largeSuite() {
  const doc = benchmarkDocument(50000);
  const hash = fixtureHash(doc);
  check("50k: documento con el hash fijado", hash === HASH_50K, hash);
  const roots = doc.pages[0]!.children;
  const frames = roots.filter((n) => n.id.startsWith("frame-"));
  const cols = Math.ceil(Math.sqrt(frames.length));
  // Raíces «planas» (solo textos encima del relleno): su relleno cubre casi toda la caja y es un color conocido.
  const plain = frames.filter((f) => (f.children ?? []).every((c) => c.type === "text") && !f.rotation);
  const mid = frames.length / 2;
  const picks = [plain[0]!, plain.reduce((a, b) => (Math.abs(Number(b.id.slice(6)) - mid) < Math.abs(Number(a.id.slice(6)) - mid) ? b : a)), plain.at(-1)!];
  const last = frames.at(-1)!;
  const s = await startSession({ docs: { large: doc }, distDir });
  const timings: Record<string, unknown> = {};
  try {
    await s.open(init("large", "on"));
    await s.page.evaluate(`document.fonts.ready`);
    await sleep(1500);
    const mountedBefore = await s.page.evaluate<number>(`document.querySelector('[data-jav-world]').children.length`);
    for (const format of ["png", "jpeg", "webp", "pdf"] as const) {
      let shot: Shot;
      try {
        if (format === "pdf") {
          // El PDF envuelve el JPEG del editor (DCTDecode): se extrae ese JPEG del PDF y se decodifica.
          const t0 = performance.now();
          const r = await s.rpc("exportImage", { format: "pdf", scale: 0.25 });
          const ms = Math.round(performance.now() - t0);
          const pdf = Buffer.from(String(r.pdf ?? ""), "base64");
          const soi = pdf.indexOf(Buffer.from([0xff, 0xd8, 0xff]));
          const eoi = pdf.lastIndexOf(Buffer.from([0xff, 0xd9]));
          check("50k: PDF de página generado con su JPEG", pdf.subarray(0, 5).toString() === "%PDF-" && soi > 0 && eoi > soi, { width: r.width, height: r.height, bytes: pdf.byteLength, ms });
          shot = { data: pdf.subarray(soi, eoi + 2).toString("base64"), mime: "image/jpeg", width: r.width, height: r.height, scale: r.scale, ms };
        } else {
          shot = format === "png" ? await shoot(s, "screenshot", { scale: 0.25 }) : await shoot(s, "exportImage", { format, scale: 0.25 });
        }
      } catch (err) {
        check(`50k: exportar página ${format}`, false, String(err));
        continue;
      }
      timings[format] = shot.ms;
      check(`50k: exportar página ${format}`, shot.width > 0 && shot.height > 0 && Math.max(shot.width, shot.height) <= 4000, { width: shot.width, height: shot.height, scale: shot.scale, ms: shot.ms, bytes: Buffer.from(shot.data, "base64").byteLength });
      // Origen de la región: el componente en (-400, -400) es la raíz más a la izquierda y arriba.
      const ox = -400;
      const oy = -400;
      const boxes = [...picks, last].map((f) => {
        const i = Number(f.id.slice(6));
        const x = (i % cols) * (ROOT_SIZE + ROOT_GAP);
        const y = Math.floor(i / cols) * (ROOT_SIZE + ROOT_GAP);
        // Una raíz con auto layout la cubre su columna (`width: fill`): se busca el color de la columna.
        const col = f.children?.[0];
        const fill = f.layout === "vertical" && col?.type === "frame" && col.width === "fill" ? col.fill : f.fill;
        return { id: f.id, x: (x - ox) * shot.scale, y: (y - oy) * shot.scale, w: ROOT_SIZE * shot.scale, h: Math.min(ROOT_SIZE, 120) * shot.scale, fill: String(fill) };
      });
      const p = await probe(s, shot, boxes, format === "png" ? 2 : 14);
      for (const r of p) {
        if (r.id === last.id && !picks.includes(last)) {
          // La última raíz (auto layout): su columna pinta buena parte de la caja.
          check(`50k ${format}: la última raíz «${r.id}» pinta su columna en su sitio`, r.match >= 0.3, r);
        } else check(`50k ${format}: «${r.id}» pinta su relleno en su sitio`, r.match >= 0.6 && r.background < 0.05, r);
      }
    }
    const mountedAfter = await s.page.evaluate<number>(`document.querySelector('[data-jav-world]').children.length`);
    check("50k: tras exportar se restaura el culling", mountedAfter <= mountedBefore + 5, { mountedBefore, mountedAfter });
    check("sin errores de JS (50k)", s.page.errors.length === 0, s.page.errors);
  } finally {
    await s.close();
  }
  return timings;
}

let timings: unknown = null;
try {
  const alphaDoc = blankDocument("Fondo translúcido");
  alphaDoc.pages[0].background = "#11223380";
  alphaDoc.pages[0].children = [
    { id: "alpha-a", type: "rect", x: 0, y: 0, width: 20, height: 20, fill: "#ff000080" },
    { id: "alpha-b", type: "rect", x: 80, y: 80, width: 20, height: 20, fill: "#00ff0080" },
  ];
  const alpha = await startSession({ docs: { alpha: alphaDoc }, distDir });
  try {
    await alpha.open();
    await setBudget(alpha, null);
    const single = await shoot(alpha, "screenshot", { scale: 1 });
    await setBudget(alpha, 1);
    const layered = await shoot(alpha, "screenshot", { scale: 1 });
    const pixels = await comparePixels(alpha, single.data, layered.data, "image/png");
    check("fondo translúcido: los tramos no acumulan opacidad", pixels.diff === 0, pixels);
  } finally { await alpha.close(); }
  await richSuite();
  if (!skip50k) timings = await largeSuite();
} catch (err) {
  check("QA terminó sin excepción", false, String(err instanceof Error ? err.stack : err));
}
const failed = results.filter((r) => !r.ok);
if (out) await writeFile(resolve(out), JSON.stringify({ distDir, baselineDir, date: new Date().toISOString(), timings, results }, null, 2) + "\n");
console.log(`${results.length - failed.length}/${results.length} comprobaciones OK`);
if (failed.length) process.exitCode = 1;
