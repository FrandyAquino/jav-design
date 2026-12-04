/**
 * Esquema de `report.json` de la fidelidad medida (spec 066 · D14) y comprobación de presupuestos.
 *
 * Una corrida incompleta **falla** siempre, con o sin presupuesto: fixture sin regiones, sin referencia
 * (sin puntuación), con errores de JS o con errores propios. Los presupuestos (`budgets.json`,
 * `budgets.ci.json`) se leen como JSON no confiable: se valida campo a campo y se rechazan claves que
 * no se conocen, nombres raros y claves de `Object.prototype`, para que una errata no apague un control.
 *
 * Dos clases de fallo (`FailureKind`): **integridad** (la corrida no prueba nada o filtró algo: importación o render
 * fallidos, canario en la respuesta, reserva inesperada, peticiones fuera de loopback, etapas o regiones que faltan,
 * presupuesto ausente) y **umbral** (un número medido por encima o por debajo de lo pedido: tiempos, nodos,
 * puntuaciones de píxeles, regiones objetivo). La integridad nunca es informativa; los umbrales sin calibrar en un
 * entorno (CI) pueden serlo con `--informational-budgets` (`exitCodeFor`).
 */
import type { Box, DiffResult, Hotspot, RegionScore } from "./pixelDiff.ts";

export const REPORT_VERSION = 1;
export const BUDGETS_VERSION = 1;

export type Extractor = "v1" | "v2";

export interface ReportRegion {
  name: string;
  box: Box;
  pixels: number;
  different: number;
  score: number;
  empty: boolean;
}

/** Comparación de una región `target` del manifiesto con la línea base de v1. */
export interface TargetResult {
  region: string;
  score: number | null;
  baseline: number | null;
  /** `null` si falta la puntuación actual o la de la línea base: no se puede afirmar nada. */
  improved: boolean | null;
}

export interface FixtureSizes {
  reference: { width: number; height: number } | null;
  render: { width: number; height: number } | null;
  /** Bytes del snapshot/árbol que devuelve el extractor. */
  snapshotBytes?: number;
  /** Caracteres del árbol serializado. */
  treeChars?: number;
}

export interface FixtureReport {
  fixture: string;
  extractor: Extractor;
  device?: string;
  query?: string;
  /** Puntuación total 0–100; `null` si no hubo referencia o render. */
  score: number | null;
  regions: ReportRegion[];
  /** Nombres de las peores regiones, peor primero. */
  worstRegions: string[];
  hotspots: Hotspot[];
  target: TargetResult[];
  /** ms por etapa (`launch`, `load`, `settle`, `snapshot`, `decode`, `parse`, `convert`, `applyOps`, …). */
  stagesMs: Record<string, number>;
  totalMs: number;
  sizes: FixtureSizes;
  /** Nodos creados en el documento. */
  nodes: number;
  /** Errores de JS de la página de referencia o del editor. */
  jsErrors: string[];
  /** Motivo de la reserva a v1, si la hubo (D5). */
  fallback: string | null;
  /**
   * Extractor que produjo `render.png` (la importación del editor, independiente de la del runner): las puntuaciones
   * de píxeles son suyas. `null` si no hubo render. Si no coincide con `extractor` (el del runner) la corrida es
   * incompleta: tiempos y píxeles serían de extractores distintos (`renderExtractorOf`).
   */
  renderExtractor: Extractor | null;
  /** Errores propios de la corrida (falta referencia, captura fallida, …). */
  errors: string[];
  /** Rutas relativas a la carpeta del informe. */
  files: { diff?: string; reference?: string; render?: string };
}

export interface WebCaptureReport {
  version: typeof REPORT_VERSION;
  createdAt: string;
  tolerance: number;
  environment?: Record<string, string | number | boolean | null>;
  fixtures: FixtureReport[];
}

export interface FixtureBudget {
  /** Puntuación total mínima. */
  minScore?: number;
  /** Puntuación mínima de cualquier región (número) o por región con nombre. */
  minRegionScore?: number | Record<string, number>;
  maxTotalMs?: number;
  maxNodes?: number;
  maxStageMs?: Record<string, number>;
  /** Exige que todas las regiones `target` mejoren a la línea base (fase 1). */
  requireTargetsImproved?: boolean;
}

export interface Budgets {
  version: typeof BUDGETS_VERSION;
  /** Se aplica a cada fixture y lo que diga el fixture lo sustituye campo a campo. */
  defaults?: FixtureBudget;
  fixtures: Record<string, FixtureBudget>;
}

