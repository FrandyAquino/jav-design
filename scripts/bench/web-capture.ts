/**
 * Banco de la captura web (spec 066 · F0-T4; F1-T10 añade v2/auto). Por fixture del manifiesto (y por cada tamaño
 * de `tabla`) hace N corridas de `runCapture` (Chrome aislado por pipe, perfil temporal, solo `127.0.0.1:<puerto>`)
 * y resume ms por etapa, tamaños y bloqueo máximo del hilo principal.
 *
 *   npx tsx scripts/bench/web-capture.ts [--fixture a,b|iconos] [--iterations N] [--rows 100,2000,10000]
 *                                        [--extractor v1,v2,auto] [--warmup N] [--port 0|4880-4889] [--out x.json]
 *                                        [--simplify on,off] [--componentize on,off]
 *
 * - `--extractor v1,v2`: cada caso corre con cada extractor en el mismo proceso, uno detrás de otro (no se mezclan
 *   corridas de dos extractores en paralelo). La tabla final compara v2 con v1 por caso (p50 de `total` y de
 *   `extract`→`applyOps`) y cuenta las reservas por motivo (`auto`) o los fallos de v2 (`v2`).
 * - Escalado (spec 066 · F3-T8): `--simplify on,off` corre cada caso de v2/auto con y sin aplanar (sin aplanar = el
 *   hilo del decodificador con `noSimplifyHooks.ts`; v1 nunca aplana, así que solo corre `on`) y `--componentize on`
 *   convierte como la captura en vivo y comprueba la paridad de lo que se pinta (`componentParity.ts`). La tabla
 *   `escalado` compara nodos del árbol y del documento de cada caso con su `simplify off`.
 * - Sin red real: el servidor de fixtures escucha en 127.0.0.1 y la política del runner solo deja pasar su puerto;
 *   si el registro del servidor ve una petición que no viene de loopback, el banco sale con 1.
 * - Temporales: perfiles de Chrome y `JAV_PRIVATE_DIR` en una carpeta propia que se borra al terminar.
 * - p99 sale «insuficiente» con menos de `MIN_P99` muestras (política de `docs/sprints/performance.md`).
 * - Los tiempos son de Chrome headless en este proceso: no dicen nada del escritorio empaquetado ni de webs reales.
 *
 * Solo herramientas de desarrollo; nada de aquí entra en el producto.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { chromeVersion, findChrome } from "../benchmark/chrome.ts";
import { FIXTURE_ROOT, fixturePortProblem, startFixtureServer } from "../web-capture/fixtureServer.ts";
import {
  parseFixtureManifest,
  runCapture,
  RUNNER_EXTRACTORS,
  type ManifestFixture,
  type RunnerExtractor,
  type RunnerStage,
  type RunResult,
} from "../web-capture/runner.ts";
import { environment, MIN_P99, printTable, summarize, trackGc, type BenchResult, type Summary } from "./stats.ts";

// ── Argumentos ──────────────────────────────────────────────────────────────

/** Fixture cuyo tamaño se controla con `?filas=N` (el fixture lo acota a 1–50 000). */
const ROWS_FIXTURE = "tabla";
const DEFAULT_ROWS = [100, 2000, 10_000] as const;
const ROWS_RANGE = { min: 1, max: 50_000 } as const;
const MAX_ITERATIONS = 1000;
/**
 * Casos solo del banco (no están en el manifiesto: sin regiones ni presupuestos de píxeles). `iconos`: 35 SVG en
 * línea de 475 trazados (≈ 1,8 M caracteres de XML, dentro de los topes) para medir el bloqueo del hilo principal
 * por los SVG (spec 066 · #5). Se piden con `--fixture iconos`; no entran en la corrida por defecto.
 */
