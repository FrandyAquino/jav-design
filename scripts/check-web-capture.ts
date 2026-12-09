/**
 * Fidelidad medida de la captura web (spec 066 · D14, F0-T5; F1-T10 añade `--extractor`).
 *
 *   npx tsx scripts/check-web-capture.ts [--fixture a,b] [--port 4880] [--server-port N] [--budgets archivo.json]
 *     [--out .factory/web-capture] [--dist dist] [--extractor auto|v1|v2|v1,v2] [--update-baseline]
 *     [--informational-budgets | --informational-node-budgets] [--simplify on|off|on,off] [--componentize on|off]
 *
 * Escalado (spec 066 · F3-T8): `--simplify on,off` repite cada extractor v2/auto sin aplanar (servidor aislado y hilo
 * del runner con `noSimplifyHooks.ts`; v1 no aplana y solo corre una vez) en `<out>/<extractor>-sin-aplanar/` y exige
 * que aplanar no baje la puntuación más de 0,5 puntos (`scaleReport.ts · compareSimplify`); la corrida sin aplanar no
 * se compara con presupuestos ni con v1 ni graba línea base (solo integridad). `--componentize on` convierte en el
 * runner como la captura en vivo y exige paridad de lo que se pinta (`componentParity.ts`; «Importar web…» por el WS
 * no componentiza, así que los píxeles no pueden medirlo). `--fixture envoltorios` añade el fixture del banco con
 * envoltorios típicos de framework (`bench/web-capture.ts · BENCH_ONLY_FIXTURES`): sin presupuesto propio, solo
 * integridad y los criterios de escalado.
 *
 * Extractor (D5): el render pasa por el servidor real, así que el extractor se elige con `JAV_WEB_EXTRACTOR` del
 * servidor aislado; el runner en el mismo proceso usa el mismo modo. Por defecto `auto` (lo que usa el producto).
 * Con varios extractores, cada uno escribe en `<out>/<extractor>/` y, además de sus presupuestos, v2/auto se comparan
 * con el v1 de la misma corrida (`compareWithV1`): puntuación total ≥ v1 y cada región `target` estrictamente mayor
 * (fase 1) son umbrales; que falte la medida de uno de los dos lados es integridad. Un fixture que `auto` sirvió con v1
 * por `preferV1` cuenta como igual a v1 (ni fallo ni medida que falte). Sin v1 en la corrida, las regiones `target` se
 * comparan con `baseline.v1.json` y la puntuación total solo se informa. CI corre `--extractor v1,auto`.
 * Presupuestos: `budgets.json`/`budgets.ci.json` son los de v2 (el camino por defecto). Una corrida `v1` solo exige
 * estar completa. En `v2`/`auto`, una reserva a v1 (runner o servidor) cuenta como corrida incompleta: nunca se
 * aprueba en silencio con el árbol de v1. Única excepción: `preferV1` en `auto` (decisión de rendimiento de F1-T10
 * para páginas de más de `V2_AUTO_MAX_ELEMENTS` elementos), que se imprime y queda en `fallback`.
 * Runner e importación del editor son dos importaciones independientes: `renderExtractor` registra el extractor que
 * produjo `render.png` (del modo y del código de reserva de la consola del servidor aislado) y es el que cuenta para
 * los píxeles; si no coincide con el del runner, la corrida es incompleta (integridad), y `preferV1` solo exime de la
 * comparación con v1 cuando también el render salió de v1.
 *
 * Por fixture del manifiesto: captura de referencia en una pestaña de Chrome aislada (`reference.ts`), render de Jav
 * (importación por el WS del editor como «Tú» y exportación del frame a 1×, `render.ts`), diferencia de píxeles total y
 * por región (`pixelDiff.ts`) y tiempos por etapa del importador en el mismo proceso (`runner.ts`). Escribe
 * `report.json` y, por fixture, `reference.png`, `render.png` y `diff.png`.
 *
 * Sale con 1 si hay un fallo de **integridad** (errores de JS, corrida incompleta: importación o render fallidos,
 * fixture sin regiones, región del manifiesto que falta, sin referencia, peticiones fuera de 127.0.0.1, canario en la
 * respuesta, reserva a v1 inesperada, etapa que pide el presupuesto y no existe) o un **umbral** no cumplido (tiempos,
 * nodos, puntuaciones de píxeles, regiones objetivo y v2 frente a v1); con 2 si los argumentos no sirven.
 * `--informational-budgets` deja los umbrales como aviso (sale con 0 si solo fallan ellos) y la integridad sigue
 * siendo obligatoria: es lo que usa CI mientras `budgets.ci.json` no esté calibrado en su runner. `--update-baseline` escribe `scripts/web-capture/baseline.v1.json` (v1) o
 * `baseline.v2.json` (v2/auto) solo si la corrida de ese extractor está completa.
 *
 * Aislamiento: servidor de fixtures en 127.0.0.1 (4880–4889), servidor de Jav y Chrome del editor en puertos libres
 * comprobados con `safePorts`, documentos, `JAV_PRIVATE_DIR`, perfiles y caché de fuentes temporales y sin red real.
 * SIGINT/SIGTERM cancelan la corrida y esperan el cierre de sus recursos antes de salir con 130/143.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { cpus, loadavg, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { assertSafePorts } from "./safePorts.ts";
import { ROOT } from "./benchmark/harness.ts";
import { FIXTURE_FONT_ROUTES, FIXTURE_PORT_RANGE, FIXTURE_ROOT, fixturePortProblem, startFixtureServer } from "./web-capture/fixtureServer.ts";
import { captureReference, type ReferenceCapture } from "./web-capture/reference.ts";
import { startRenderSession, type RenderResult } from "./web-capture/render.ts";
import { parseFixtureManifest, runCapture, RUNNER_EXTRACTORS, type ManifestFixture, type RunnerExtractor, type RunResult, type RunnerScale } from "./web-capture/runner.ts";
import { BENCH_ONLY_FIXTURES } from "./bench/web-capture.ts";
import { noSimplifyExecArgv } from "./web-capture/noSimplifyHooks.ts";
import { compareSimplify, MAX_SCORE_LOSS, parityFailures, type SimplifyComparison, type SimplifySide } from "./web-capture/scaleReport.ts";
import { decodePng, encodePng, type RgbaImage } from "./web-capture/png.ts";
import { DEFAULT_TOLERANCE, diffImages, type Region } from "./web-capture/pixelDiff.ts";
import {
  REPORT_VERSION, checkBudgets, compareTargets, compareWithV1, exitCodeFor, incompleteReasons, renderExtractorOf, parseBudgetsJson, scoresFromDiff,
  type BudgetFailure, type Budgets, type FixtureReport, type ReportRegion, type VsV1, type WebCaptureReport,
} from "./web-capture/report.ts";

const HERE = join(ROOT, "scripts", "web-capture");
export const BASELINE_V1 = join(HERE, "baseline.v1.json");
export const BASELINE_V2 = join(HERE, "baseline.v2.json");
const DEFAULT_BUDGETS = join(HERE, "budgets.json");

// ── Argumentos ──────────────────────────────────────────────────────────────

const FLAGS = new Set(["--fixture", "--port", "--server-port", "--budgets", "--out", "--dist", "--extractor", "--simplify", "--componentize"]);
const args = new Map<string, string>();
let updateBaseline = false;
let informationalBudgets = false;
let informationalNodeBudgets = false;
for (let i = 2; i < process.argv.length; i++) {
  const key = process.argv[i]!;
  if (key === "--update-baseline") {
    updateBaseline = true;
    continue;
  }
  if (key === "--informational-budgets") {
    informationalBudgets = true;
    continue;
  }
  if (key === "--informational-node-budgets") {
    informationalNodeBudgets = true;
    continue;
  }
  const value = process.argv[i + 1];
  if (!FLAGS.has(key) || value === undefined || value.startsWith("--") || args.has(key)) {
    console.error("Opciones: [--fixture a,b] [--port 4880] [--server-port N] [--budgets archivo.json] [--out carpeta] [--dist carpeta] [--extractor auto|v1|v2|v1,v2] [--update-baseline] [--informational-budgets | --informational-node-budgets] [--simplify on|off|on,off] [--componentize on|off]");
    process.exit(2);
  }
  args.set(key, value);
  i++;
}
const fixturePort = Number(args.get("--port") ?? FIXTURE_PORT_RANGE.min);
const portProblem = fixturePortProblem(fixturePort);
if (portProblem) {
  console.error(`--port: ${portProblem}`);
  process.exit(2);
}
if (fixturePort !== 0) assertSafePorts({ "--port": fixturePort });
const serverPort = args.has("--server-port") ? Number(args.get("--server-port")) : undefined;
if (serverPort !== undefined) assertSafePorts({ "--server-port": serverPort });
const out = resolve(args.get("--out") ?? join(ROOT, ".factory", "web-capture"));
const budgetsPath = resolve(args.get("--budgets") ?? DEFAULT_BUDGETS);
const extractorList = (args.get("--extractor") ?? "auto").split(",").map((s) => s.trim());
if (
  !extractorList.length ||
  extractorList.some((e) => !(RUNNER_EXTRACTORS as readonly string[]).includes(e)) ||
  new Set(extractorList).size !== extractorList.length
) {
  console.error(`--extractor: lista de ${RUNNER_EXTRACTORS.join(", ")} sin repetir`);
  process.exit(2);
}
// v1 primero: así v2/auto se comparan con el v1 de la misma corrida.
const extractors = [...extractorList].sort((a, b) => (a === "v1" ? -1 : b === "v1" ? 1 : 0)) as RunnerExtractor[];
const simplifyList = (args.get("--simplify") ?? "on").split(",").map((s) => s.trim());
if (!simplifyList.length || simplifyList.some((v) => v !== "on" && v !== "off") || new Set(simplifyList).size !== simplifyList.length) {
  console.error("--simplify: on, off u on,off");
  process.exit(2);
}
// Con aplanado primero: es la corrida del producto (presupuestos, v1, línea base).
const simplifyModes = [true, false].filter((v) => simplifyList.includes(v ? "on" : "off"));
const componentizeArg = args.get("--componentize") ?? "off";
if (componentizeArg !== "on" && componentizeArg !== "off") {
  console.error("--componentize: on u off");
  process.exit(2);
}
const componentize = componentizeArg === "on";

// ── Manifiesto, presupuestos y línea base ──────────────────────────────────

const rawManifest: unknown = JSON.parse(await readFile(join(FIXTURE_ROOT, "manifest.json"), "utf8"));
// Spec 066 · F2-T14: los fixtures `liveOnly` necesitan la sesión del navegador en vivo (cookies); headless fallarían.
// Los mide `check-live-capture.ts`; aquí no existen.
const manifestFixtures = parseFixtureManifest(rawManifest).filter((f) => !f.liveOnly);
const wanted = args.get("--fixture")?.split(",").map((s) => s.trim()).filter(Boolean);
// Fixtures del banco con regiones (F3-T8: `envoltorios`): solo si se piden por nombre; sin presupuesto propio.
const extraFixtures = BENCH_ONLY_FIXTURES.filter((f) => f.regions.length >= 2 && !manifestFixtures.some((m) => m.name === f.name));
const extraNames = new Set(extraFixtures.filter((f) => wanted?.includes(f.name)).map((f) => f.name));
const all = [...manifestFixtures, ...extraFixtures.filter((f) => extraNames.has(f.name))];
const list = wanted ? all.filter((f) => wanted.includes(f.name) || wanted.includes(f.file)) : all;
if (!list.length || (wanted && list.length !== wanted.length)) {
  console.error(`--fixture: ninguno o alguno no coincide (${wanted?.join(", ") ?? ""}); hay ${all.map((f) => f.name).join(", ")}`);
  process.exit(2);
}
for (const f of list) {
  if (f.font && !(f.font.path in FIXTURE_FONT_ROUTES)) {
    console.error(`${f.name}: la fuente ${f.font.path} no es una ruta virtual del servidor de fixtures`);
    process.exit(2);
  }
}

/** Cadenas secretas por fixture (`secrets` del manifiesto) más el canario común: nunca en la respuesta del WS. */
function secretsOf(name: string): string[] {
  const body = typeof rawManifest === "object" && rawManifest !== null ? (rawManifest as Record<string, unknown>) : {};
  const entry = Object.hasOwn(body, name) ? body[name] : undefined;
  const raw = typeof entry === "object" && entry !== null ? (entry as Record<string, unknown>).secrets : undefined;
  const own = Array.isArray(raw) ? raw.filter((s): s is string => typeof s === "string" && s.length >= 6) : [];
  return ["CANARIO-066", ...own];
}