/** `integrity`: la corrida no vale o filtró algo; `threshold`: un número medido fuera de su presupuesto. */
export type FailureKind = "integrity" | "threshold";

export interface BudgetFailure {
  fixture: string;
  kind: FailureKind;
  /** Métrica que falló (`score`, `region:cabecera`, `stage:decode`, `incomplete`, …). */
  check: string;
  message: string;
}

export interface CheckOptions {
  /** Un fixture con presupuesto que falta en el informe falla (por defecto sí; `--fixture` lo apaga). */
  requireAllBudgeted?: boolean;
}

// --- Construcción -------------------------------------------------------------------------------

/** Pasa las puntuaciones de `diffImages` al formato del informe (sin la máscara). */
export function scoresFromDiff(diff: DiffResult): Pick<FixtureReport, "score" | "regions" | "worstRegions" | "hotspots"> {
  const region = (r: RegionScore): ReportRegion => ({ name: r.name, box: { ...r.box }, pixels: r.pixels, different: r.different, score: r.score, empty: r.empty });
  return {
    score: diff.score,
    regions: diff.regions.map(region),
    worstRegions: diff.worstRegions.map((r) => r.name),
    hotspots: diff.hotspots.map((h) => ({ box: { ...h.box }, different: h.different, ratio: h.ratio })),
  };
}

/**
 * Compara las regiones `target` con la línea base. Mejora = supera la puntuación base en más de `minGain`
 * puntos; sin dato a un lado, `improved` es `null` (no se aprueba ni se suspende por adivinar).
 */
export function compareTargets(
  regions: readonly ReportRegion[],
  targets: readonly string[],
  baseline: readonly ReportRegion[] | undefined,
  minGain = 0,
): TargetResult[] {
  return targets.map((name) => {
    const current = regions.find((r) => r.name === name && !r.empty);
    const base = baseline?.find((r) => r.name === name && !r.empty);
    const score = current ? current.score : null;
    const baselineScore = base ? base.score : null;
    const improved = score === null || baselineScore === null ? null : score > baselineScore + minGain;
    return { region: name, score, baseline: baselineScore, improved };
  });
}

/** Motivos por los que un fixture cuenta como corrida incompleta (lista vacía = completo). */
export function incompleteReasons(fixture: FixtureReport): string[] {
  const reasons: string[] = [];
  if (fixture.regions.length === 0) reasons.push("sin regiones data-capture-region");
  for (const r of fixture.regions) if (r.empty) reasons.push(`la región «${r.name}» no cae dentro de la captura`);
  if (fixture.score === null || !Number.isFinite(fixture.score)) reasons.push("sin puntuación (falta referencia o render)");
  if (fixture.renderExtractor !== null && fixture.renderExtractor !== fixture.extractor) {
    reasons.push(`el render lo produjo ${fixture.renderExtractor} y el runner usó ${fixture.extractor}: las medidas no son del mismo extractor`);
  }
  if (fixture.jsErrors.length > 0) reasons.push(`${fixture.jsErrors.length} error(es) de JS: ${fixture.jsErrors[0]}`);
  for (const e of fixture.errors) reasons.push(e);
  return reasons;
}

// --- Presupuestos -------------------------------------------------------------------------------