export const BENCH_ONLY_FIXTURES: readonly ManifestFixture[] = Object.freeze([
  { name: "iconos", file: "bench/iconos.html", device: "desktop", regions: [], target: [], canary: false },
  /**
   * `envoltorios` (spec 066 · F3-T8): marcado típico de una app de React/Next con envoltorios de un solo hijo sin
   * pintura (raíz de la app, contenedores, columnas, `<div><div>…`), 12 tarjetas y 24 filas repetidas. Es la página con
   * la que se mide el objetivo de D7 (30–60 % menos nodos) y la paridad de componentizar; los fixtures del manifiesto
   * casi no tienen envoltorios. Regiones para `check-web-capture.ts --fixture envoltorios` (sin presupuesto propio).
   */
  { name: "envoltorios", file: "bench/envoltorios.html", device: "desktop", regions: ["cabecera", "tarjetas", "lista"], target: [], canary: true },
  {
    name: "dashboard-metrics", file: "dashboard-metrics.html", device: "desktop", canary: false, target: [],
    regions: ["tarjeta", "icono", "metrica"].flatMap((region) => [1, 2, 3, 4].map((n) => `${region}-${n}`)),
  },
]);
const MAX_WARMUP = 20;

export interface BenchArgs {
  fixtures: string[] | null;
  iterations: number;
  warmup: number;
  rows: number[] | null;
  /** v1/v2/auto en el mismo proceso (spec 066 · F1-T10). */
  extractors: RunnerExtractor[];
  /** Aplanado del decodificador de v2 (spec 066 · F3-T8): `[true]` por defecto. */
  simplify: boolean[];
  /** Agrupar repeticiones como la captura en vivo (F3-T8): `[false]` por defecto. */
  componentize: boolean[];
  port: number;
  out: string | null;
  help: boolean;
}

export class ArgError extends Error {}

const FLAGS = ["--fixture", "--iterations", "--warmup", "--rows", "--extractor", "--port", "--out", "--simplify", "--componentize"] as const;
type Flag = (typeof FLAGS)[number];

function intIn(flag: string, raw: string, min: number, max: number): number {
  if (!/^\d+$/.test(raw)) throw new ArgError(`${flag} «${raw}» no es un entero.`);
  const n = Number(raw);
  if (n < min || n > max) throw new ArgError(`${flag} ${n} está fuera de ${min}–${max}.`);
  return n;
}

/** `on,off` → `[true, false]` (en ese orden, sin repetir). */
function onOffList(flag: string, raw: string): boolean[] {
  return list(flag, raw).map((v) => {
    if (v !== "on" && v !== "off") throw new ArgError(`${flag} «${v}»: usa on, off u on,off.`);
    return v === "on";
  });
}

function list(flag: string, raw: string): string[] {
  const parts = raw.split(",").map((s) => s.trim());
  if (!parts.length || parts.some((s) => !s)) throw new ArgError(`${flag} necesita una lista separada por comas sin huecos.`);
  const dup = parts.find((s, i) => parts.indexOf(s) !== i);
  if (dup) throw new ArgError(`${flag}: «${dup}» está repetido.`);
  return parts;
}

/** Puro: valida todo antes de abrir puertos o lanzar Chrome. El manifiesto se comprueba después. */
export function parseArgs(argv: readonly string[]): BenchArgs {
  const seen = new Map<Flag, string>();
  let help = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--help" || a === "-h") {
      help = true;
      continue;
    }
    const eq = a.indexOf("=");
    const name = eq > 0 ? a.slice(0, eq) : a;
    if (!(FLAGS as readonly string[]).includes(name)) throw new ArgError(`argumento desconocido: ${a} (usa --help).`);
    const flag = name as Flag;
    if (seen.has(flag)) throw new ArgError(`${flag} aparece dos veces.`);
    const value = eq > 0 ? a.slice(eq + 1) : argv[++i];
    if (value === undefined || value === "" || value.startsWith("--")) throw new ArgError(`${flag} necesita un valor.`);
    seen.set(flag, value);
  }
  const get = (f: Flag) => seen.get(f);

  const extractors = list("--extractor", get("--extractor") ?? "v1").map((e) => {
    if (!(RUNNER_EXTRACTORS as readonly string[]).includes(e)) {
      throw new ArgError(`--extractor «${e}» no existe; disponibles: ${RUNNER_EXTRACTORS.join(", ")}.`);
    }
    return e as RunnerExtractor;
  });
  const rawRows = get("--rows");
  const rows = rawRows ? list("--rows", rawRows).map((r) => intIn("--rows", r, ROWS_RANGE.min, ROWS_RANGE.max)) : null;
  const rawPort = get("--port");
  const port = rawPort ? intIn("--port", rawPort, 0, 65535) : 0;
  const portProblem = fixturePortProblem(port);
  if (portProblem) throw new ArgError(portProblem);
  const rawFixtures = get("--fixture");
  return {
    fixtures: rawFixtures ? list("--fixture", rawFixtures) : null,
    iterations: intIn("--iterations", get("--iterations") ?? "20", 1, MAX_ITERATIONS),
    warmup: intIn("--warmup", get("--warmup") ?? "1", 0, MAX_WARMUP),
    rows,
    extractors,
    simplify: onOffList("--simplify", get("--simplify") ?? "on"),
    componentize: onOffList("--componentize", get("--componentize") ?? "off"),
    port,
    out: get("--out") ?? null,
    help,
  };
}

