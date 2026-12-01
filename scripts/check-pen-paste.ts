/**
 * Banco de píxeles del pegado de Pen (spec 064).
 *
 *   npx tsx scripts/check-pen-paste.ts [--case nombre] [--port 4830] [--max-diff 2] [--tolerance 16]
 *                                      [--no-build] [--fonts ~/.jav-design/fonts] [--json]
 *
 * Para cada `.factory/pen-fixtures/<caso>/` con `clip.html` (lo guarda `scripts/pen-fixture.ts`):
 *   1. Arranca servidor y Chrome aislados (`scripts/benchmark/harness.ts`; documentos, perfil y caché temporales).
 *   2. Pega el HTML con un `ClipboardEvent("paste")` real en el editor: el mismo camino que ⌘V (worker incluido).
 *   3. Si el caso tiene una carpeta `images/`, pulsa «Elegir carpeta de imágenes» con `showDirectoryPicker`
 *      sustituido por esa carpeta (el flujo real de emparejar, validar y aplicar en un lote).
 *   4. Exporta la capa pegada a 1x (`exportImage` PNG) → `<caso>/jav.png`.
 *   5. Si hay `<caso>/ref.png` (el mismo frame exportado desde Pen a 1x), compara en el navegador con un canvas:
 *      % de píxeles con algún canal (RGBA) que difiere más de `--tolerance`; las zonas que solo existen en una de
 *      las dos imágenes cuentan como distintas. Escribe `<caso>/diff.png` (rojo = distinto, gris = igual).
 * Resumen en `.factory/pen-fixtures/summary.json` y tabla en la salida (`--json`: solo el JSON). Sale con 1 si algún
 * caso supera su umbral (`<caso>/budget.json` → `{ "maxDiff": 3 }`, o `--max-diff`, 2 % por defecto) o falla.
 *
 * Por defecto compila el editor en una carpeta temporal (`vite build`), así mide el código actual sin tocar `dist/`;
 * `--no-build` usa `dist/` tal cual. Las fuentes de Google salen de una copia de `--fonts` (la caché local del
 * servidor), sin red: si falta una familia, la captura usa la de respaldo y el caso lo indica en `missingFonts`.
 * Todo queda en `.factory/` (fuera de git): son diseños reales.
 */
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { starterDocument } from "../src/core/library/starter.ts";
import type { JavDocument } from "../src/core/model/types.ts";
import { PEN_IMAGES_ACTION } from "../src/editor/state/importPen.ts";
import { ROOT, startSession, until, type Session } from "./benchmark/harness.ts";
import { assertSafePorts } from "./safePorts.ts";

const FIXTURES = join(ROOT, ".factory", "pen-fixtures");
const IMAGE_EXT = /\.(png|jpe?g|webp|gif)$/i;
const MAX_IMAGE_FILES = 200;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(name);
const numArg = (name: string, fallback: number): number => {
  const v = arg(name);
  const n = v === undefined ? fallback : Number(v);
  if (!Number.isFinite(n) || n < 0) {
    console.error(`${name} debe ser un número ≥ 0`);
    process.exit(2);
  }
  return n;
};

const port = numArg("--port", 4830);
const maxDiffDefault = numArg("--max-diff", 2);
const tolerance = Math.min(255, numArg("--tolerance", 16));
const onlyCase = arg("--case");
const asJson = flag("--json");
const fontsDir = resolve(arg("--fonts") ?? join(homedir(), ".jav-design", "fonts"));
assertSafePorts({ servidor: port, cdp: port + 1 });

interface CaseResult {
  name: string;
  ok: boolean;
  error?: string;
  layers?: number;
  images?: number;
  width?: number;
  height?: number;
  ref?: { width: number; height: number };
  diffPercent?: number;
  maxDiff: number;
  missingFonts?: string[];
  jsErrors?: string[];
}

const log = (s: string) => {
  if (!asJson) console.log(s);
};

