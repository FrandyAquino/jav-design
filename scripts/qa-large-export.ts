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
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { benchmarkDocument, fixtureHash, nodeCount, ROOT_GAP, ROOT_SIZE } from "./benchmark/fixtures.ts";
import { richExportDocument } from "./benchmark/qaFixtures.ts";
import { webpFidelity, webpWithinBudget } from "./benchmark/webpFidelity.ts";
import { blankDocument } from "../src/core/library/starter.ts";
import { ROOT, sleep, startSession, type Session } from "./benchmark/harness.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const distDir = resolve(arg("dist") ?? join(ROOT, "dist"));
const baselineDir = arg("baseline") ? resolve(arg("baseline")!) : undefined;
const out = arg("out");
/** Con `--shots <dir>`, guarda la pareja de imágenes de cada comparación con el editor anterior que no coincide. */
const shotsDir = arg("shots") ? resolve(arg("shots")!) : undefined;
const skip50k = process.argv.includes("--skip-50k");
// Incluye los tokens de contraste del documento en blanco de fb6da004. Ninguna raíz usa esos tokens.
const HASH_50K = "f55f0751d81c90a6efc602204c501c2df64790c4b8adca77dd1560c7cb179c07";

const results: { name: string; ok: boolean; detail?: unknown }[] = [];
const warnings: string[] = [];
/** Escena rica: captura rápida frente a canónica (tiempos y diferencia de píxeles; informativo). */
const fastVsCanonical: Record<string, unknown>[] = [];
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

/**
 * Píxeles decodificados de dos imágenes (base64): tamaño, nº de píxeles distintos y mayor diferencia por canal.
 * `coarseMax`/`coarseFrac`: lo mismo sobre la media premultiplicada de cada celda de 8×8 (Δ mayor y fracción de celdas
 * con Δ > 24; se ignoran las del borde con menos de 32 píxeles).
 * Un desplazamiento subpíxel del texto se diluye en la celda; una forma ausente de ≥ 16 px con contraste, no.
 */