const USAGE = `Uso: npx tsx scripts/bench/web-capture.ts [opciones]
  --fixture a,b         fixtures del manifiesto (por defecto, todos) o del banco (${BENCH_ONLY_FIXTURES.map((f) => f.name).join(", ")})
  --iterations N        corridas medidas por caso (1–${MAX_ITERATIONS}; 20 por defecto)
  --warmup N            corridas descartadas antes de medir (0–${MAX_WARMUP}; 1 por defecto)
  --rows 100,2000       tamaños de «${ROWS_FIXTURE}» (${ROWS_RANGE.min}–${ROWS_RANGE.max}; por defecto ${DEFAULT_ROWS.join(",")})
  --extractor v1,v2     extractores a comparar (${RUNNER_EXTRACTORS.join(", ")}; v1 por defecto)
  --simplify on,off     aplanar envoltorios en v2/auto (on por defecto; off = hilo sin aplanar, solo bancos)
  --componentize on,off agrupar repeticiones como la captura en vivo y comprobar la paridad (off por defecto)
  --port 0              puerto del servidor de fixtures (0 o 4880–4889)
  --out x.json          JSON del resultado (por defecto .factory/perf/web-capture-<fecha>.json)`;

// ── Casos ───────────────────────────────────────────────────────────────────

export interface BenchCase {
  /** `tabla@2000` para los tamaños; el nombre del manifiesto en los demás. */
  label: string;
  fixture: ManifestFixture;
  rows: number | null;
}

/**
 * Puro: fixtures del manifiesto × tamaños de `tabla`. Rechaza nombres que no existen y `--rows` sin `tabla`. Los
 * `liveOnly` (spec 066 · F2-T14: necesitan las cookies de la sesión en vivo) quedan fuera: headless fallarían; pedirlos
 * por nombre es un error de argumentos (los mide `check-live-capture.ts`).
 */
export function planCases(fullManifest: readonly ManifestFixture[], args: Pick<BenchArgs, "fixtures" | "rows">): BenchCase[] {
  const live = fullManifest.filter((f) => f.liveOnly).map((f) => f.name);
  const asked = (args.fixtures ?? []).filter((n) => live.includes(n));
  if (asked.length) throw new ArgError(`--fixture: ${asked.map((n) => `«${n}»`).join(", ")} solo se mide en vivo (check-live-capture.ts).`);
  const manifest = fullManifest.filter((f) => !f.liveOnly);
  const names = manifest.map((f) => f.name);
  const wanted = args.fixtures ?? names;
  const all = [...manifest, ...BENCH_ONLY_FIXTURES.filter((b) => !names.includes(b.name))];
  const unknown = wanted.filter((n) => !all.some((f) => f.name === n));
  if (unknown.length) throw new ArgError(`--fixture: no existe ${unknown.map((n) => `«${n}»`).join(", ")}; disponibles: ${all.map((f) => f.name).join(", ")}.`);
  if (args.rows && !wanted.includes(ROWS_FIXTURE)) throw new ArgError(`--rows solo se aplica a «${ROWS_FIXTURE}», que no está en --fixture.`);
  const cases: BenchCase[] = [];
  for (const name of wanted) {
    const fixture = all.find((f) => f.name === name)!;
    if (name !== ROWS_FIXTURE) {
      cases.push({ label: name, fixture, rows: null });
      continue;
    }
    for (const rows of args.rows ?? DEFAULT_ROWS) {
      cases.push({ label: `${name}@${rows}`, fixture: { ...fixture, query: `filas=${rows}` }, rows });
    }
  }
  return cases;
}

// ── Resumen ─────────────────────────────────────────────────────────────────

