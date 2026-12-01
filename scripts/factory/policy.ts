/**
 * Política de la fábrica: riesgo, carriles de revisión, comprobaciones obligatorias, guardas de
 * transición y decisión del gate. Es código, no opinión de un modelo: el director (la sesión que
 * coordina) propone transiciones y esta política las acepta o las rechaza con un motivo.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { atLeast, dedupe } from "./findings.ts";
import {
  isHuman,
  isReadOnly,
  PAUSED,
  REVISIT_FROM,
  latestArtifact,
  receiptsFor,
  gateReviewsFor,
  reviewsFor,
  type GateDecision,
  type GateName,
  type JobSnapshot,
  type JobState,
  type Lane,
  type Risk,
  type Severity,
} from "./model.ts";

export const POLICY_VERSION = "1";
export const DEFAULT_MAX_REPAIRS = 2;
/** Modo rápido (`new --rapido`): una sola ronda de correcciones; lo que quede va al informe como pendiente. */
export const RAPID_MAX_REPAIRS = 1;
/** Severidad a partir de la cual un hallazgo abierto bloquea (la fábrica corrige altas y medias). */
export const BLOCK_AT: Severity = "medium";
export const LARGE_DIFF_LINES = 800;
export const LARGE_DIFF_FILES = 30;

/** Carriles de revisión → agentes existentes de .claude/agents (todos sin Edit/Write). */
export const LANE_AGENTS: Record<string, string> = {
  "code-review": "jav-code-reviewer",
  design: "jav-design-critic",
  security: "jav-security-reviewer",
};

/** Búsqueda segura en los mapas de arriba: sin claves del prototipo (`constructor`, `__proto__`). */
export function lookup<T>(map: Record<string, T>, key: string | undefined): T | undefined {
  return key !== undefined && Object.hasOwn(map, key) ? map[key] : undefined;
}

/**
 * Roles que pueden registrar ejecuciones, con los agentes que los cubren hoy. `direction` y `adversarial`
 * son opcionales y no son carriles: su informe no cuenta para el gate (solo lo hacen los de LANE_AGENTS).
 */
export const ROLE_AGENTS: Record<string, readonly string[]> = {
  "spec-writer": ["jav-spec-writer"],
  direction: ["jav-design-director", "jav-reference-analyst"],
  builder: ["jav-ux-designer", "jav-ui-engineer", "jav-motion-designer", "jav-performance-engineer", "director"],
  qa: ["jav-qa", "director"],
  adversarial: ["jav-design-breaker"],
  "code-review": ["jav-code-reviewer"],
  design: ["jav-design-critic"],
  security: ["jav-security-reviewer"],
};

/** Catálogo cerrado de comprobaciones (los comandos de AGENTS.md): nada se ejecuta fuera de aquí. */
export const CHECKS = ["typecheck", "test", "build", "ui-shots"] as const;
export type CheckName = (typeof CHECKS)[number];