const comparePixels = (s: Session, a: string, b: string, mime: string, referencePng?: string) =>
  s.page.evaluate<{ wa: number; ha: number; wb: number; hb: number; diff: number; maxDelta: number; coarseMax: number; coarseFrac: number; fidelity?: ReturnType<typeof webpFidelity> }>(`(async () => {
    const load = async (d, type = '${mime}') => { const img = new Image(); img.src = 'data:' + type + ';base64,' + d; await img.decode(); return img; };
    const [ia, ib] = await Promise.all([load(${JSON.stringify(a)}), load(${JSON.stringify(b)})]);
    const px = (img) => { const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
    const pa = px(ia), pb = px(ib);
    let fidelity;
    const source = ${JSON.stringify(referencePng ?? null)};
    if (source) {
      const ref = await load(source, "image/png");
      if ([ia, ib].some(img => img.naturalWidth !== ref.naturalWidth || img.naturalHeight !== ref.naturalHeight))
        throw Error("Los WebP no tienen las dimensiones del PNG de referencia.");
      fidelity = (${webpFidelity.toString()})(px(ref), pa, pb);
    }
    let diff = 0, maxDelta = 0;
    if (pa.length === pb.length) for (let i = 0; i < pa.length; i += 4) {
      const d = Math.max(Math.abs(pa[i]-pb[i]), Math.abs(pa[i+1]-pb[i+1]), Math.abs(pa[i+2]-pb[i+2]), Math.abs(pa[i+3]-pb[i+3]));
      if (d) { diff++; maxDelta = Math.max(maxDelta, d); }
    } else diff = -1;
    let coarseMax = -1, coarseFrac = 1;
    if (pa.length === pb.length) {
      const w = ia.naturalWidth, h = ia.naturalHeight, cw = Math.ceil(w / 8), ch = Math.ceil(h / 8);
      const sa = new Float64Array(cw * ch * 4), sb = new Float64Array(cw * ch * 4), n = new Uint32Array(cw * ch);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const cell = ((y >> 3) * cw + (x >> 3)), i = (y * w + x) * 4;
        n[cell]++;
        // Color premultiplicado: un píxel transparente cuenta igual sea cual sea su RGB.
        const aa = pa[i + 3] / 255, ab = pb[i + 3] / 255;
        for (let k = 0; k < 3; k++) { sa[cell * 4 + k] += pa[i + k] * aa; sb[cell * 4 + k] += pb[i + k] * ab; }
        sa[cell * 4 + 3] += pa[i + 3]; sb[cell * 4 + 3] += pb[i + 3];
      }
      let big = 0; coarseMax = 0;
      for (let c = 0; c < n.length; c++) {
        // Celdas del borde con menos de media celda: dos filas sueltas no son estructura.
        if (n[c] < 32) continue;
        let d = 0;
        for (let k = 0; k < 4; k++) d = Math.max(d, Math.abs(sa[c * 4 + k] - sb[c * 4 + k]) / n[c]);
        coarseMax = Math.max(coarseMax, d);
        if (d > 24) big++;
      }
      coarseMax = Math.round(coarseMax); coarseFrac = big / n.length;
    }
    return { wa: ia.naturalWidth, ha: ia.naturalHeight, wb: ib.naturalWidth, hb: ib.naturalHeight, diff, maxDelta, coarseMax, coarseFrac, fidelity };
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

/** El PNG del MCP tiene un tope de lado menor. Usar aquí el mismo exportador y tamaño que WebP. */
async function webpControl(s: Session, png: Shot, webp: Shot) {
  if (png.width !== webp.width || png.height !== webp.height || png.scale !== webp.scale) return false;
  return s.page.evaluate<boolean>(`(async () => {
    const image = new Image();
    image.src = "data:image/png;base64,${png.data}";
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    if (canvas.width !== ${webp.width} || canvas.height !== ${webp.height}) return false;
    canvas.getContext("2d").drawImage(image, 0, 0);
    return canvas.toDataURL("image/webp", 0.92) === "data:image/webp;base64,${webp.data}";
  })()`);
}

/** Camino de captura: rápido (por defecto, docs/perf/S1-CAPTURE.md) o canónico de html-to-image. */
const setFast = (s: Session, fast: boolean) =>
  s.page.evaluate(fast ? `localStorage.removeItem("jav.captureFast")` : `localStorage.setItem("jav.captureFast", "off")`);

/** Capturas de la escena rica con el tope de tramo dado (`null` = el normal); `fast: false` = camino canónico. */
async function richShots(s: Session, budget: number | null, fast = true) {
  await setFast(s, fast);
  await setBudget(s, budget);
  return {
    pagePng: await shoot(s, "screenshot", { scale: 1 }),
    pagePng125: await shoot(s, "screenshot", { scale: 1.25 }),
    pagePngHalf: await shoot(s, "screenshot", { scale: 0.5 }),
    pageJpeg: await shoot(s, "exportImage", { format: "jpeg", scale: 1 }),
    pageWebp: await shoot(s, "exportImage", { format: "webp", scale: 1 }),
    context: await shoot(s, "screenshot", { id: "rx-glass", scale: 1, context: 300 }),
    context2x: await shoot(s, "screenshot", { id: "rx-glass", scale: 2, context: 300 }),
    // Nodos aislados (sin contexto): girado, imagen con transparencia, JPEG con fondo blanco y `expand` de un scroll.
    nodeRot: await shoot(s, "screenshot", { id: "rx-rot", scale: 1 }),
    nodeImg: await shoot(s, "screenshot", { id: "rx-img", scale: 2 }),
    nodeJpeg: await shoot(s, "exportImage", { id: "rx-inst", format: "jpeg", scale: 1 }),
    nodeExpand: await shoot(s, "screenshot", { id: "rx-scroll", scale: 1, expand: true }),
  };
}

async function richSuite() {
  const doc = richExportDocument();
  const s = await startSession({ docs: { rich: doc }, distDir });
  let baseline: Awaited<ReturnType<typeof richShots>>;
  let baselineCanonical: Awaited<ReturnType<typeof richShots>>;
  try {
    await s.open(init("rich", "on"));
    await s.page.evaluate(`document.fonts.ready`);
    await sleep(1000);
    const present = await s.page.evaluate<Record<string, boolean>>(`Object.fromEntries(["rx-shadow","rx-rot","rx-img","rx-path","rx-inst","rx-blend","rx-glass","rx-late","rx-group"].map(id => [id, !!document.querySelector('[data-jav-id="' + id + '"]')]))`);
    check("escena rica: todas las capas especiales se pintan en el editor", Object.values(present).every(Boolean), present);
    // Los tramos son del camino canónico (la captura rápida es una sola pasada): se comparan en canónico.
    const canonical = await richShots(s, null, false);
    const singlePng = await shoot(s, "exportImage", { format: "png", scale: 1 });
    const tiled = await richShots(s, 40, false);
    const tiledPng = await shoot(s, "exportImage", { format: "png", scale: 1 });
    const raw = await comparePixels(s, singlePng.data, tiledPng.data, "image/png");
    check("WebP: la referencia de página completa mide 2800 × 1900 a 1×",
      raw.wa === 2800 && raw.ha === 1900 && singlePng.scale === 1 && tiledPng.scale === 1, raw);
    check("WebP: lienzos antes de comprimir a 1× (≤ 0,2 % de píxeles, Δ ≤ 32)",
      raw.wa === raw.wb && raw.ha === raw.hb && raw.diff >= 0 && raw.diff <= raw.wa * raw.ha * 0.002 && raw.maxDelta <= 32, raw);
    check("WebP: una pasada codifica exactamente el PNG a calidad 0,92", await webpControl(s, singlePng, canonical.pageWebp));
    check("WebP: los tramos codifican exactamente el PNG a calidad 0,92", await webpControl(s, tiledPng, tiled.pageWebp));
    const single = await richShots(s, null);
    await setBudget(s, null);
    const fastRan = new Set<string>();
    for (const k of Object.keys(single) as (keyof typeof single)[]) {
      // Informativo: la rápida difiere de la canónica en el grosor del texto (la canónica lo engrosaba frente al lienzo).
      const f = await comparePixels(s, canonical[k].data, single[k].data, single[k].mime);
      fastVsCanonical.push({ shot: k, ms: single[k].ms, canonicalMs: canonical[k].ms, sameSize: f.wa === f.wb && f.ha === f.hb, diffFraction: f.diff / (f.wa * f.ha), maxDelta: f.maxDelta, coarseMax: f.coarseMax, coarseFrac: f.coarseFrac });
      process.stderr.write(`ℹ escena rica «${k}»: rápida ${single[k].ms} ms frente a canónica ${canonical[k].ms} ms · ${(100 * f.diff / (f.wa * f.ha)).toFixed(2)} % px distintos (Δ ≤ ${f.maxDelta})\n`);
      // Obligatorio: mismo tamaño y la misma estructura a 1/8. Píxel a píxel difieren el grosor y la posición subpíxel del
      // texto (hasta un 15 % de los píxeles en una captura pequeña llena de texto) y el ruido del desenfoque de fondo;
      // en celdas de 8×8 eso queda en Δ ≤ 47 (medido), y una forma que falte o se mueva pasa de ese tope. El tope fino
      // (≤ 20 %) caza lo que la media de la celda esconde, p. ej. un patrón reordenado dentro de cada celda.
      const fine = f.diff / (f.wa * f.ha);
      check(`escena rica «${k}»: rápida ≈ canónica (mismo tamaño; ≤ 20 % de píxeles; a 1/8, Δ ≤ 64 y ≤ 0,5 % de celdas con Δ > 24)`, f.wa === f.wb && f.ha === f.hb && f.diff >= 0 && fine <= 0.2 && f.coarseMax <= 64 && f.coarseFrac <= 0.005, f);
      if (f.diff > 0) fastRan.add(k);
      const c = await comparePixels(s, canonical[k].data, tiled[k].data, single[k].mime, k === "pageWebp" ? singlePng.data : undefined);
      // Tolerancia medida, no exactitud: la fusión de una pasada redondea distinto (Δ ≤ 3) y Chrome rasteriza algún
      // borde antialiasado según lo que comparte la pasada (Δ ≤ 29 en ~60 píxeles); ver docs/sprint7-large-export.md.
      // JPEG y WebP parten del mismo lienzo que el PNG: el codificador con pérdida amplía esas diferencias.
      const frac = c.diff / (c.wa * c.ha);
      const maxFrac = single[k].mime === "image/png" ? 0.002 : 0.02;
      if (k === "pageWebp") {
        // Dos codificaciones con pérdida pueden diferir porque la segunda se acerca más al original.
        const directWithinTwoPercent = c.diff >= 0 && frac <= maxFrac;
        if (!directWithinTwoPercent) {
          const warning = `WebP: el ${(100 * frac).toFixed(3)} % difiere entre archivos (referencia histórica del 2 %).`;
          warnings.push(warning);
          process.stderr.write(`⚠ ${warning}\n`);
        }
        const remainingFraction = c.fidelity ? (c.diff - c.fidelity.improvedOnly) / c.fidelity.pixels : null;
        check("escena rica «pageWebp»: tramos frente al PNG original (≤ 2 % tras excluir mejoras inequívocas, error medio sin aumento, Δ ≤ 32)",
          !!c.fidelity && webpWithinBudget(c, c.fidelity),
          { ...c, fraction: frac, remainingFraction, directWithinTwoPercent, msSingle: canonical[k].ms, msTiled: tiled[k].ms });
        continue;
      }
      check(`escena rica «${k}»: tramos (tope 40) ≈ una pasada (≤ ${maxFrac * 100} % de píxeles, Δ ≤ 32)`, c.wa === c.wb && c.ha === c.hb && c.diff >= 0 && frac <= maxFrac && c.maxDelta <= 32, { ...c, fraction: frac, msSingle: canonical[k].ms, msTiled: tiled[k].ms });
    }
    // Esquina de la imagen redondeada: transparente en PNG; el JPEG del nodo, sin alfa, con fondo blanco en sus esquinas
    // (la instancia va girada: su AABB deja esquinas vacías).
    const corner = (shot: Shot) => s.page.evaluate<number[]>(`(async () => { const img = new Image(); img.src = 'data:${shot.mime};base64,' + ${JSON.stringify(shot.data)}; await img.decode();
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      return [...g.getImageData(1, 1, 1, 1).data]; })()`);
    const imgCorner = await corner(single.nodeImg), jpegCorner = await corner(single.nodeJpeg);
    check("nodo PNG: esquina redondeada transparente", imgCorner[3] === 0, imgCorner);
    check("nodo JPEG: esquina con fondo blanco", jpegCorner.slice(0, 3).every((v) => v >= 245), jpegCorner);
    // Si la rápida hubiera caído en silencio al camino canónico, sería idéntica: las capturas con texto deben diferir.
    check("escena rica: la captura rápida se ejecutó (página, contexto, nodo girado y expand difieren de la canónica)", ["pagePng", "context", "nodeRot", "nodeExpand"].every((k) => fastRan.has(k)), [...fastRan]);
    // Directo: `encodeFast`/`regionCanvas` avisan en consola cada vez que caen al camino canónico.
    const fallbacks = s.page.console.filter((line) => line.includes("captura rápida → camino canónico"));
    check("escena rica: la captura rápida nunca cayó al camino canónico", fallbacks.length === 0, fallbacks);
    check("sin errores de JS (escena rica)", s.page.errors.length === 0, s.page.errors);
    if (baselineDir) {
      const b = await startSession({ docs: { rich: doc }, distDir: baselineDir });
      try {
        await b.open(init("rich", "on"));
        await b.page.evaluate(`document.fonts.ready`);
        await sleep(1000);
        baseline = await richShots(b, null);
        // Un editor anterior a la captura rápida ignora el interruptor: ambas son su camino canónico.
        baselineCanonical = await richShots(b, null, false);
      } finally {
        await b.close();
      }
      for (const k of Object.keys(baseline) as (keyof typeof baseline)[]) {
        const k0 = await comparePixels(s, baselineCanonical[k].data, canonical[k].data, single[k].mime);
        check(`escena rica «${k}»: camino canónico = editor anterior (píxeles)`, k0.wa === k0.wb && k0.ha === k0.hb && k0.diff === 0, k0);
        // La captura rápida frente al editor anterior es la misma comparación que rápida ≈ canónica (el canónico es idéntico):
        // aquí solo se guardan las parejas para mirarlas.
        const c = await comparePixels(s, baseline[k].data, single[k].data, single[k].mime);
        if (shotsDir && c.diff) {
          const ext = single[k].mime.split("/")[1];
          await mkdir(shotsDir, { recursive: true });
          await writeFile(join(shotsDir, `${k}-anterior.${ext}`), Buffer.from(baseline[k].data, "base64"));
          await writeFile(join(shotsDir, `${k}-nuevo.${ext}`), Buffer.from(single[k].data, "base64"));
        }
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
  check("50k: conserva las 5000 pantallas y los 50 865 nodos del escenario", frames.length === 5000 && nodeCount(doc) === 50_865);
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
    await setFast(alpha, false);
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
if (out) await writeFile(resolve(out), JSON.stringify({ distDir, baselineDir, date: new Date().toISOString(), timings, fastVsCanonical, warnings, results }, null, 2) + "\n");
console.log(`${results.length - failed.length}/${results.length} comprobaciones OK`);
if (failed.length) process.exitCode = 1;