const SIZE_KEYS = ["treeChars", "snapshotBytes", "nodesCreated", "images", "imageBytes", "docJsonChars"] as const;
type SizeKey = (typeof SIZE_KEYS)[number];

export interface CaseReport {
  case: string;
  fixture: string;
  rows: number | null;
  extractor: RunnerExtractor;
  simplify: boolean;
  componentize: boolean;
  device: string;
  iterations: number;
  failures: { iteration: number; code: string }[];
  /** ms por etapa (solo las que aparecieron en alguna corrida). */
  stages: Partial<Record<RunnerStage, Summary>>;
  totalMs: Summary;
  sizes: Record<SizeKey, Summary>;
  /** `maxGapToConvertMs` = fila «≤ 16 ms» de D15 (de `extract` a `convert`, sin `applyOps`). */
  mainThread: { maxGapMs: Summary; maxGapToConvertMs: Summary; loopDelayMaxMs: Summary; windowMs: Summary };
  /** Extractor que produjo el árbol en cada corrida medida y motivos de reserva (solo códigos, D5). */
  extract: { produced: Record<string, number>; fallbacks: Record<string, number>; rawFallback: number; elements: Summary; workerStartupMs: Summary };
  /** Corridas medidas que coincidieron con al menos una pausa de GC del proceso del banco. */
  gc: { samplesWithGc: number; gcPauses: number; gcTotalMs: number };
  requests: { total: number; rejected: number; onlyLoopback: boolean };
  warnings: string[];
  /** Escalado (F3-T8): nodos del árbol web, envoltorios que quedarían por aplanar y, con `componentize`, la paridad. */
  scale: {
    treeNodes: Summary;
    flattenable: Summary;
    componentize: { components: Summary; instances: Summary; nodesPlain: Summary; parityMismatches: number; parityChecked: number; paritySubpixel: number; parityMaxSubpixel: number } | null;
  };
}

const round = (v: number) => Math.round(v * 1000) / 1000;
function tally(values: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of values) out[v] = (out[v] ?? 0) + 1;
  return out;
}
const errorCode = (e: unknown) =>
  typeof e === "object" && e !== null && "code" in e && typeof e.code === "string" ? e.code : e instanceof Error ? e.name : "error";