async function listCases(): Promise<string[]> {
  const names = (await readdir(FIXTURES, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  const out: string[] = [];
  for (const n of names) if ((!onlyCase || n === onlyCase) && (await stat(join(FIXTURES, n, "clip.html")).catch(() => null))) out.push(n);
  return out;
}

async function budgetOf(dir: string): Promise<number> {
  try {
    const b = JSON.parse(await readFile(join(dir, "budget.json"), "utf8")) as { maxDiff?: unknown };
    if (typeof b.maxDiff === "number" && Number.isFinite(b.maxDiff) && b.maxDiff >= 0) return b.maxDiff;
  } catch {
    // Sin budget.json: el umbral por defecto.
  }
  return maxDiffDefault;
}

/** Imágenes de `<caso>/images/` (solo archivos regulares del primer nivel) en base64 para el selector sustituido. */
async function caseImages(dir: string): Promise<{ name: string; b64: string }[]> {
  const folder = join(dir, "images");
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const out: { name: string; b64: string }[] = [];
  for (const e of entries) {
    if (!e.isFile() || !IMAGE_EXT.test(e.name) || out.length >= MAX_IMAGE_FILES) continue;
    out.push({ name: e.name, b64: (await readFile(join(folder, e.name))).toString("base64") });
  }
  return out;
}

const topLevelIds = async (s: Session): Promise<string[]> => {
  const st = (await s.rpc("getState", { detail: "concise" })) as { topLevel?: { id: string }[] };
  return (st.topLevel ?? []).map((n) => n.id);
};

/** Dispara un `paste` real con el HTML de Pen. */
const pasteScript = (html: string) => `(() => {
  const dt = new DataTransfer();
  dt.setData("text/html", ${JSON.stringify(html)});
  dt.setData("text/plain", "Node ID");
  window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true }));
  return true;
})()`;

/** Sustituye `showDirectoryPicker` por una carpeta con estos archivos y pulsa la acción del aviso. */
const pickFolderScript = (files: { name: string; b64: string }[]) => `(async () => {
  const files = ${JSON.stringify(files)}.map((f) => {
    const bin = atob(f.b64); const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], f.name);
  });
  window.showDirectoryPicker = async () => ({ async *values() { for (const f of files) yield { kind: "file", name: f.name, getFile: async () => f }; } });
  const button = [...document.querySelectorAll("button")].find((b) => b.textContent && b.textContent.trim() === ${JSON.stringify(PEN_IMAGES_ACTION)});
  if (!button) return false;
  button.click();
  return true;
})()`;

/** Compara dos PNG (data URL) en el navegador; devuelve % distinto y el PNG de diferencias. */
const diffScript = (a: string, b: string, tol: number) => `(async () => {
  const load = (src) => new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => fail(new Error("imagen ilegible")); i.src = src; });
  const [ja, rb] = await Promise.all([load(${JSON.stringify(a)}), load(${JSON.stringify(b)})]);
  const w = Math.max(ja.naturalWidth, rb.naturalWidth), h = Math.max(ja.naturalHeight, rb.naturalHeight);
  const px = (img) => { const c = new OffscreenCanvas(w, h); const x = c.getContext("2d"); x.drawImage(img, 0, 0); return x.getImageData(0, 0, w, h).data; };
  const da = px(ja), db = px(rb);
  const out = new OffscreenCanvas(w, h); const ox = out.getContext("2d"); const od = ox.createImageData(w, h);
  let diff = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const inside = x < ja.naturalWidth && y < ja.naturalHeight && x < rb.naturalWidth && y < rb.naturalHeight;
    const d = !inside || Math.abs(da[i] - db[i]) > ${tol} || Math.abs(da[i + 1] - db[i + 1]) > ${tol} || Math.abs(da[i + 2] - db[i + 2]) > ${tol} || Math.abs(da[i + 3] - db[i + 3]) > ${tol};
    if (d) { diff++; od.data[i] = 255; od.data[i + 1] = 0; od.data[i + 2] = 0; od.data[i + 3] = 255; }
    else { const g = Math.round(((da[i] + da[i + 1] + da[i + 2]) / 3) * 0.3 + 178); od.data[i] = g; od.data[i + 1] = g; od.data[i + 2] = g; od.data[i + 3] = 255; }
  }
  ox.putImageData(od, 0, 0);
  const blob = await out.convertToBlob({ type: "image/png" });
  const buf = new Uint8Array(await blob.arrayBuffer()); let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { percent: (diff / Math.max(1, w * h)) * 100, png: btoa(s), ref: { width: rb.naturalWidth, height: rb.naturalHeight } };
})()`;

/** Familias pedidas por la página que el navegador no pudo cargar (la captura usa la de respaldo). */
const missingFontsScript = `(async () => {
  await document.fonts.ready;
  const bad = new Set();
  for (const f of document.fonts) if (f.status === "error") bad.add(f.family.replace(/^["']|["']$/g, ""));
  return [...bad];
})()`;

async function runCase(s: Session, name: string): Promise<CaseResult> {
  const dir = join(FIXTURES, name);
  const result: CaseResult = { name, ok: false, maxDiff: await budgetOf(dir) };
  const html = await readFile(join(dir, "clip.html"), "utf8");
  const before = new Set(await topLevelIds(s));
  const errorsBefore = s.page.errors.length;
  await s.page.evaluate(pasteScript(html));
  const id = await until(async () => (await topLevelIds(s)).find((i) => !before.has(i)) ?? null, 60_000, 100);
  const images = await caseImages(dir);
  if (images.length) {
    const clicked = await until(() => s.page.evaluate<boolean>(pickFolderScript(images)), 10_000, 200).catch(() => false);
    if (!clicked) throw new Error("no apareció la acción «Elegir carpeta de imágenes»");
    // Espera al lote «Imágenes de Pen»: el aviso de resultado sustituye al de la acción.
    await until(() => s.page.evaluate<boolean>(`[...document.querySelectorAll("[role=status], [role=alert], div")].some((d) => /^Imágenes de Pen:/.test(d.textContent ?? ""))`), 30_000, 200);
    result.images = images.length;
  }
  result.missingFonts = await s.page.evaluate<string[]>(missingFontsScript);
  // Un respiro para que el canvas termine de cargar imágenes y fuentes.
  await new Promise((r) => setTimeout(r, 500));
  const shot = (await s.rpc("exportImage", { id, format: "png", scale: 1 })) as { data?: string; width?: number; height?: number };
  if (typeof shot.data !== "string") throw new Error("el editor no devolvió la captura");
  const png = shot.data.replace(/^data:[^,]+,/, "");
  await writeFile(join(dir, "jav.png"), Buffer.from(png, "base64"));
  Object.assign(result, { width: shot.width, height: shot.height });
  const ref = await readFile(join(dir, "ref.png")).catch(() => null);
  if (ref) {
    const d = await s.page.evaluate<{ percent: number; png: string; ref: { width: number; height: number } }>(
      diffScript(`data:image/png;base64,${png}`, `data:image/png;base64,${ref.toString("base64")}`, tolerance),
      120_000,
    );
    await writeFile(join(dir, "diff.png"), Buffer.from(d.png, "base64"));
    result.diffPercent = Math.round(d.percent * 100) / 100;
    result.ref = d.ref;
  }
  const errs = s.page.errors.slice(errorsBefore);
  if (errs.length) result.jsErrors = errs.slice(0, 3);
  result.ok = !errs.length && (result.diffPercent === undefined || result.diffPercent <= result.maxDiff);
  // La capa pegada se quita para que el siguiente caso empiece igual.
  await s.rpc("batch", { ops: [{ op: "delete", id }] }).catch(() => {});
  return result;
}

async function buildEditor(): Promise<string> {
  const out = await mkdtemp(join(tmpdir(), "jav-pen-dist-"));
  log("Compilando el editor (vite build)…");
  execFileSync(process.execPath, [join(ROOT, "node_modules", "vite", "bin", "vite.js"), "build", "--outDir", out, "--emptyOutDir", "--logLevel", "error"], { cwd: ROOT, stdio: asJson ? "ignore" : "inherit" });
  return out;
}

async function main(): Promise<number> {
  const cases = await listCases();
  if (cases.length === 0) {
    console.error(onlyCase ? `No hay caso «${onlyCase}» con clip.html en ${FIXTURES}.` : `No hay casos en ${FIXTURES}: guarda uno con scripts/pen-fixture.ts.`);
    return 1;
  }
  const distDir = flag("--no-build") ? undefined : await buildEditor();
  const doc = starterDocument() as JavDocument;
  // Una capa semilla lejos: el harness espera a que el mundo tenga hijos para dar el editor por abierto.
  doc.pages = [{ id: "p", name: "Pen", children: [{ id: "seed", type: "rect", x: -4000, y: -4000, width: 10, height: 10 }] }] as unknown as JavDocument["pages"];
  const s = await startSession({ docs: { pen: doc }, port, ...(distDir ? { distDir } : {}), width: 1600, height: 1000 });
  const results: CaseResult[] = [];
  try {
    // Copia de la caché de fuentes (el servidor de la sesión no sale a la red).
    await cp(fontsDir, join(dirname(s.docsDir), "fonts"), { recursive: true }).catch(() => log(`Sin caché de fuentes en ${fontsDir}: se usarán las de respaldo.`));
    await s.open();
    for (const name of cases) {
      log(`· ${name}`);
      try {
        results.push(await runCase(s, name));
      } catch (err) {
        results.push({ name, ok: false, maxDiff: await budgetOf(join(FIXTURES, name)), error: err instanceof Error ? err.message : String(err) });
      }
    }
  } finally {
    await s.close();
    if (distDir) await rm(distDir, { recursive: true, force: true });
  }
  const summary = { tolerance, cases: results };
  await writeFile(join(FIXTURES, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
  if (asJson) console.log(JSON.stringify(summary, null, 2));
  else {
    console.log("\ncaso                 tamaño        ref           % distinto  umbral  estado");
    for (const r of results) {
      const size = r.width ? `${r.width}×${r.height}` : "-";
      const ref = r.ref ? `${r.ref.width}×${r.ref.height}` : "sin ref.png";
      const pct = r.diffPercent === undefined ? "-" : `${r.diffPercent.toFixed(2)} %`;
      const state = r.error ? `ERROR: ${r.error}` : r.ok ? "ok" : r.jsErrors ? "errores JS" : "SUPERA";
      console.log(`${r.name.padEnd(20)} ${size.padEnd(13)} ${ref.padEnd(13)} ${pct.padStart(10)}  ${`${r.maxDiff} %`.padStart(6)}  ${state}`);
      if (r.missingFonts?.length) console.log(`  fuentes que no cargaron: ${r.missingFonts.join(", ")}`);
    }
    console.log(`\nCapturas y diferencias en ${FIXTURES}/<caso>/ (jav.png, diff.png); resumen en summary.json.`);
  }
  return results.every((r) => r.ok) ? 0 : 1;
}

process.exit(await main());