const fmt = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/** Comprueba el informe contra los presupuestos y devuelve los fallos legibles (vacío = aprobado). */
export function checkBudgets(report: WebCaptureReport, budgets: Budgets, options: CheckOptions = {}): BudgetFailure[] {
  const failures: BudgetFailure[] = [];
  const push = (kind: FailureKind) => (fixture: string, check: string, message: string): void => {
    failures.push({ fixture, kind, check, message: `${fixture}: ${message}` });
  };
  const fail = push("integrity");
  const over = push("threshold");
  const seen = new Set<string>();

  if (report.fixtures.length === 0) fail("*", "incomplete", "el informe no tiene fixtures");

  for (const fx of report.fixtures) {
    if (seen.has(fx.fixture)) fail(fx.fixture, "duplicate", "aparece más de una vez en el informe");
    seen.add(fx.fixture);

    for (const reason of incompleteReasons(fx)) fail(fx.fixture, "incomplete", `corrida incompleta: ${reason}`);

    const own = Object.hasOwn(budgets.fixtures, fx.fixture) ? budgets.fixtures[fx.fixture] : undefined;
    if (!own && !budgets.defaults) {
      fail(fx.fixture, "budget", "no tiene presupuesto");
      continue;
    }
    const budget: FixtureBudget = { ...budgets.defaults, ...own };

    if (budget.minScore !== undefined && fx.score !== null && fx.score < budget.minScore) {
      over(fx.fixture, "score", `puntuación ${fmt(fx.score)} por debajo del mínimo ${fmt(budget.minScore)}`);
    }

    if (budget.minRegionScore !== undefined) {
      const perRegion = typeof budget.minRegionScore === "number" ? null : budget.minRegionScore;
      if (perRegion) {
        for (const [name, min] of Object.entries(perRegion)) {
          const region = fx.regions.find((r) => r.name === name);
          if (!region) fail(fx.fixture, `region:${name}`, `falta la región «${name}» que pide el presupuesto`);
          else if (region.score < min) over(fx.fixture, `region:${name}`, `región «${name}» con ${fmt(region.score)} por debajo de ${fmt(min)}`);
        }
      } else {
        const min = budget.minRegionScore as number;
        for (const region of fx.regions) {
          if (region.score < min) over(fx.fixture, `region:${region.name}`, `región «${region.name}» con ${fmt(region.score)} por debajo de ${fmt(min)}`);
        }
      }
    }

    if (budget.maxTotalMs !== undefined && !(fx.totalMs <= budget.maxTotalMs)) {
      over(fx.fixture, "totalMs", `${fmt(fx.totalMs)} ms en total por encima de ${fmt(budget.maxTotalMs)} ms`);
    }
    if (budget.maxNodes !== undefined && !(fx.nodes <= budget.maxNodes)) {
      over(fx.fixture, "nodes", `${fx.nodes} nodos por encima de ${budget.maxNodes}`);
    }
    if (budget.maxStageMs) {
      for (const [stage, max] of Object.entries(budget.maxStageMs)) {
        const value = Object.hasOwn(fx.stagesMs, stage) ? fx.stagesMs[stage] : undefined;
        if (value === undefined) fail(fx.fixture, `stage:${stage}`, `falta la etapa «${stage}» que pide el presupuesto`);
        else if (!(value <= max)) over(fx.fixture, `stage:${stage}`, `etapa «${stage}» con ${fmt(value)} ms por encima de ${fmt(max)} ms`);
      }
    }
    // Una página que `auto` sirvió con v1 por `preferV1` se compara consigo misma: igual a v1 por definición (ver
    // `servedByPlannedV1`), ni mejora ni empeora. Sin ese caso, falta de medida = integridad; sin mejora = umbral.
    if (budget.requireTargetsImproved && !servedByPlannedV1(fx)) {
      for (const t of fx.target) {
        if (t.improved === null) {
          fail(fx.fixture, `target:${t.region}`, `la región objetivo «${t.region}» no se puede comparar: ${missingMeasure(t)}`);
        } else if (!t.improved) {
          over(fx.fixture, `target:${t.region}`, `la región objetivo «${t.region}» no mejora (${fmt(t.score ?? 0)} frente a ${fmt(t.baseline ?? 0)} de la línea base)`);
        }
      }
    }
  }

  if (options.requireAllBudgeted !== false) {
    for (const name of Object.keys(budgets.fixtures)) {
      if (!seen.has(name)) fail(name, "missing", "tiene presupuesto pero no aparece en el informe");
    }
  }
  return failures;
}

/** Qué falta para comparar una región objetivo (`improved === null`). */
function missingMeasure(t: TargetResult): string {
  if (t.score === null && t.baseline === null) return "sin puntuación actual ni de v1";
  return t.score === null ? "sin puntuación actual" : "sin puntuación de v1 (corrida o línea base)";
}

/**
 * `auto` sirvió la página con v1 por decisión de rendimiento (`preferV1`: más de `V2_AUTO_MAX_ELEMENTS` elementos,
 * p. ej. `tabla`). Frente a v1 cuenta como **igual**: no es una regresión ni una medida que falte, y tampoco se le
 * puede exigir que mejore (es el mismo extractor). Cualquier otra reserva no entra aquí: es integridad en el check.
 */
export function servedByPlannedV1(fx: Pick<FixtureReport, "extractor" | "fallback" | "renderExtractor">): boolean {
  // Los píxeles son del render: solo cuenta como v1 si también el render salió de v1 (no basta con el runner).
  return fx.extractor === "v1" && fx.fallback === "preferV1" && fx.renderExtractor === "v1";
}

/**
 * Extractor de la importación del render (servidor aislado con `JAV_WEB_EXTRACTOR` = `mode`), deducido de su consola:
 * el importador solo escribe `[importar web] extractor v2 → …: <código>` cuando v2 no produjo el árbol (`importer.ts`).
 * `v1` pedido → v1; con un código de reserva → v1 (en `v2` forzado la importación además falla); sin él → v2.
 */