async function runCase(
  c: BenchCase,
  extractor: RunnerExtractor,
  scale: { simplify: boolean; componentize: boolean },
  opts: { server: Awaited<ReturnType<typeof startFixtureServer>>; chromePath: string; tmpRoot: string; iterations: number; warmup: number; signal: AbortSignal },
): Promise<CaseReport> {
  const run = () =>
    runCapture({ server: opts.server, fixture: c.fixture, extractor, chromePath: opts.chromePath, tmpRoot: opts.tmpRoot, signal: opts.signal, simplify: scale.simplify, componentize: scale.componentize });
  const failures: CaseReport["failures"] = [];
  for (let i = 0; i < opts.warmup; i++) {
    try {
      await run();
    } catch (e) {
      if (opts.signal.aborted) throw e;
      failures.push({ iteration: -(i + 1), code: errorCode(e) });
    }
  }
  const results: RunResult[] = [];
  const windows: { start: number; end: number }[] = [];
  const gc = trackGc();
  try {
    for (let i = 0; i < opts.iterations; i++) {
      const start = performance.now();
      try {
        results.push(await run());
        windows.push({ start, end: performance.now() });
      } catch (e) {
        if (opts.signal.aborted) throw e;
        failures.push({ iteration: i, code: errorCode(e) });
      }
      process.stderr.write(".");
    }
    // Los eventos de GC llegan asíncronos: ceder el bucle antes de leerlos.
    await new Promise((r) => setTimeout(r, 20));
  } finally {
    gc.stop();
  }

  const stages: CaseReport["stages"] = {};
  const stageNames = [...new Set(results.flatMap((r) => Object.keys(r.stages) as RunnerStage[]))];
  for (const s of stageNames) stages[s] = summarize(results.map((r) => r.stages[s]).filter((v): v is number => typeof v === "number"));
  const sizes = Object.fromEntries(SIZE_KEYS.map((k) => [k, summarize(results.map((r) => r.sizes[k]))])) as Record<SizeKey, Summary>;
  const log = results.map((r) => r.requests);
  return {
    case: c.label,
    fixture: c.fixture.name,
    rows: c.rows,
    extractor,
    simplify: scale.simplify,
    componentize: scale.componentize,
    device: c.fixture.device,
    iterations: opts.iterations,
    failures,
    stages,
    totalMs: summarize(results.map((r) => r.totalMs)),
    sizes,
    mainThread: {
      maxGapMs: summarize(results.map((r) => r.mainThread.maxGapMs)),
      maxGapToConvertMs: summarize(results.map((r) => r.mainThread.maxGapToConvertMs)),
      loopDelayMaxMs: summarize(results.map((r) => r.mainThread.loopDelay.max)),
      windowMs: summarize(results.map((r) => r.mainThread.windowMs)),
    },
    extract: {
      produced: tally(results.map((r) => r.extract.extractor ?? "ninguno")),
      fallbacks: tally(results.flatMap((r) => (r.extract.fallback ? [r.extract.fallback] : []))),
      rawFallback: results.reduce((s, r) => s + r.extract.rawFallback, 0),
      elements: summarize(results.flatMap((r) => (r.extract.elements === null ? [] : [r.extract.elements]))),
      workerStartupMs: summarize(results.flatMap((r) => (r.extract.workerStartupMs === null ? [] : [r.extract.workerStartupMs]))),
    },
    gc: {
      samplesWithGc: windows.filter((w) => gc.pauses.some((p) => p.start < w.end && p.start + p.duration > w.start)).length,
      gcPauses: gc.pauses.length,
      gcTotalMs: round(gc.pauses.reduce((s, p) => s + p.duration, 0)),
    },
    requests: {
      total: log.reduce((s, r) => s + r.count, 0),
      rejected: log.reduce((s, r) => s + r.rejected, 0),
      onlyLoopback: log.every((r) => r.onlyLoopback),
    },
    // Avisos del conversor: códigos fijos de `webImportOp`, sin texto de la página.
    warnings: [...new Set(results.flatMap((r) => r.warnings))],
    scale: {
      treeNodes: summarize(results.map((r) => r.scale.treeNodes)),
      flattenable: summarize(results.map((r) => r.scale.flattenable)),
      componentize: scale.componentize
        ? {
            components: summarize(results.map((r) => r.scale.componentize?.components ?? 0)),
            instances: summarize(results.map((r) => r.scale.componentize?.instances ?? 0)),
            nodesPlain: summarize(results.map((r) => r.scale.componentize?.nodesPlain ?? 0)),
            parityMismatches: results.reduce((s, r) => s + (r.scale.componentize?.parity.mismatches ?? 0), 0),
            parityChecked: results.reduce((s, r) => s + (r.scale.componentize?.parity.checked ?? 0), 0),
            paritySubpixel: results.reduce((s, r) => s + (r.scale.componentize?.parity.subpixel ?? 0), 0),
            parityMaxSubpixel: results.reduce((m, r) => Math.max(m, r.scale.componentize?.parity.maxSubpixel ?? 0), 0),
          }
        : null,
    },
  };
}

/** Etiqueta de un informe: `tabla@2000 · v2` más `sin aplanar`/`componentes` cuando no son los de por defecto. */
export function reportLabel(r: Pick<CaseReport, "case" | "extractor" | "simplify" | "componentize">): string {
  return `${r.case} · ${r.extractor}${r.simplify ? "" : " · sin aplanar"}${r.componentize ? " · comp." : ""}`;
}

/** Filas para `printTable`: etapas, total y bloqueo del hilo. `gc%` es por corrida completa, no por etapa. */
export function tableRows(reports: readonly CaseReport[]): BenchResult[] {
  const rows: BenchResult[] = [];
  for (const r of reports) {
    const gc = { samplesWithGc: r.gc.samplesWithGc, gcPauses: r.gc.gcPauses, gcTotalMs: r.gc.gcTotalMs, p99WithoutGc: "insuficiente" as const };
    const prefix = reportLabel(r);
    const push = (name: string, s: Summary) => {
      if (s.n) rows.push({ name: `${prefix} · ${name}`, ...s, gc });
    };
    for (const [stage, s] of Object.entries(r.stages)) if (s) push(stage, s);
    push("total", r.totalMs);
    push("hilo: bloqueo máx", r.mainThread.maxGapMs);
    push("hilo: bloqueo hasta convert", r.mainThread.maxGapToConvertMs);
  }
  return rows;
}

