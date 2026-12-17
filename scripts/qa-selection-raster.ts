/**
 * Paridad de captura automática contra el DOM real (Chrome aislado).
 *   npx tsx scripts/qa-selection-raster.ts [--out carpeta] [--doc copia.jav --page 1 --count 10]
 * Por defecto solo usa un fixture sintético. La entrada probe y su build viven fuera de dist/producción.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build, mergeConfig } from "vite";
import baseConfig from "../vite.config.ts";
import { blankDocument } from "../src/core/library/starter.ts";
import type { JavDocument } from "../src/core/model/types.ts";
import { validateDocument } from "../src/core/model/schema.ts";
import { applyOps } from "../src/core/operations/ops.ts";
import { ROOT, startSession, until, sleep } from "./benchmark/harness.ts";
import { assertSafePorts } from "./safePorts.ts";
import type { Comparison, PixelRegion, RasterShot } from "./shots/selectionRasterProbe.ts";

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
if (process.env.JAV_BENCH_DESKTOP) throw new Error("Este QA necesita su build privado de Chrome; elimina JAV_BENCH_DESKTOP");
const out = resolve(arg("out") ?? ".factory/selection-raster-qa");
const suppliedDoc = arg("doc");
if (!suppliedDoc && (arg("page") !== undefined || arg("count") !== undefined)) throw new Error("--page y --count requieren --doc");
await mkdir(out, { recursive: true, mode: 0o700 });

interface Case { name: string; doc: JavDocument; page: number; ids: string[]; synthetic: boolean }
const cases: Case[] = [];
const image = `data:image/png;base64,${(await readFile(join(ROOT, "desktop/icon.png"))).toString("base64")}`;
const fixture = blankDocument("Fidelidad de captura");
fixture.fonts = { qa: { family: "QA Raster", weight: 400, style: "normal", format: "woff2", data: (await readFile(join(ROOT, "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2"))).toString("base64") } };
const synthetic = applyOps(fixture, [{ op: "insert", node: {
  id: "fixture", type: "frame", width: 680, height: 500, fill: "#f5f3ee", children: [
    { id: "title", type: "text", x: 24, y: 20, width: 600, height: 42, text: "Diseño · Español Áéú 123", fontSize: 25, fontWeight: 700, color: "#172033" },
    { id: "body", type: "text", x: 24, y: 78, width: 280, height: 86, text: "Texto de prueba con varias líneas y una palabra extensa.", fontFamily: "QA Raster", fontSize: 14, lineHeight: 1.5, color: "#414b61" },
    { id: "icon", type: "icon", icon: "settings", x: 325, y: 80, width: 48, height: 48, color: "#3f65dc" },
    { id: "image", type: "image", src: image, x: 420, y: 75, width: 130, height: 130, radius: 16 },
    { id: "gradient", type: "frame", x: 24, y: 200, width: 240, height: 110, radius: 20, fill: { type: "linear", angle: 40, stops: ["#3562dd", "#a25fff"] }, stroke: { color: "#17336c", width: 3 }, shadow: { x: 4, y: 6, blur: 8, color: "#0005" } },
    { id: "rotated", type: "frame", x: 370, y: 280, width: 170, height: 120, rotation: 24, radius: 12, fill: "#e4a443", children: [{ id: "rot-text", type: "text", x: 15, y: 25, width: 140, height: 60, text: "Texto girado", fontSize: 18, color: "#172033" }] },
    { id: "mask-group", type: "group", x: 28, y: 350, children: [
      { id: "mask", type: "ellipse", width: 100, height: 100, mask: true, fill: "#000" },
      { id: "mask-color", type: "rect", width: 100, height: 100, fill: "#d14b90" },
      { id: "masked-image", type: "image", src: image, x: 5, y: 5, width: 90, height: 90 },
    ] },
  ],
} }]).doc;
cases.push({ name: "synthetic", doc: synthetic, page: 0, ids: ["fixture"], synthetic: true });
if (suppliedDoc) {
  const doc = validateDocument(JSON.parse(await readFile(resolve(suppliedDoc), "utf8")));
  const page = Number(arg("page") ?? 0);
  if (!Number.isSafeInteger(page) || page < 0 || !doc.pages[page]) throw new Error("--page no corresponde a una página del documento");
  const count = Number(arg("count") ?? Math.min(10, doc.pages[page]!.children.length));
  if (!Number.isSafeInteger(count) || count < 1 || count > doc.pages[page]!.children.length) throw new Error("--count supera las raíces disponibles o no es positivo");
  cases.push({ name: "document", doc, page, ids: doc.pages[page]!.children.slice(0, count).map(node => node.id), synthetic: false });
}

// En estos mismos píxeles, texto/icono/PNG daban error cero; dejamos margen pequeño para redondeos de color.
// Gradiente/sombra variaban ≤2 canales y la rotación aislaba unos pocos bordes con delta29: tolerancias acotadas.
const regionLimits: Record<string, { mean: number; max: number; padding?: number }> = {
  title: { mean: 0.05, max: 8 }, body: { mean: 0.05, max: 8 }, icon: { mean: 0.05, max: 8 },
  image: { mean: 0.05, max: 8 }, gradient: { mean: 0.25, max: 4, padding: 12 },
  rotated: { mean: 0.05, max: 64 }, "mask-group": { mean: 0.1, max: 32 },
};
const guardNames = ["abortBefore", "externalUseFallback", "layerImportFallback", "inactiveSheetIgnored", "classesAndPseudos", "nestedDeclarationsPresent", "nestingSource", "nestingAndLaterDeclarations", "abortDuring"];
const checks: { name: string; passed: boolean }[] = [];
const reports: unknown[] = [];
const check = (name: string, passed: boolean) => { checks.push({ name, passed }); if (!passed) console.error(`FALLA: ${name}`); };
const temp = await mkdtemp(join(tmpdir(), "jav-selection-raster-"));
const distDir = join(temp, "dist");
let completed = false;
let fatal: string | undefined;
try {
  await build(mergeConfig(baseConfig, {
    configFile: false, root: join(ROOT, "src/editor"), logLevel: "error",
    build: { outDir: distDir, emptyOutDir: true, rollupOptions: {
      preserveEntrySignatures: "strict" as const,
      input: { main: join(ROOT, "src/editor/index.html"), probe: join(ROOT, "scripts/shots/selectionRasterProbe.ts") },
      output: { entryFileNames: (chunk: { name: string }) => chunk.name === "probe" ? "probe.js" : "assets/[name]-[hash].js" },
    } },
  }));
  for (const item of cases) {
    const session = await startSession({ docs: { benchmark: item.doc }, distDir });
    const { page } = session;
    try {
      assertSafePorts({ server: session.port, ...(session.debugPort ? { browser: session.debugPort } : {}) });
      // Las tolerancias de los bordes se miden a 1×. El autoencuadre depende del ancho de los
      // paneles y, al deshacer el zoom fraccionario, el lienzo de 712 × 532 podía perder un píxel.
      await session.open(item.synthetic
        ? 'localStorage.setItem("jav.camera.benchmark.page-1", JSON.stringify({ x: 40, y: 40, zoom: 1 }))'
        : undefined);
      await page.evaluate("import('/probe.js').then(probe => { window.__rasterProbe = probe; return true; })");
      await until(() => page.evaluate("window.__rasterProbe.ready()"));
      await page.evaluate(`window.__rasterProbe.changePage(${item.page})`);
      await sleep(250);
      await page.evaluate(`window.__rasterProbe.select(${JSON.stringify(item.ids)})`);
      await sleep(250);
      // FAST primero en una sesión fresca: los recursos de un raster canónico previo no pueden abaratarlo.
      const fast = await page.evaluate<RasterShot>("window.__rasterProbe.fast()", 120_000);
      const legacy = await page.evaluate<RasterShot>("window.__rasterProbe.legacy()", 120_000);
      if (item.synthetic) check("synthetic: marco de 680 × 500 con margen de 16 px por lado", fast.region.w === 712 && fast.region.h === 532);
      check(`${item.name}: dimensiones iguales y no vacías`, fast.width > 0 && fast.height > 0 && fast.width === legacy.width && fast.height === legacy.height);
      const savePng = (name: string, png: string) => writeFile(join(out, `${item.name}-${name}.png`), Buffer.from(png.split(",")[1]!, "base64"), { mode: 0o600 });
      await savePng("fast", fast.png); await savePng("legacy", legacy.png);
      const legacyDiff = await page.evaluate<Comparison>(`window.__rasterProbe.compare(${JSON.stringify(legacy.png)},${JSON.stringify(fast.png)})`);
      check(`${item.name}: alfa preservada frente al canónico`, legacyDiff.whole.alpha === 0);
      await page.send("Emulation.setDeviceMetricsOverride", { width: Math.max(1800, fast.width + 100), height: Math.max(1000, fast.height + 100), deviceScaleFactor: 1, mobile: false });
      await sleep(200);
      await page.evaluate(`window.__rasterProbe.reference(${JSON.stringify(fast.region)},${fast.width},${fast.height})`);
      await sleep(100);
      const entries = item.synthetic ? Object.entries(regionLimits).map(([id, limit]) => ({ id, name: id, padding: limit.padding ?? 0 })) : [];
      const regions = await page.evaluate<PixelRegion[]>(`window.__rasterProbe.regions(${JSON.stringify(entries)})`);
      const shot = await page.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: fast.width, height: fast.height, scale: 1 } });
      const referencePng = `data:image/png;base64,${shot.data}`;
      await savePng("reference", referencePng);
      const reference = {
        fast: await page.evaluate<Comparison>(`window.__rasterProbe.compare(${JSON.stringify(referencePng)},${JSON.stringify(fast.png)},${JSON.stringify(regions)})`),
        legacy: await page.evaluate<Comparison>(`window.__rasterProbe.compare(${JSON.stringify(referencePng)},${JSON.stringify(legacy.png)},${JSON.stringify(regions)})`),
      };
      await page.evaluate("window.__rasterProbe.endReference()");
      check(`${item.name}: alfa preservada frente al DOM`, reference.fast.whole.alpha === 0);
      check(`${item.name}: error medio frente al DOM ≤0,5/255`, reference.fast.whole.meanAbs <= 0.5);
      for (const region of regions) {
        const difference = reference.fast.regions[region.name]!, limit = regionLimits[region.name]!;
        check(`${item.name}: fidelidad de ${region.name}`, difference.alpha === 0 && difference.meanAbs <= limit.mean && difference.max <= limit.max);
      }
      const guards = item.synthetic ? await page.evaluate<Record<string, boolean | number>>("window.__rasterProbe.guardChecks()") : undefined;
      if (guards) {
        for (const name of guardNames) check(`guard: ${name}`, guards[name] === true);
        check("guard: aborto durante espera en menos de 1 s", typeof guards.abortMs === "number" && guards.abortMs < 1000);
      }
      check(`${item.name}: sin errores JavaScript`, page.errors.length === 0);
      check(`${item.name}: sin errores de consola`, page.console.length === 0);
      const report = { name: item.name, selected: item.ids.length, fastFirst: true, runtime: session.runtime, fastMs: fast.ms, legacyMs: legacy.ms, width: fast.width, height: fast.height, elements: fast.elements, legacyDiff, reference, regions, guards, errors: page.errors, console: page.console };
      reports.push(report);
      console.log(`${item.name}: fast ${fast.ms.toFixed(1)} ms, canónico ${legacy.ms.toFixed(1)} ms, error DOM ${reference.fast.whole.meanAbs.toFixed(4)}/255`);
    } finally { await session.close(); }
  }
  completed = true;
} catch (error) {
  fatal = error instanceof Error ? error.message : String(error);
  console.error(fatal);
} finally {
  await writeFile(join(out, "report.json"), JSON.stringify({ completed, ok: completed && checks.every(check => check.passed), fatal, checks, reports }, null, 2), { mode: 0o600 });
  await rm(temp, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
}
console.log(`${checks.filter(check => check.passed).length}/${checks.length} · ${out}`);
if (!completed || checks.some(check => !check.passed)) process.exitCode = 1;