export function renderExtractorOf(mode: "v1" | "v2" | "auto", renderFallback: string | null): Extractor {
  return mode === "v1" || renderFallback !== null ? "v1" : "v2";
}

/** v2/auto frente a v1: puntuación total de los dos lados y de dónde sale la de v1. */
export interface VsV1 {
  score: number | null;
  v1: number | null;
  source: "corrida" | "baseline.v1";
}

export type V1Comparable = Pick<FixtureReport, "fixture" | "extractor" | "fallback" | "renderExtractor" | "target"> & { vsV1?: VsV1 };

/**
 * Criterio de fidelidad de la fase 1 frente al v1 **de la misma corrida** (`--extractor v1,auto` o `v1,v2`): total
 * ≥ v1 (umbral) y cada región `target` estrictamente mayor (umbral). Con `sameRunV1`, que falte cualquiera de esas
 * medidas (sin puntuación de un lado, v1 de la corrida sin dato para el fixture, región sin comparar) es integridad:
 * la comparación no se pudo hacer y no se aprueba por omisión. Sin v1 en la corrida solo se informa frente a la línea
 * base (otra máquina u otro Chrome): no hay fallos. Los fixtures servidos por v1 en `auto` por `preferV1` cuentan
 * como iguales a v1 (`servedByPlannedV1`).
 */
export function compareWithV1(reports: readonly V1Comparable[], sameRunV1: boolean): BudgetFailure[] {
  const out: BudgetFailure[] = [];
  if (!sameRunV1) return out;
  const push = (kind: FailureKind, fixture: string, check: string, message: string) => out.push({ fixture, kind, check, message: `${fixture}: ${message}` });
  for (const r of reports) {
    if (servedByPlannedV1(r)) continue;
    const vs = r.vsV1;
    if (!vs || vs.source !== "corrida" || vs.score === null || vs.v1 === null) {
      const why = !vs || vs.score === null ? "sin puntuación propia" : "sin puntuación de v1 en esta corrida";
      push("integrity", r.fixture, "vsV1", `no se puede comparar con v1 de la misma corrida (${why})`);
      continue;
    }
    if (vs.score < vs.v1) push("threshold", r.fixture, "vsV1", `puntuación ${vs.score.toFixed(2)} por debajo de v1 (${vs.v1.toFixed(2)})`);
    for (const t of r.target) {
      if (t.improved === null) push("integrity", r.fixture, `vsV1:${t.region}`, `la región objetivo «${t.region}» no se puede comparar con v1: ${missingMeasure(t)}`);
      else if (!t.improved) push("threshold", r.fixture, `vsV1:${t.region}`, `la región objetivo «${t.region}» no mejora a v1 (${t.score?.toFixed(2) ?? "—"} frente a ${t.baseline?.toFixed(2) ?? "—"})`);
    }
  }
  return out;
}

/**
 * Código de salida del check (2 queda para argumentos inválidos): 1 con cualquier fallo de integridad, siempre; 1 con
 * un umbral incumplido salvo `informationalThresholds`, que lo deja en 0 (el check lo imprime como aviso). 0 sin fallos.
 */
export function exitCodeFor(failures: readonly Pick<BudgetFailure, "kind">[], informationalThresholds: boolean): 0 | 1 {
  if (failures.some((f) => f.kind === "integrity")) return 1;
  if (failures.length && !informationalThresholds) return 1;
  return 0;
}

/** Fallos en texto, una línea por fallo, para la salida del check. */
export function formatFailures(failures: readonly BudgetFailure[]): string {
  return failures.map((f) => `✗ ${f.message}`).join("\n");
}

// --- Validación de JSON no confiable -----------------------------------------------------------

/** Error de validación con la ruta del campo, p. ej. `fixtures.dialogo.minScore`. */
export class BudgetsError extends Error {
  override name = "BudgetsError";
}

const NAME_RE = /^[A-Za-z0-9][\w.-]{0,63}$/;
const RESERVED = new Set(["__proto__", "constructor", "prototype"]);
const MAX_ENTRIES = 256;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function checkKeys(value: Record<string, unknown>, allowed: readonly string[], path: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new BudgetsError(`${path}: campo desconocido «${key}»`);
  }
}

function name(key: string, path: string): string {
  if (RESERVED.has(key) || !NAME_RE.test(key)) throw new BudgetsError(`${path}: nombre inválido «${key.slice(0, 80)}»`);
  return key;
}

function num(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new BudgetsError(`${path}: debe ser un número entre ${min} y ${max}`);
  }
  return value;
}