function printSizes(reports: readonly CaseReport[]) {
  const pad = (v: unknown, w: number) => String(v).padStart(w);
  console.log(`\n${"caso".padEnd(26)} ${pad("snapshot B", 11)} ${pad("árbol (car.)", 13)} ${pad("nodos", 7)} ${pad("imágenes", 9)} ${pad("doc (car.)", 11)} ${pad("hilo≤conv p50", 14)} ${pad("máx", 7)} ${pad("fallos", 7)}  extractor / reservas`);
  for (const r of reports) {
    const s = r.sizes;
    const produced = Object.entries(r.extract.produced).map(([k, v]) => `${k}×${v}`).join(" ");
    const fallbacks = Object.entries(r.extract.fallbacks).map(([k, v]) => `${k}×${v}`).join(" ");
    console.log(
      `${reportLabel(r).slice(0, 26).padEnd(26)} ${pad(s.snapshotBytes.p50, 11)} ${pad(s.treeChars.p50, 13)} ${pad(s.nodesCreated.p50, 7)} ${pad(s.images.p50, 9)} ${pad(s.docJsonChars.p50, 11)} ${pad(r.mainThread.maxGapToConvertMs.p50, 14)} ${pad(r.mainThread.maxGapToConvertMs.max, 7)} ${pad(r.failures.length, 7)}  ${produced}${fallbacks ? ` / ${fallbacks}` : ""}`,
    );
  }
}

/** p50 de una etapa (o `null`). */
const p50 = (r: CaseReport, stage: RunnerStage): number | null => r.stages[stage]?.p50 ?? null;
/** Ventana `extract` → `applyOps` (lo que cambia entre extractores; `launch`/`load`/`settle` son los mismos). */
const workP50 = (r: CaseReport): number | null => {
  const parts = (["extract", "parse", "imageRefs", "convert", "applyOps"] as const).map((s) => p50(r, s));
  return parts.every((v) => v !== null) ? round(parts.reduce<number>((a, v) => a + v!, 0)) : null;
};

export interface ExtractorComparison {
  case: string;
  extractor: RunnerExtractor;
  componentize: boolean;
  totalP50: number;
  totalV1P50: number;
  /** (total / total v1 − 1) × 100. Criterio de la fase 1: ≤ 10. */
  totalDeltaPct: number;
  workP50: number | null;
  workV1P50: number | null;
}

/** Puro: compara cada caso de `v2`/`auto` con el de `v1` del mismo banco (p50). */
export function compareWithV1(reports: readonly CaseReport[]): ExtractorComparison[] {
  const out: ExtractorComparison[] = [];
  for (const r of reports) {
    if (r.extractor === "v1" || !r.totalMs.n || !r.simplify) continue;
    const base = reports.find((b) => b.case === r.case && b.extractor === "v1" && b.componentize === r.componentize && b.totalMs.n);
    if (!base) continue;
    out.push({
      case: r.case,
      extractor: r.extractor,
      componentize: r.componentize,
      totalP50: r.totalMs.p50,
      totalV1P50: base.totalMs.p50,
      totalDeltaPct: round((r.totalMs.p50 / base.totalMs.p50 - 1) * 100),
      workP50: workP50(r),
      workV1P50: workP50(base),
    });
  }
  return out;
}

export interface ScaleComparison {
  case: string;
  extractor: RunnerExtractor;
  componentize: boolean;
  /** p50 de nodos del árbol web sin y con aplanado y reducción (%). */
  treeNodesOff: number;
  treeNodesOn: number;
  treeReductionPct: number;
  /** p50 de nodos del documento sin y con aplanado y reducción (%). */
  docNodesOff: number;
  docNodesOn: number;
  docReductionPct: number;
  /** p50 de `total` sin y con aplanado (ms). */
  totalOffP50: number;
  totalOnP50: number;
}