let budgets: Budgets | null = null;
try {
  budgets = parseBudgetsJson(await readFile(budgetsPath, "utf8"));
} catch (e) {
  const missing = (e as NodeJS.ErrnoException).code === "ENOENT";
  // Sin `--budgets` explícito y al grabar la línea base, la primera corrida puede no tener presupuestos todavía.
  if (!(missing && !args.has("--budgets") && updateBaseline)) {
    console.error(`presupuestos (${budgetsPath}): ${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  }
}

interface BaselineFixture {
  score: number | null;
  regions: ReportRegion[];
}
interface Baseline {
  version: 1;
  extractor: "v1" | "v2";
  createdAt: string;
  tolerance: number;
  environment: Record<string, string | number>;
  fixtures: Record<string, BaselineFixture>;
}
async function readBaseline(path: string): Promise<Baseline | null> {
  try {
    const raw = JSON.parse(await readFile(path, "utf8")) as Baseline;
    return raw && raw.version === 1 && typeof raw.fixtures === "object" ? raw : null;
  } catch {
    return null;
  }
}
const baseline = await readBaseline(BASELINE_V1);
const baselineV2 = await readBaseline(BASELINE_V2);

function environment(chrome: string): Record<string, string | number> {
  let commit = "desconocido";
  try {
    commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
  } catch {}
  return {
    chrome,
    cpu: cpus()[0]?.model ?? "?",
    cores: cpus().length,
    memGB: Math.round(totalmem() / 1024 ** 3),
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    commit,
  };
}

// ── Corrida ─────────────────────────────────────────────────────────────────

/**
 * Informe de un fixture con notas de la medida (p. ej. comparación a escala reducida) y el scroll de la referencia:
 * `fixture` es el que dejó el estado vivo y `captured` el de la captura y las cajas de las regiones (página entera =
 * (0, 0), como el importador; ver la cabecera de `reference.ts`).
 */
type CheckFixtureReport = FixtureReport & {
  /** Modo pedido (`JAV_WEB_EXTRACTOR`); `extractor` es el que produjo el árbol del runner. */
  mode: RunnerExtractor;
  /** Aplanado del decodificador de v2 (F3-T8): `false` = servidor e hilo con `noSimplifyHooks.ts`. */
  simplify: boolean;
  /** Escalado medido por el runner (nodos del árbol, envoltorios por aplanar, componentizar y su paridad). */
  scale?: RunnerScale;
  /** Motivo de reserva que el servidor aislado escribió en su consola al importar por el WS (D5). */
  renderFallback: string | null;
  /** v2/auto frente a v1 de la misma corrida (o la línea base v1): puntuación total. */
  vsV1?: VsV1;
  notes: string[];
  referenceScroll?: { mode: "origin" | "fixture"; fixture: { x: number; y: number }; captured: { x: number; y: number } };
};

/**
 * El editor no exporta más de `CAPTURE_LIMITS.maxSide` px por lado (`screenshot.ts · fitScale`): un frame más grande
 * llega reducido por un factor entero (1440×16000 → 360×4000). Se reduce la referencia con un filtro de caja del mismo
 * factor para comparar lo mismo; `null` si los tamaños no encajan con un factor entero (se compara tal cual y los
 * píxeles sobrantes cuentan como distintos).
 */
function downscaleFactor(reference: RgbaImage, render: RgbaImage): number | null {
  if (render.width >= reference.width || render.width === 0 || render.height === 0) return null;
  const k = reference.width / render.width;
  if (!Number.isInteger(k) || reference.height !== render.height * k) return null;
  return k;
}

function boxDownscale(image: RgbaImage, k: number): RgbaImage {
  const width = image.width / k;
  const height = image.height / k;
  const data = new Uint8Array(width * height * 4);
  const area = k * k;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let dy = 0; dy < k; dy++) {
        let i = ((y * k + dy) * image.width + x * k) * 4;
        for (let dx = 0; dx < k; dx++, i += 4) {
          r += image.data[i]!;
          g += image.data[i + 1]!;
          b += image.data[i + 2]!;
          a += image.data[i + 3]!;
        }
      }
      const o = (y * width + x) * 4;
      data[o] = Math.round(r / area);
      data[o + 1] = Math.round(g / area);
      data[o + 2] = Math.round(b / area);
      data[o + 3] = Math.round(a / area);
    }
  }
  return { width, height, data };
}

const round = (v: number) => Math.round(v * 1000) / 1000;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

function emptyReport(fixture: ManifestFixture, mode: RunnerExtractor, simplify: boolean): CheckFixtureReport {
  return {
    mode,
    simplify,
    renderFallback: null,
    notes: [],
    fixture: fixture.name,
    extractor: mode === "v1" ? "v1" : "v2",
    device: fixture.device,
    ...(fixture.query ? { query: fixture.query } : {}),
    score: null,
    regions: [],
    worstRegions: [],
    hotspots: [],
    target: [],
    stagesMs: {},
    totalMs: 0,
    sizes: { reference: null, render: null },
    nodes: 0,
    jsErrors: [],
    fallback: null,
    renderExtractor: null,
    errors: [],
    files: {},
  };
}

/** Puntuación de un fixture de una corrida anterior de esta misma invocación (v1 primero). */
const byExtractor = new Map<RunnerExtractor, CheckFixtureReport[]>();

const interruption = new AbortController();
const { signal } = interruption;
let interruptCode: 130 | 143 | undefined;
function interrupt(name: "SIGINT" | "SIGTERM") {
  if (signal.aborted) return;
  interruptCode = name === "SIGINT" ? 130 : 143;
  const reason = new Error(`Captura web interrumpida (${name})`);
  console.error(reason.message);
  interruption.abort(reason);
}
process.on("SIGINT", interrupt);
process.on("SIGTERM", interrupt);

async function runExtractor(mode: RunnerExtractor, simplify: boolean, dirOut: string): Promise<{ reports: CheckFixtureReport[]; chrome: string }> {
  signal.throwIfAborted();
  await mkdir(dirOut, { recursive: true });
  const reports: CheckFixtureReport[] = [];
  const sameRunV1 = mode === "v1" ? undefined : byExtractor.get("v1");
  const tag = simplify ? mode : `${mode} · sin aplanar`;
  let session: Awaited<ReturnType<typeof startRenderSession>> | null = null;
  let chromeVersion = "";
  signal.throwIfAborted();
  const server = await startFixtureServer({ port: fixturePort });
  try {
    session = await startRenderSession({
      extractor: mode,
      signal,
      ...(simplify ? {} : { serverExecArgv: noSimplifyExecArgv() }),
      ...(serverPort ? { serverPort } : {}),
      ...(args.has("--dist") ? { distDir: resolve(args.get("--dist")!) } : {}),
    });
    chromeVersion = session.chromeVersion;
    for (const fixture of list) {
      signal.throwIfAborted();
      const report = emptyReport(fixture, mode, simplify);
      reports.push(report);
      const dir = join(dirOut, fixture.name);
      await mkdir(dir, { recursive: true });
      const since = server.mark();
      console.log(`· ${fixture.name} · ${tag}`);

      let reference: ReferenceCapture | null = null;
      let render: RenderResult | null = null;
      let run: RunResult | null = null;
      try {
        reference = await captureReference({ server, fixture, signal });
        report.jsErrors.push(...reference.jsErrors.map((e) => `referencia: ${e}`));
        if (reference.blocked > 0) report.errors.push(`la referencia intentó ${reference.blocked} petición(es) fuera del servidor de fixtures`);
        report.stagesMs.reference = reference.ms.total;
        report.referenceScroll = {
          mode: reference.pageScroll,
          fixture: reference.fixtureScroll,
          captured: { x: reference.page.scrollX, y: reference.page.scrollY },
        };
        if (reference.pageScroll === "origin" && (reference.fixtureScroll.x !== 0 || reference.fixtureScroll.y !== 0)) {
          report.notes.push(
            `el fixture dejó el scroll de página en (${reference.fixtureScroll.x}, ${reference.fixtureScroll.y}); la referencia de página entera se mide y captura en (0, 0), como el importador (v1 hace scrollTo(0, 0) y v2 no depende del scroll): lo fijo, la capa superior y ::backdrop se puntúan donde se ven sin scroll`,
          );
        }
        // Versión completa de `Browser.getVersion` (el agente de usuario del editor la trae reducida: 158.0.0.0).
        if (reference.chromeVersion) chromeVersion = reference.chromeVersion;
      } catch (e) {
        report.errors.push(`referencia: ${message(e)}`);
      }
      signal.throwIfAborted();
      try {
        render = await session.render({ url: server.url(fixture.file, fixture.query), device: fixture.device, signal });
        report.jsErrors.push(...render.jsErrors.map((e) => `editor: ${e}`));
        report.stagesMs.editorImport = render.ms.import;
        report.stagesMs.editorExport = render.ms.export;
        report.nodes = render.summary.nodes;
        report.renderFallback = render.fallback;
        report.renderExtractor = renderExtractorOf(mode, render.fallback);
        const leaked = secretsOf(fixture.name).filter((s) => render!.rawReply.includes(s));
        if (leaked.length) report.errors.push(`la respuesta de web:imported contiene ${leaked.length} canario(s)`);
      } catch (e) {
        report.errors.push(`render: ${message(e)}`);
      }
      signal.throwIfAborted();
      try {
        run = await runCapture({ server, fixture, extractor: mode, simplify, componentize, signal });
        report.scale = run.scale;
        for (const [stage, ms] of Object.entries(run.stages)) if (typeof ms === "number") report.stagesMs[stage] = ms;
        report.stagesMs.mainThreadMaxGap = run.mainThread.maxGapMs;
        report.stagesMs.mainThreadMaxGapToConvert = run.mainThread.maxGapToConvertMs;
        report.totalMs = run.totalMs;
        report.sizes.treeChars = run.sizes.treeChars;
        if (run.extract.snapshotBytes !== null) report.sizes.snapshotBytes = run.extract.snapshotBytes;
        if (run.extract.extractor) report.extractor = run.extract.extractor;
        report.fallback = run.extract.fallback;
        if (!render) report.nodes = run.sizes.nodesCreated;
      } catch (e) {
        report.errors.push(`runner: ${message(e)}`);
      }
      signal.throwIfAborted();
      // D5: en v2/auto una reserva no se aprueba en silencio (CI vería v1 con presupuestos de v2).
      // Excepción explícita: `preferV1` en `auto` no es un fallo sino la decisión de rendimiento de F1-T10 (página de
      // más de `V2_AUTO_MAX_ELEMENTS`, p. ej. `tabla` con 2000 filas); queda en `fallback` y en la consola.
      if (mode !== "v1") {
        const planned = (r: string | null) => mode === "auto" && r === "preferV1";
        if (report.fallback && !planned(report.fallback)) report.errors.push(`reserva a v1 en el runner: ${report.fallback}`);
        if (report.renderFallback && !planned(report.renderFallback)) report.errors.push(`reserva a v1 en el servidor: ${report.renderFallback}`);
        if (planned(report.fallback)) console.log(`  ${fixture.name}: auto eligió v1 por tamaño (preferV1)`);
      }
      // Ninguna petición fuera de loopback, ni en la referencia ni en las dos importaciones (registro del servidor).
      if (!server.onlyLoopback(since)) report.errors.push("el servidor de fixtures recibió peticiones que no venían de 127.0.0.1");

      if (reference) {
        await writeFile(join(dir, "reference.png"), reference.png);
        report.files.reference = `${fixture.name}/reference.png`;
        const found = new Set(reference.regions.map((r) => r.name));
        for (const name of fixture.regions) if (!found.has(name)) report.errors.push(`falta la región «${name}» del manifiesto en la página`);
      }
      if (render) {
        await writeFile(join(dir, "render.png"), render.png);
        report.files.render = `${fixture.name}/render.png`;
      }
      if (reference && render) {
        try {
          let refImg: RgbaImage = decodePng(reference.png);
          const renderImg: RgbaImage = decodePng(render.png);
          report.sizes.reference = { width: refImg.width, height: refImg.height };
          report.sizes.render = { width: renderImg.width, height: renderImg.height };
          const k = downscaleFactor(refImg, renderImg);
          if (k) {
            refImg = boxDownscale(refImg, k);
            report.notes.push(`el editor exportó el frame a 1/${k} (tope de ${Math.max(renderImg.width, renderImg.height)} px por lado); se compara con la referencia reducida 1/${k} con filtro de caja`);
          }
          const scale = k ?? 1;
          const regions: Region[] = reference.regions.map((r) => ({
            name: r.name,
            box: { x: r.clip.x / scale, y: r.clip.y / scale, width: r.clip.width / scale, height: r.clip.height / scale },
          }));
          const diff = diffImages(refImg, renderImg, { regions, mask: true, tolerance: DEFAULT_TOLERANCE });
          Object.assign(report, scoresFromDiff(diff));
          if (diff.mask) {
            await writeFile(join(dir, "diff.png"), encodePng(diff.mask, { level: 6 }));
            report.files.diff = `${fixture.name}/diff.png`;
          }
          // Regiones objetivo: contra el v1 de esta corrida si lo hay; si no, contra la línea base v1.
          const v1 = sameRunV1?.find((r) => r.fixture === fixture.name);
          report.target = compareTargets(report.regions, fixture.target, v1 && v1.score !== null ? v1.regions : baseline?.fixtures[fixture.name]?.regions);
          if (mode !== "v1" && simplify) {
            const v1Score = v1 && v1.score !== null ? v1.score : baseline?.fixtures[fixture.name]?.score ?? null;
            report.vsV1 = { score: report.score, v1: v1Score, source: v1 && v1.score !== null ? "corrida" : "baseline.v1" };
          }
        } catch (e) {
          report.errors.push(`puntuación: ${message(e)}`);
        }
      }
      const sc = report.scale;
      if (sc) {
        const comp = sc.componentize ? ` · ${sc.componentize.components} comp. + ${sc.componentize.instances} inst. · paridad ${sc.componentize.parity.mismatches}/${sc.componentize.parity.checked} (< 1 px: ${sc.componentize.parity.subpixel})` : "";
        console.log(`  árbol ${sc.treeNodes} nodos · por aplanar ${sc.flattenable}${comp}`);
      }
      const regionLine = report.regions.map((r) => `${r.name} ${r.score.toFixed(2)}`).join(" · ");
      const vs = report.vsV1 && report.vsV1.v1 !== null ? ` | v1 ${report.vsV1.v1.toFixed(2)}` : "";
      console.log(`  ${report.score === null ? "sin puntuación" : report.score.toFixed(2)}${vs}${regionLine ? ` | ${regionLine}` : ""} | ${round(report.totalMs)} ms runner · ${report.stagesMs.editorImport ?? "?"} ms editor · ${report.nodes} nodos · ${report.extractor}${report.fallback ? ` (reserva ${report.fallback})` : ""}`);
      for (const note of report.notes) console.log(`  · ${note}`);
      for (const reason of incompleteReasons(report)) console.log(`  ✗ ${reason}`);
    }
  } finally {
    try {
      await session?.close();
    } finally {
      await server.close();
    }
  }
  if (simplify) byExtractor.set(mode, reports);
  return { reports, chrome: chromeVersion };
}

let exitCode: 0 | 1 = 0;
const runs: { mode: RunnerExtractor; simplify: boolean }[] = extractors.flatMap((mode) => (mode === "v1" ? [true] : simplifyModes).map((simplify) => ({ mode, simplify })));
/** Corridas por extractor con y sin aplanar, para `compareSimplify` (F3-T8). */
const bySimplify = new Map<string, CheckFixtureReport[]>();
for (const { mode, simplify } of runs) {
  if (signal.aborted) break;
  const label = simplify ? mode : `${mode}-sin-aplanar`;
  const dirOut = runs.length > 1 ? join(out, label) : out;
  const result = await runExtractor(mode, simplify, dirOut).catch((err: unknown) => {
    if (!signal.aborted || err !== signal.reason) throw err;
    return null;
  });
  if (!result || signal.aborted) break;
  const { reports, chrome } = result;
  bySimplify.set(`${mode}\0${simplify}`, reports);
  const report: WebCaptureReport = {
    version: REPORT_VERSION,
    createdAt: new Date().toISOString(),
    tolerance: DEFAULT_TOLERANCE,
    environment: { ...environment(chrome), extractor: mode, simplify, componentize, loadAvg: loadavg().map((v) => Math.round(v * 100) / 100).join(" ") },
    fixtures: reports,
  };
  const incomplete = reports.flatMap((r) => incompleteReasons(r).map((reason) => `${r.fixture}: corrida incompleta: ${reason}`));
  // Los presupuestos versionados son los del camino por defecto (v2): una corrida v1 solo tiene que estar completa.
  // Sin aplanar (F3-T8) y los fixtures del banco (sin presupuesto propio) tampoco: solo integridad.
  const useBudgets = budgets !== null && mode !== "v1" && simplify;
  const budgeted = reports.filter((r) => !extraNames.has(r.fixture));
  const integrityOnly = (list: readonly CheckFixtureReport[]): BudgetFailure[] =>
    list.flatMap((r) => incompleteReasons(r).map((reason) => ({ fixture: r.fixture, kind: "integrity" as const, check: "incomplete", message: `${r.fixture}: corrida incompleta: ${reason}` })));
  const failures: BudgetFailure[] = useBudgets
    ? [...(budgeted.length ? checkBudgets({ ...report, fixtures: budgeted }, budgets!, { requireAllBudgeted: !wanted }) : []), ...integrityOnly(reports.filter((r) => extraNames.has(r.fixture)))]
    : integrityOnly(reports);
  if (componentize) failures.push(...parityFailures(reports.map((r) => ({ fixture: r.fixture, parity: r.scale?.componentize?.parity ?? null })), label));
  // v2/auto frente al v1 de esta corrida (`compareWithV1`). Una región objetivo que ya marcó el presupuesto
  // (`requireTargetsImproved`, `target:<región>`) no se repite como `vsV1:<región>`: es la misma comparación.
  const budgetTargets = new Set(failures.filter((f) => f.check.startsWith("target:")).map((f) => `${f.fixture}\0${f.check.slice(7)}`));
  const vsV1 = compareWithV1(mode === "v1" || !simplify ? [] : budgeted, mode !== "v1" && byExtractor.has("v1"))
    .filter((f) => !(f.check.startsWith("vsV1:") && budgetTargets.has(`${f.fixture}\0${f.check.slice(5)}`)));
  const problems = [...failures, ...vsV1];
  const informational = problems.filter(p => p.kind === "threshold" && (informationalBudgets || (informationalNodeBudgets && p.check === "nodes")));
  const required = problems.filter(p => !informational.includes(p));
  await writeFile(join(dirOut, "report.json"), `${JSON.stringify({ ...report,
    validation: { required, informational, informationalBudgets, informationalNodeBudgets },
  }, null, 2)}\n`);
  if (signal.aborted) break;

  if (updateBaseline && !simplify) {
    console.log(`No se graba línea base sin aplanar (${label}): la línea base es la del producto.`);
  } else if (updateBaseline) {
    if (incomplete.length) {
      console.error(`No se graba la línea base ${mode}: la corrida está incompleta.`);
    } else {
      const v = mode === "v1" ? "v1" : "v2";
      const path = v === "v1" ? BASELINE_V1 : BASELINE_V2;
      const old = v === "v1" ? baseline : baselineV2;
      const prev = old && !wanted ? null : old;
      const fixtures: Record<string, BaselineFixture> = { ...(prev?.fixtures ?? {}) };
      for (const r of budgeted) fixtures[r.fixture] = { score: r.score, regions: r.regions };
      const next: Baseline = { version: 1, extractor: v, createdAt: report.createdAt, tolerance: DEFAULT_TOLERANCE, environment: environment(chrome), fixtures };
      await writeFile(path, `${JSON.stringify(next, null, 2)}\n`);
      console.log(`Línea base ${v} grabada en ${path}`);
    }
  }

  console.log(`Informe ${label}: ${join(dirOut, "report.json")}`);
  const integrity = problems.filter((p) => p.kind === "integrity");
  const thresholds = required.filter((p) => p.kind === "threshold");
  if (integrity.length) console.error(integrity.map((p) => `✗ [integridad] ${p.message}`).join("\n"));
  if (thresholds.length) {
    console.error(thresholds.map((p) => `✗ [umbral] ${p.message}`).join("\n"));
  }
  if (informational.length) {
    console.error(informational.map(p => `! [umbral, informativo] ${p.message}`).join("\n"));
    if (informationalBudgets && process.env.GITHUB_ACTIONS === "true") {
      console.log(`::warning title=Captura web (${label})::${informational.length} umbral(es) sin cumplir (informativo hasta calibrar budgets.ci.json)`);
    }
  }
  const code = exitCodeFor(required, false);
  if (code) exitCode = 1;
  console.log(
    integrity.length
      ? `✗ Fidelidad medida (${label}): fallos de integridad.`
      : thresholds.length || informational.length
        ? `${code ? "✗" : "!"} Fidelidad medida (${label}): ${thresholds.length} umbral(es) fallidos y ${informational.length} informativo(s).`
        : `✓ Fidelidad medida (${label}): todo en orden.`,
  );
}

// ── Escalado: con aplanado frente a sin aplanar (F3-T8) ──────────────────────

const sideOf = (r: CheckFixtureReport): SimplifySide => ({ fixture: r.fixture, score: r.score, nodes: r.nodes, treeNodes: r.scale?.treeNodes ?? null, regions: r.regions });
const pct = (v: number | null) => (v === null ? "—" : `${v.toFixed(1)} %`);
for (const mode of extractors) {
  if (signal.aborted) break;
  const on = bySimplify.get(`${mode}\0true`);
  const off = bySimplify.get(`${mode}\0false`);
  if (!on || !off) continue;
  const { rows, failures } = compareSimplify(on.map(sideOf), off.map(sideOf), mode);
  const scaleOut = join(out, `escalado-${mode}.json`);
  await writeFile(scaleOut, `${JSON.stringify({ createdAt: new Date().toISOString(), maxScoreLoss: MAX_SCORE_LOSS, loadAvg: loadavg(), rows }, null, 2)}\n`);
  console.log(`\nEscalado ${mode} (aplanar frente a sin aplanar; pérdida máx. ${MAX_SCORE_LOSS}):`);
  for (const r of rows as SimplifyComparison[]) {
    const worst = r.worstRegion ? ` · peor región ${r.worstRegion.name} ${r.worstRegion.delta >= 0 ? "+" : ""}${r.worstRegion.delta.toFixed(3)}` : "";
    console.log(
      `  ${r.fixture.padEnd(14)} puntuación ${r.scoreOff?.toFixed(3) ?? "—"} → ${r.scoreOn?.toFixed(3) ?? "—"} (${r.scoreDelta === null ? "—" : `${r.scoreDelta >= 0 ? "+" : ""}${r.scoreDelta.toFixed(3)}`})${worst} · árbol ${r.treeNodesOff ?? "—"} → ${r.treeNodesOn ?? "—"} (−${pct(r.treeReductionPct)}) · documento ${r.nodesOff} → ${r.nodesOn} (−${pct(r.nodesReductionPct)})`,
    );
  }
  console.log(`  ${scaleOut}`);
  const integrity = failures.filter((p) => p.kind === "integrity");
  const thresholds = failures.filter((p) => p.kind === "threshold");
  if (integrity.length) console.error(integrity.map((p) => `✗ [integridad] ${p.message}`).join("\n"));
  if (thresholds.length) console.error(thresholds.map((p) => `${informationalBudgets ? "!" : "✗"} [umbral${informationalBudgets ? ", informativo" : ""}] ${p.message}`).join("\n"));
  if (exitCodeFor(failures, informationalBudgets)) exitCode = 1;
}
process.exit(interruptCode ?? exitCode);