/** Diccionario sin prototipo: una clave nunca puede tocar `Object.prototype`. */
function numberMap(value: unknown, path: string, min: number, max: number): Record<string, number> {
  if (!isPlainObject(value)) throw new BudgetsError(`${path}: debe ser un objeto`);
  const keys = Object.keys(value);
  if (keys.length === 0) throw new BudgetsError(`${path}: no puede estar vacío`);
  if (keys.length > MAX_ENTRIES) throw new BudgetsError(`${path}: más de ${MAX_ENTRIES} entradas`);
  const out: Record<string, number> = Object.create(null) as Record<string, number>;
  for (const key of keys) out[name(key, path)] = num(value[key], `${path}.${key}`, min, max);
  return out;
}

const FIXTURE_KEYS = ["minScore", "minRegionScore", "maxTotalMs", "maxNodes", "maxStageMs", "requireTargetsImproved"] as const;
const MAX_MS = 10 * 60_000;
const MAX_NODES = 10_000_000;

function fixtureBudget(value: unknown, path: string): FixtureBudget {
  if (!isPlainObject(value)) throw new BudgetsError(`${path}: debe ser un objeto`);
  checkKeys(value, FIXTURE_KEYS, path);
  const out: FixtureBudget = {};
  if (value.minScore !== undefined) out.minScore = num(value.minScore, `${path}.minScore`, 0, 100);
  if (value.minRegionScore !== undefined) {
    out.minRegionScore = typeof value.minRegionScore === "number"
      ? num(value.minRegionScore, `${path}.minRegionScore`, 0, 100)
      : numberMap(value.minRegionScore, `${path}.minRegionScore`, 0, 100);
  }
  if (value.maxTotalMs !== undefined) out.maxTotalMs = num(value.maxTotalMs, `${path}.maxTotalMs`, 0, MAX_MS);
  if (value.maxNodes !== undefined) {
    const n = num(value.maxNodes, `${path}.maxNodes`, 0, MAX_NODES);
    if (!Number.isInteger(n)) throw new BudgetsError(`${path}.maxNodes: debe ser entero`);
    out.maxNodes = n;
  }
  if (value.maxStageMs !== undefined) out.maxStageMs = numberMap(value.maxStageMs, `${path}.maxStageMs`, 0, MAX_MS);
  if (value.requireTargetsImproved !== undefined) {
    if (typeof value.requireTargetsImproved !== "boolean") throw new BudgetsError(`${path}.requireTargetsImproved: debe ser booleano`);
    out.requireTargetsImproved = value.requireTargetsImproved;
  }
  return out;
}

/**
 * Valida `budgets.json` ya parseado (`JSON.parse`). Lanza `BudgetsError` con la ruta del primer campo
 * inválido; nunca devuelve un presupuesto parcial.
 */
export function parseBudgets(value: unknown): Budgets {
  if (!isPlainObject(value)) throw new BudgetsError("presupuestos: debe ser un objeto");
  checkKeys(value, ["version", "defaults", "fixtures", "$comment"], "presupuestos");
  if (value.version !== BUDGETS_VERSION) throw new BudgetsError(`presupuestos.version: debe ser ${BUDGETS_VERSION}`);
  if (value.$comment !== undefined && typeof value.$comment !== "string") throw new BudgetsError("presupuestos.$comment: debe ser texto");
  if (!isPlainObject(value.fixtures)) throw new BudgetsError("presupuestos.fixtures: debe ser un objeto");
  const keys = Object.keys(value.fixtures);
  if (keys.length > MAX_ENTRIES) throw new BudgetsError(`presupuestos.fixtures: más de ${MAX_ENTRIES} entradas`);
  const fixtures: Record<string, FixtureBudget> = Object.create(null) as Record<string, FixtureBudget>;
  for (const key of keys) {
    fixtures[name(key, "presupuestos.fixtures")] = fixtureBudget(value.fixtures[key], `presupuestos.fixtures.${key}`);
  }
  const out: Budgets = { version: BUDGETS_VERSION, fixtures };
  if (value.defaults !== undefined) out.defaults = fixtureBudget(value.defaults, "presupuestos.defaults");
  if (!out.defaults && keys.length === 0) throw new BudgetsError("presupuestos: sin fixtures ni defaults no controlan nada");
  return out;
}

/** Lee y valida el texto de un archivo de presupuestos. */
export function parseBudgetsJson(text: string): Budgets {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new BudgetsError(`presupuestos: JSON inválido (${(error as Error).message})`);
  }
  return parseBudgets(raw);
}