/** Puro: cada caso de v2/auto con aplanado frente al mismo sin aplanar (p50; mismo `componentize`). */
export function compareSimplify(reports: readonly CaseReport[]): ScaleComparison[] {
  const out: ScaleComparison[] = [];
  const pct = (off: number, on: number) => (off > 0 ? round((1 - on / off) * 100) : 0);
  for (const on of reports) {
    if (!on.simplify || on.extractor === "v1" || !on.totalMs.n) continue;
    const off = reports.find((b) => b.case === on.case && b.extractor === on.extractor && b.componentize === on.componentize && !b.simplify && b.totalMs.n);
    if (!off) continue;
    out.push({
      case: on.case,
      extractor: on.extractor,
      componentize: on.componentize,
      treeNodesOff: off.scale.treeNodes.p50,
      treeNodesOn: on.scale.treeNodes.p50,
      treeReductionPct: pct(off.scale.treeNodes.p50, on.scale.treeNodes.p50),
      docNodesOff: off.sizes.nodesCreated.p50,
      docNodesOn: on.sizes.nodesCreated.p50,
      docReductionPct: pct(off.sizes.nodesCreated.p50, on.sizes.nodesCreated.p50),
      totalOffP50: off.totalMs.p50,
      totalOnP50: on.totalMs.p50,
    });
  }
  return out;
}

function printScale(reports: readonly CaseReport[], rows: readonly ScaleComparison[]) {
  const pad = (v: unknown, w: number) => String(v ?? "—").padStart(w);
  if (rows.length) {
    console.log(`\n${"escalado (aplanar)".padEnd(30)} ${pad("árbol off", 10)} ${pad("on", 7)} ${pad("−%", 7)} ${pad("doc off", 8)} ${pad("on", 7)} ${pad("−%", 7)} ${pad("total off", 10)} ${pad("on", 8)}`);
    for (const c of rows) {
      console.log(
        `${`${c.case} · ${c.extractor}${c.componentize ? " · comp." : ""}`.slice(0, 30).padEnd(30)} ${pad(c.treeNodesOff, 10)} ${pad(c.treeNodesOn, 7)} ${pad(c.treeReductionPct, 7)} ${pad(c.docNodesOff, 8)} ${pad(c.docNodesOn, 7)} ${pad(c.docReductionPct, 7)} ${pad(c.totalOffP50, 10)} ${pad(c.totalOnP50, 8)}`,
      );
    }
  }
  const grouped = reports.filter((r) => r.scale.componentize);
  if (grouped.length) {
    console.log(`\n${"componentizar".padEnd(30)} ${pad("componentes", 12)} ${pad("instancias", 11)} ${pad("doc sin agrupar", 16)} ${pad("doc", 7)} ${pad("paridad (distintos/comparados)", 31)} ${pad("< 1 px (máx.)", 16)}`);
    for (const r of grouped) {
      const g = r.scale.componentize!;
      console.log(
        `${reportLabel(r).slice(0, 30).padEnd(30)} ${pad(g.components.p50, 12)} ${pad(g.instances.p50, 11)} ${pad(g.nodesPlain.p50, 16)} ${pad(r.sizes.nodesCreated.p50, 7)} ${pad(`${g.parityMismatches}/${g.parityChecked}`, 31)} ${pad(`${g.paritySubpixel} (${g.parityMaxSubpixel})`, 16)}`,
      );
    }
  }
}

function printComparison(rows: readonly ExtractorComparison[]) {
  if (!rows.length) return;
  const pad = (v: unknown, w: number) => String(v ?? "—").padStart(w);
  console.log(`\n${"caso".padEnd(26)} ${pad("total p50", 10)} ${pad("v1 p50", 10)} ${pad("Δ %", 8)} ${pad("extract→applyOps", 17)} ${pad("v1", 8)}  ≤ v1 + 10 %`);
  for (const c of rows) {
    console.log(
      `${`${c.case} · ${c.extractor}${c.componentize ? " · comp." : ""}`.slice(0, 26).padEnd(26)} ${pad(c.totalP50, 10)} ${pad(c.totalV1P50, 10)} ${pad(c.totalDeltaPct, 8)} ${pad(c.workP50, 17)} ${pad(c.workV1P50, 8)}  ${c.totalDeltaPct <= 10 ? "sí" : "NO"}`,
    );
  }
}

/** Puro: combinaciones de escalado de un extractor. v1 no aplana: solo `simplify: true` (el árbol es el mismo). */
export function scaleVariants(extractor: RunnerExtractor, args: Pick<BenchArgs, "simplify" | "componentize">): { simplify: boolean; componentize: boolean }[] {
  const simplify = extractor === "v1" ? [true] : args.simplify;
  return simplify.flatMap((s) => args.componentize.map((c) => ({ simplify: s, componentize: c })));
}