const SECURITY_PATHS = [
  /^AGENTS\.md$/,
  /^CLAUDE\.md$/,
  /^docs\/jav-factory\//,
  /^src\/server\//,
  /^src\/core\/export\//,
  /^src\/core\/agents\/settings\.ts$/,
  /^src\/core\/model\/safe\.ts$/,
  /^desktop\//,
  /^scripts\//,
  /^\.claude\//,
  /^package(-lock)?\.json$/,
  /^vite\.config\.ts$/,
];
// AGENTS.md, CLAUDE.md y la guía de la fábrica son reglas para los agentes: cambiarlas es riesgo alto.
const RULE_PATHS = [/^AGENTS\.md$/, /^CLAUDE\.md$/, /^docs\/jav-factory\//];
const HIGH_RISK_PATHS = [...RULE_PATHS, /^src\/server\//, /^desktop\//, /^scripts\//, /^\.claude\//, /^package(-lock)?\.json$/, /^src\/core\/model\/safe\.ts$/, /^src\/core\/agents\/settings\.ts$/];
const MEDIUM_RISK_PATHS = [/^src\/core\//, /^vite\.config\.ts$/, /^tsconfig\.json$/];
const EDITOR_PATHS = [/^src\/editor\//];
const BUILD_PATHS = [/^src\/editor\//, /^src\/core\//, /^vite\.config\.ts$/, /^desktop\//, /^package(-lock)?\.json$/];

// Modo rápido: seguridad si el diff toca servidor, procesos (escritorio), lo que escribe en disco (export) o las
// fronteras de confianza que el modo normal también vigila: saneadores, permisos de agentes, dependencias y las
// reglas con las que la fábrica se juzga a sí misma (un cambio rápido no puede relajar su propio gate sin revisión).
const RAPID_SECURITY_PATHS = [
  /^src\/server\//,
  /^desktop\//,
  /^src\/core\/export\//,
  /^src\/core\/model\/safe\.ts$/,
  /^src\/core\/agents\/settings\.ts$/,
  /^package(-lock)?\.json$/,
  /^scripts\/factory(\.ts|\/)/,
  /^\.claude\//,
  ...RULE_PATHS,
];

const any = (files: readonly string[], patterns: RegExp[]) => files.filter((f) => patterns.some((re) => re.test(f)));

export function classifyRisk(files: readonly string[], diffLines: number): { risk: Risk; reasons: string[]; humanApproval: string[] } {
  const reasons: string[] = [];
  const humanApproval: string[] = [];
  const high = any(files, HIGH_RISK_PATHS);
  const medium = any(files, MEDIUM_RISK_PATHS);
  if (high.length) {
    reasons.push(`toca servidor, procesos, escritorio, dependencias o permisos de agentes: ${preview(high)}`);
    humanApproval.push(`riesgo alto (${preview(high)})`);
  } else if (medium.length) reasons.push(`toca core: ${preview(medium)}`);
  if (diffLines > LARGE_DIFF_LINES || files.length > LARGE_DIFF_FILES) {
    humanApproval.push(`cambio grande (${files.length} archivos, ${diffLines} líneas)`);
  }
  const risk: Risk = high.length ? "high" : medium.length ? "medium" : "low";
  if (!reasons.length) reasons.push(files.length ? "solo editor, docs o pruebas" : "sin cambios");
  return { risk, reasons, humanApproval };
}

function preview(files: readonly string[]): string {
  return files.length > 3 ? `${files.slice(0, 3).join(", ")} y ${files.length - 3} más` : files.join(", ");
}

/** Carriles que tocan para este trabajo. Los omitidos quedan registrados con su motivo. */
export function planLanes(snap: Pick<JobSnapshot, "created">, files: readonly string[], diffLines: number): { lanes: Lane[]; skipped: Lane[]; risk: Risk; riskReasons: string[] } {
  const { workflow, lanes: requested } = snap.created;
  const { risk, reasons } = classifyRisk(files, diffLines);
  const lanes: Lane[] = [];
  const skipped: Lane[] = [];
  const add = (lane: string, required: boolean, reason: string) => (required ? lanes : skipped).push({ lane, agent: LANE_AGENTS[lane]!, required, reason });

  if (workflow === "audit-only") {
    const chosen = requested?.length ? requested : ["design"];
    for (const lane of Object.keys(LANE_AGENTS)) add(lane, chosen.includes(lane), chosen.includes(lane) ? "pedido en la auditoría" : "no pedido en la auditoría");
    return { lanes, skipped, risk, riskReasons: reasons };
  }
  add("code-review", true, "siempre");
  if (snap.created.rapido) {
    add("design", false, "modo rápido: sin crítico de diseño");
    const security = any(files, RAPID_SECURITY_PATHS);
    add("security", security.length > 0, security.length ? `modo rápido, superficie sensible: ${preview(security)}` : "modo rápido: no toca servidor, procesos, disco ni fronteras de confianza");
    promoteRequested(requested, lanes, skipped);
    return { lanes, skipped, risk, riskReasons: reasons };
  }
  const editor = any(files, EDITOR_PATHS);
  if (workflow === "ui-change") add("design", true, "flujo ui-change");
  else add("design", editor.length > 0, editor.length ? `cambia el editor: ${preview(editor)}` : "no cambia src/editor");
  const security = any(files, SECURITY_PATHS);
  if (security.length) add("security", true, `superficie sensible: ${preview(security)}`);
  else add("security", risk === "high", risk === "high" ? "riesgo alto" : "no toca servidor, export, procesos, disco ni dependencias");
  promoteRequested(requested, lanes, skipped);
  return { lanes, skipped, risk, riskReasons: reasons };
}

// Un carril pedido con --lanes gana también en modo rápido: lo registrado en el trabajo y lo que exige el gate no pueden divergir.
function promoteRequested(requested: readonly string[] | undefined, lanes: Lane[], skipped: Lane[]): void {
  for (const lane of requested ?? []) {
    const i = skipped.findIndex((l) => l.lane === lane);
    if (i >= 0) lanes.push({ ...skipped.splice(i, 1)[0]!, required: true, reason: "pedido explícitamente" });
  }
}

const TEST_FILE = /^tests\/.+\.test\.tsx?$/;

/**
 * Pruebas que corresponden a los archivos tocados (ruta espejo en tests/): `src/a/b.ts` → `tests/a/b.test.ts`,
 * `scripts/x.ts` → `tests/scripts/x.test.ts`; un archivo de prueba tocado cuenta él mismo. Solo las que existen.
 */
export function mirrorTests(files: readonly string[], exists: (path: string) => boolean): string[] {
  const out = new Set<string>();
  for (const file of files) {
    if (TEST_FILE.test(file)) {
      if (exists(file)) out.add(file);
      continue;
    }
    const m = /^(?:src\/)?(.+)\.tsx?$/.exec(file);
    if (!m || file.startsWith("tests/")) continue;
    for (const ext of [".test.ts", ".test.tsx"]) if (exists(`tests/${m[1]}${ext}`)) out.add(`tests/${m[1]}${ext}`);
  }
  return [...out].sort();
}

export type RequiredCheck = { name: CheckName; reason: string; files?: string[] };

export function requiredChecks(snap: Pick<JobSnapshot, "created">, files: readonly string[], root = "."): RequiredCheck[] {
  if (snap.created.workflow === "audit-only") return [];
  if (snap.created.rapido) {
    const out: RequiredCheck[] = [{ name: "typecheck", reason: "siempre" }];
    const exists = (p: string) => existsSync(join(root, p));
    // Borrar una prueba no puede dejar el cambio sin pruebas: falla cerrado y pide la suite completa.
    const deleted = files.filter((f) => TEST_FILE.test(f) && !exists(f));
    if (deleted.length) {
      out.push({ name: "test", reason: `modo rápido con pruebas borradas (${preview(deleted)}): suite completa` });
      return out;
    }
    const tests = mirrorTests(files, exists);
    if (tests.length) out.push({ name: "test", reason: `modo rápido: solo ${preview(tests)}`, files: tests });
    return out;
  }
  const out: RequiredCheck[] = [
    { name: "typecheck", reason: "siempre" },
    { name: "test", reason: "siempre" },
  ];
  const build = any(files, BUILD_PATHS);
  if (build.length) out.push({ name: "build", reason: `afecta al bundle: ${preview(build)}` });
  if (any(files, EDITOR_PATHS).length || snap.created.workflow === "ui-change") out.push({ name: "ui-shots", reason: "capturas reales sin errores de JavaScript" });
  return out;
}

/** Estado real del árbol de trabajo que la política necesita (lo calcula git.ts). */
export type Live = { candidate: string; files: string[]; diffLines: number; root?: string };

export function evaluateGate(snap: JobSnapshot, live: Live): GateDecision {
  const missing: string[] = [];
  const blockers: string[] = [];
  const readOnly = isReadOnly(snap);
  const { candidate } = live;

  if (readOnly && candidate !== snap.created.candidate) {
    blockers.push(`trabajo de solo lectura pero el árbol cambió (${snap.created.candidate} → ${candidate})`);
  }
  if (!readOnly && !live.files.length) blockers.push("no hay cambios que entregar");

  const receipts = receiptsFor(snap, candidate);
  for (const check of requiredChecks(snap, live.files, live.root)) {
    const r = receipts.get(check.name);
    if (!r) missing.push(`falta el recibo de ${check.name} para ${candidate}`);
    else if (r.status !== "passed") blockers.push(`${check.name}: ${r.status}${r.exitCode !== null ? ` (código ${r.exitCode})` : ""}${r.reason ? ` — ${r.reason}` : ""}`);
  }

  const plan = planLanes(snap, live.files, live.diffLines);
  const reviews = gateReviewsFor(snap, candidate);
  const noted = reviewsFor(snap, candidate);
  const open = [];
  for (const lane of plan.lanes) {
    const review = reviews.get(lane.lane);
    if (!review) {
      // Un informe traído por el director no tiene garantía de origen: no cuenta, pero tampoco pide firma.
      const manual = noted.has(lane.lane) ? " (la registró a mano el director y no cuenta: lánzala con `review-run` o regístrala una persona desde su terminal)" : "";
      missing.push(`falta la revisión ${lane.lane} (${lane.agent}) sobre ${candidate}${manual}`);
      continue;
    }
    if (review.verdict === "missing") missing.push(`la revisión ${lane.lane} no termina con VEREDICTO: repítela`);
    open.push(...review.findings.filter((f) => !resolvedFor(snap, f.fingerprint)));
    if (!readOnly && review.verdict === "changes" && !review.findings.some((f) => atLeast(f.severity, BLOCK_AT))) {
      blockers.push(`${lane.lane} pidió CAMBIOS sin hallazgos legibles: repite la revisión con el formato de la skill`);
    }
  }
  if (!readOnly) {
    for (const f of dedupe(open)) {
      // Un descarte del director no quita un bloqueo: lo confirma una persona o una revisión nueva que ya no lo reporte.
      const byDirector = snap.resolutions.has(f.fingerprint) ? " — descartado por el director: no cuenta hasta que una persona lo confirme con `resolve` desde su terminal o una revisión nueva ya no lo reporte" : "";
      if (atLeast(f.severity, BLOCK_AT)) blockers.push(`[${f.severity}] ${f.file ? `${f.file}${f.line ? `:${f.line}` : ""} ` : ""}${f.title} (${f.lanes.join(", ")}, ${f.fingerprint})${byDirector}`);
    }
  }

  const humanApproval = readOnly ? [] : [...classifyRisk(live.files, live.diffLines).humanApproval];
  // El código del candidato corrió sin aislamiento (también ui-shots, que no puede tenerlo: carga la app
  // con tu usuario): firma una persona.
  const unsandboxed = requiredChecks(snap, live.files, live.root)
    .map((c) => receipts.get(c.name))
    .filter((r) => r && r.sandbox !== "macos-seatbelt")
    .map((r) => r!.name);
  if (!readOnly && unsandboxed.length) humanApproval.push(`comprobaciones sin sandbox: ${unsandboxed.join(", ")}`);

  const pass = !missing.length && !blockers.length;
  let next: JobState;
  if (missing.length) next = snap.state;
  // Los motivos (riesgo alto, cambio grande, sin sandbox…) solo detienen la entrega si el trabajo pidió firma
  // humana (`new --aprobar`); si no, quedan como avisos en el informe y el trabajo sigue.
  else if (pass) next = readOnly ? "COMPLETED" : humanApproval.length && snap.created.requireHumanApproval ? "AWAITING_DELIVERY_APPROVAL" : "PREPARING_PR";
  else next = readOnly || snap.repairCycles >= snap.maxRepairs ? "BLOCKED" : "FIXING";
  return { candidate, pass, missing, blockers, humanApproval, next };
}

/**
 * ¿Deja de contar este hallazgo? Una persona puede descartar cualquiera; el director solo los que no
 * bloquean (por debajo de BLOCK_AT, con la severidad más alta de esa huella en cualquier carril).
 */
export function resolvedFor(snap: JobSnapshot, print: string): boolean {
  const res = snap.resolutions.get(print);
  if (!res) return false;
  if (isHuman(res.actor)) return true;
  const severities = snap.reviews.flatMap((r) => r.findings).filter((f) => f.fingerprint === print).map((f) => f.severity);
  return !severities.some((s) => atLeast(s, BLOCK_AT));
}

/** Transiciones que solo deciden comandos con evidencia (gate, deliver), nunca `advance`. */
const CONTROLLED: Partial<Record<JobState, JobState[]>> = {
  CONSOLIDATING: ["FIXING", "AWAITING_DELIVERY_APPROVAL", "PREPARING_PR", "COMPLETED"],
  PREPARING_PR: ["PR_READY"],
};

const READ_ONLY_PATH: readonly JobState[] = ["TRIAGING", "REVIEWING", "CONSOLIDATING", "COMPLETED"];
/** Salidas de emergencia: siempre permitidas (el modelo de estados decide desde dónde). */
const ESCAPES: readonly JobState[] = ["CANCEL_REQUESTED", "CANCELLED", "BLOCKED", "FAILED", "INTERRUPTED"];

const APPROVAL_GATES: Partial<Record<JobState, GateName>> = {
  AWAITING_SCOPE_APPROVAL: "scope",
  AWAITING_SPEC_APPROVAL: "spec",
  AWAITING_DELIVERY_APPROVAL: "delivery",
};

/** A qué se ata cada aprobación: si cambia (spec editada, código tocado), la aprobación caduca. */
export function approvalBinding(snap: JobSnapshot, gate: GateName, live: Live): string {
  if (gate === "spec") return latestArtifact(snap, "spec")?.sha256 ?? "";
  if (gate === "delivery") return live.candidate;
  return snap.created.request;
}

export function currentApproval(snap: JobSnapshot, gate: GateName, live: Live) {
  const bound = approvalBinding(snap, gate, live);
  return snap.approvals.filter((a) => isHuman(a.actor) && a.gate === gate && a.seq > snap.enteredAt && a.boundTo === bound).at(-1);
}

/** Motivo por el que la política rechaza `advance` a `to`, o null si se permite. */
export function guard(snap: JobSnapshot, to: JobState, live: Live, opts: { gated?: boolean } = {}): string | null {
  const from = snap.state;
  if (PAUSED.includes(from) && !ESCAPES.includes(to)) return `${from} solo se deja con \`advance ${snap.id} resume\` (BLOCKED: una persona, desde su terminal).`;
  if (!opts.gated && CONTROLLED[from]?.includes(to)) return `${from} → ${to} lo decide el gate (\`gate\`/\`deliver\`), no \`advance\`.`;
  if (isReadOnly(snap) && !READ_ONLY_PATH.includes(to) && !ESCAPES.includes(to)) {
    return `${snap.created.workflow} es de solo lectura: no pasa por ${to}.`;
  }
  if (!isReadOnly(snap) && from === "TRIAGING" && to === "REVIEWING") return "solo review-only y audit-only van de TRIAGING a REVIEWING.";

  // El tope de rondas va antes que cualquier otra vuelta atrás: ninguna salida lo puede saltar.
  if (REVISIT_FROM.includes(from) && (to === "VERIFYING" || to === "REVIEWING") && snap.repairCycles >= snap.maxRepairs) {
    return `se agotaron las ${snap.maxRepairs} rondas de corrección: bloquea el trabajo (una persona decide).`;
  }
  const changedSinceGate = snap.lastGate?.candidate !== live.candidate;
  if (["AWAITING_DELIVERY_APPROVAL", "PREPARING_PR"].includes(from) && to === "VERIFYING") {
    return changedSinceGate ? null : "el candidato no cambió desde el gate: no hay nada que volver a verificar.";
  }
  if (from === "CONSOLIDATING" && (to === "VERIFYING" || to === "REVIEWING")) {
    const gate = evaluateGate(snap, live);
    if (!gate.missing.length) return "al gate no le falta evidencia: ejecuta `gate`.";
    if (to === "VERIFYING" && isReadOnly(snap)) return "solo lectura: no hay comprobaciones que repetir.";
    return null;
  }
  if (from === "AWAITING_DELIVERY_APPROVAL" && to === "PREPARING_PR" && (!snap.lastGate?.pass || changedSinceGate)) {
    return `el candidato cambió desde el gate (${snap.lastGate?.candidate ?? "—"} → ${live.candidate}): vuelve a VERIFYING.`;
  }

  const gate = APPROVAL_GATES[from];
  if (gate && !ESCAPES.includes(to)) {
    const approval = currentApproval(snap, gate, live);
    if (!approval) return `falta la aprobación humana de ${gate} (npx tsx scripts/factory.ts approve ${snap.id} ${gate}, desde tu terminal).`;
    const forward = !(from === "AWAITING_SPEC_APPROVAL" && to === "SPECIFYING") && !(from === "AWAITING_DELIVERY_APPROVAL" && to === "FIXING");
    if (forward && approval.decision !== "approve") return `la aprobación de ${gate} fue rechazada: ${approval.note || "sin nota"}.`;
    if (!forward && approval.decision !== "reject") return `${gate} está aprobada: sigue adelante en vez de volver.`;
  }

  if (snap.created.requireSpecApproval && (to === "PLANNING" || to === "IMPLEMENTING") && from !== "AWAITING_SPEC_APPROVAL" && !snap.history.some((h) => h.from === "AWAITING_SPEC_APPROVAL" && h.to === "PLANNING")) {
    return "este trabajo exige aprobar la spec: SPECIFYING → AWAITING_SPEC_APPROVAL primero.";
  }
  if (from === "SPECIFYING" && !latestArtifact(snap, "spec")) return "registra la spec antes (artifact <id> spec docs/specs/NNN-slug.md).";
  if (to === "VERIFYING" && !isReadOnly(snap) && !live.files.length) return "no hay cambios en el árbol que verificar.";

  if (from === "VERIFYING") {
    const receipts = receiptsFor(snap, live.candidate);
    const required = requiredChecks(snap, live.files, live.root);
    const absent = required.filter((c) => !receipts.has(c.name)).map((c) => c.name);
    const notPassed = required.filter((c) => receipts.get(c.name) && receipts.get(c.name)!.status !== "passed").map((c) => c.name);
    // cancelled/invalid no son defectos: se repite `check`, no se gasta una ronda.
    const failed = required.filter((c) => receipts.get(c.name)?.status === "failed").map((c) => c.name);
    if (to === "REVIEWING") {
      if (absent.length) return `faltan recibos para ${live.candidate}: ${absent.join(", ")} (check ${snap.id}).`;
      if (notPassed.length) return `sin verde: ${notPassed.join(", ")}. ${failed.length ? "Pasa a FIXING." : "Repite `check` con el árbol quieto."}`;
    }
    if (to === "FIXING") {
      if (!failed.length) return "ninguna comprobación falló: no hay nada que corregir.";
      if (snap.verifyRetries >= snap.maxRepairs) return `se agotaron las ${snap.maxRepairs} rondas de corrección por comprobaciones: bloquea el trabajo.`;
    }
  }
  if (from === "REVIEWING" && to === "CONSOLIDATING") {
    const reviews = gateReviewsFor(snap, live.candidate);
    const absent = planLanes(snap, live.files, live.diffLines).lanes.filter((l) => !reviews.has(l.lane));
    if (absent.length) return `faltan revisiones sobre ${live.candidate}: ${absent.map((l) => `${l.lane} (${l.agent})`).join(", ")}.`;
  }
  return null;
}