// ── Principal ───────────────────────────────────────────────────────────────

async function main(): Promise<number> {
  let args: BenchArgs;
  let cases: BenchCase[];
  try {
    args = parseArgs(process.argv.slice(2));
    if (args.help) {
      console.log(USAGE);
      return 0;
    }
    const manifest = parseFixtureManifest(JSON.parse(await readFile(join(FIXTURE_ROOT, "manifest.json"), "utf8")));
    cases = planCases(manifest, args);
  } catch (e) {
    console.error(e instanceof ArgError ? e.message : `bench web-capture: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }

  let chromePath: string;
  try {
    chromePath = findChrome();
  } catch (e) {
    console.error(`bench web-capture: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }

  const root = resolve(import.meta.dirname, "../..");
  const out = args.out ? resolve(args.out) : join(root, ".factory", "perf", `web-capture-${new Date().toISOString().slice(0, 10)}.json`);
  const tmp = await mkdtemp(join(tmpdir(), "jav-bench-web-capture-"));
  // Nada del banco debe leer ni escribir el directorio privado real de la persona.
  process.env.JAV_PRIVATE_DIR = join(tmp, "private");
  const tmpRoot = join(tmp, "chrome");
  await mkdir(tmpRoot, { recursive: true, mode: 0o700 });

  const controller = new AbortController();
  const onSignal = () => controller.abort();
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  const server = await startFixtureServer({ port: args.port });
  const reports: CaseReport[] = [];
  let interrupted = false;
  try {
    for (const c of cases) {
      for (const extractor of args.extractors) {
        for (const scale of scaleVariants(extractor, args)) {
          process.stderr.write(`▶ ${reportLabel({ case: c.label, extractor, ...scale })} `);
          reports.push(await runCase(c, extractor, scale, { server, chromePath, tmpRoot, iterations: args.iterations, warmup: args.warmup, signal: controller.signal }));
          process.stderr.write("\n");
        }
      }
    }
  } catch (e) {
    if (!controller.signal.aborted) throw e;
    interrupted = true;
    process.stderr.write("\ninterrumpido: se guarda lo medido hasta ahora.\n");
  } finally {
    await server.close();
    await rm(tmp, { recursive: true, force: true });
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }

  const env = environment();
  const chrome = chromeVersion(chromePath);
  console.log(`\nweb-capture · ${chrome ?? "Chrome ?"} · ${env.cpu} · ${env.node} · ${env.commit} · ${args.iterations} corridas (+${args.warmup} de calentamiento)`);
  console.log(`ms por etapa; p99 «insuficiente» con < ${MIN_P99} muestras; gc% = corridas con una pausa de GC del banco.\n`);
  printTable(tableRows(reports));
  printSizes(reports);
  const comparison = compareWithV1(reports);
  printComparison(comparison);
  const scaleComparison = compareSimplify(reports);
  printScale(reports, scaleComparison);
  const parityMismatches = reports.reduce((s, r) => s + (r.scale.componentize?.parityMismatches ?? 0), 0);

  const failures = reports.reduce((s, r) => s + r.failures.length, 0);
  const offLoopback = reports.filter((r) => !r.requests.onlyLoopback).map((r) => r.case);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(
    out,
    JSON.stringify(
      {
        env: { ...env, chrome, nodeMaxRssKiB: process.resourceUsage().maxRSS },
        config: { iterations: args.iterations, warmup: args.warmup, extractors: args.extractors, simplify: args.simplify, componentize: args.componentize, cases: cases.map((c) => c.label), port: args.port, interrupted },
        results: reports,
        comparison,
        scaleComparison,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(`\n${out}`);
  if (offLoopback.length) console.error(`peticiones fuera de loopback en: ${offLoopback.join(", ")}`);
  if (failures) console.error(`${failures} corridas fallidas (ver «failures» en el JSON).`);
  if (parityMismatches) console.error(`componentizar: ${parityMismatches} nodo(s) se pintarían distinto (ver «scale.componentize» en el JSON).`);
  return interrupted || failures || offLoopback.length || parityMismatches ? 1 : 0;
}

// Solo al ejecutarlo: las pruebas importan `planCases` sin lanzar el banco.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main();
