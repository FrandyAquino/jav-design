/**
 * Modelo de trabajos de la fábrica (jav-factory): estados, eventos y reducción del registro.
 * Puro: sin disco ni procesos. El registro de eventos (append-only) es la fuente de verdad; el estado
 * de un trabajo siempre se recalcula con `reduce`, así que no hay una instantánea que se desincronice.
 */

export const WORKFLOWS = ["feature", "bugfix", "ui-change", "refactor", "review-only", "audit-only"] as const;
export type Workflow = (typeof WORKFLOWS)[number];

/** Flujos que no deben modificar archivos: se comprueba con la huella del árbol, no por confianza. */
export const READ_ONLY_WORKFLOWS: readonly Workflow[] = ["review-only", "audit-only"];

export const STATES = [
  "RECEIVED",
  "TRIAGING",
  "AWAITING_SCOPE_APPROVAL",
  "SPECIFYING",
  "AWAITING_SPEC_APPROVAL",
  "PLANNING",
  "IMPLEMENTING",
  "VERIFYING",
  "REVIEWING",
  "CONSOLIDATING",
  "FIXING",
  "AWAITING_DELIVERY_APPROVAL",
  "PREPARING_PR",
  "PR_READY",
  "COMPLETED",
  "CANCEL_REQUESTED",
  "CANCELLED",
  "BLOCKED",
  "FAILED",
  "INTERRUPTED",
] as const;
export type JobState = (typeof STATES)[number];

export const TERMINAL: readonly JobState[] = ["COMPLETED", "CANCELLED", "FAILED"];
/** Estados en pausa: se sale de ellos con `resume`, que vuelve al estado desde el que se pausó. */
export const PAUSED: readonly JobState[] = ["BLOCKED", "INTERRUPTED"];

/** Transiciones del camino normal. Cancelar, bloquear, fallar e interrumpir valen desde cualquier estado activo. */
const FLOW: Record<JobState, readonly JobState[]> = {
  RECEIVED: ["TRIAGING"],
  TRIAGING: ["AWAITING_SCOPE_APPROVAL", "SPECIFYING", "PLANNING", "IMPLEMENTING", "REVIEWING"],
  AWAITING_SCOPE_APPROVAL: ["SPECIFYING", "PLANNING"],
  SPECIFYING: ["AWAITING_SPEC_APPROVAL", "PLANNING"],
  AWAITING_SPEC_APPROVAL: ["PLANNING", "SPECIFYING"],
  PLANNING: ["IMPLEMENTING"],
  IMPLEMENTING: ["VERIFYING"],
  VERIFYING: ["REVIEWING", "FIXING"],
  REVIEWING: ["CONSOLIDATING"],
  // VERIFYING/REVIEWING: el candidato cambió o falta una revisión válida; la guarda lo exige.
  CONSOLIDATING: ["FIXING", "AWAITING_DELIVERY_APPROVAL", "PREPARING_PR", "COMPLETED", "VERIFYING", "REVIEWING"],
  FIXING: ["VERIFYING"],
  AWAITING_DELIVERY_APPROVAL: ["PREPARING_PR", "FIXING", "VERIFYING"],
  PREPARING_PR: ["PR_READY", "VERIFYING"],
  PR_READY: ["COMPLETED"],
  COMPLETED: [],
  CANCEL_REQUESTED: ["CANCELLED"],
  CANCELLED: [],
  BLOCKED: [],
  FAILED: [],
  INTERRUPTED: [],
};

/** Estados posteriores a la revisión desde los que volver atrás gasta una ronda de corrección. */
export const REVISIT_FROM: readonly JobState[] = ["CONSOLIDATING", "AWAITING_DELIVERY_APPROVAL", "PREPARING_PR"];

export function canTransition(from: JobState, to: JobState): boolean {
  if (TERMINAL.includes(from)) return false;
  if (from === "CANCEL_REQUESTED") return to === "CANCELLED" || to === "FAILED";
  if (to === "CANCEL_REQUESTED" || to === "FAILED") return true;
  if ((to === "BLOCKED" || to === "INTERRUPTED") && !PAUSED.includes(from)) return true;
  return FLOW[from].includes(to);
}

export type Severity = "critical" | "high" | "medium" | "low";
export type FindingStatus = "open" | "fixed" | "accepted-risk" | "false-positive";

export type Finding = {
  fingerprint: string;
  lane: string;
  severity: Severity;
  title: string;
  file?: string;
  line?: number;
  detail: string;
};

export type Verdict = "approved" | "changes" | "missing";

export type CheckStatus = "passed" | "failed" | "cancelled" | "invalid";

export type Receipt = {
  name: string;
  status: CheckStatus;
  exitCode: number | null;
  candidate: string;
  durationMs: number;
  log: string;
  logSha256: string;
  reason?: string;
  /** Si el código del candidato corrió aislado (macOS seatbelt) o sin aislamiento, y por qué. */
  sandbox?: "macos-seatbelt" | "none";
  sandboxReason?: string;
  /** Lo que el sandbox dejó sin probar (p. ej. las pruebas con Chrome real, que se saltan dentro). */
  sandboxNote?: string;
};

export type Lane = { lane: string; agent: string; required: boolean; reason: string };

export type Artifact = { kind: string; path: string; sha256: string; version: number };

export type FactoryEvent = {
  seq: number;
  id: string;
  at: string;
  actor: string;
  key?: string;
} & EventBody;

export type EventBody =
  | {
      type: "job.created";
      data: {
        request: string;
        workflow: Workflow;
        source: string;
        base: string;
        branch: string;
        candidate: string;
        dirtyAtStart: string[];
        policyVersion: string;
        brainSnapshot: string;
        maxRepairs: number;
        requireSpecApproval: boolean;
        /** Carriles pedidos explícitamente (audit-only no tiene diff del que deducirlos). */
        lanes?: string[];
        /** La persona quiere firmar la entrega (`new --aprobar`). Por defecto no: los motivos quedan como avisos. */
        requireHumanApproval?: boolean;
        /** Modo rápido (`new --rapido`): typecheck + pruebas espejo, solo code-review (y seguridad si toca servidor/procesos/disco), una ronda. */
        rapido?: boolean;
        /** sha256 del contenido externo (issue o incidente) del que salió el trabajo. */
        payloadSha256?: string;
      };
    }
  | { type: "state.changed"; data: { from: JobState; to: JobState; reason: string; resume?: boolean } }
  | { type: "lanes.planned"; data: { candidate: string; lanes: Lane[]; skipped: Lane[]; risk: Risk; riskReasons: string[] } }
  | { type: "check.recorded"; data: Receipt }
  | {
      type: "review.recorded";
      data: { lane: string; agent: string; provider: string; model: string; candidate: string; verdict: Verdict; findings: Finding[]; artifact: string; artifactSha256?: string } & ReviewProvenance;
    }
  | { type: "finding.resolved"; data: { fingerprint: string; status: Exclude<FindingStatus, "open">; rationale: string } }
  | { type: "approval.recorded"; data: { gate: GateName; decision: "approve" | "reject"; note: string; boundTo: string } }
  | { type: "gate.evaluated"; data: GateDecision }
  | { type: "artifact.added"; data: Artifact }
  | { type: "run.started"; data: { runId: string; role: string; agent: string; provider: string; model: string; candidate?: string; pid?: number; pidStart?: string; leaseUntil?: string; binary?: { real: string; sha256: string } } }
  | { type: "run.finished"; data: { runId: string; status: "succeeded" | "failed" | "cancelled" | "interrupted"; note: string } & Usage }
  | { type: "rounds.granted"; data: { extra: number; reason: string } };

/** Solo `approve`/`resolve` desde una terminal humana firman así; el director nunca. */
export const HUMAN_PREFIX = "humano:";
export const isHuman = (actor: string) => actor.startsWith(HUMAN_PREFIX);
/** Actor de lo que hace el propio orquestador (comprobaciones, review-run, transiciones automáticas). */
export const FACTORY_ACTOR = "fábrica";

export type Usage = { costUsd?: number; inputTokens?: number; outputTokens?: number };
/** Quién lanzó al revisor: la fábrica (informe sin intermediarios) o el director (lo trajo él). */
export type ReviewProvenance = Usage & { launchedBy?: "director" | "factory" };

export type Risk = "low" | "medium" | "high";
export type GateName = "scope" | "spec" | "delivery";

export type GateDecision = {
  candidate: string;
  pass: boolean;
  /** Falta evidencia (recibos o revisiones): no es un defecto del código, no consume rondas. */
  missing: string[];
  /** Defectos: hallazgos abiertos, comprobaciones fallidas, árbol cambiado en solo lectura. */
  blockers: string[];
  humanApproval: string[];
  next: JobState;
};

/** `actor`: quién registró el informe (fábrica, director o una persona desde su terminal). */
export type Review = Extract<EventBody, { type: "review.recorded" }>["data"] & { seq: number; actor?: string };
export type Run = Extract<EventBody, { type: "run.started" }>["data"] & { seq: number; at: string; finished?: { status: string; note: string; at: string } & Usage };

export type JobSnapshot = {
  id: string;
  created: Extract<EventBody, { type: "job.created" }>["data"] & { at: string };
  state: JobState;
  /** Estado al que vuelve `resume` desde BLOCKED o INTERRUPTED. */
  resumeTo?: JobState;
  enteredAt: number;
  /** Rondas permitidas: las del trabajo más las que conceda una persona (`grant`). */
  maxRepairs: number;
  /** Rondas de corrección tras revisión (o entrega rechazada). */
  repairCycles: number;
  /** Rondas de corrección porque fallaron las comprobaciones. */
  verifyRetries: number;
  lanes?: Extract<EventBody, { type: "lanes.planned" }>["data"];
  receipts: Receipt[];
  reviews: Review[];
  resolutions: Map<string, Extract<EventBody, { type: "finding.resolved" }>["data"] & { actor: string }>;
  approvals: (Extract<EventBody, { type: "approval.recorded" }>["data"] & { seq: number; actor: string })[];
  artifacts: Artifact[];
  runs: Run[];
  lastGate?: GateDecision & { seq: number };
  history: { seq: number; at: string; actor: string; from: JobState; to: JobState; reason: string }[];
  lastSeq: number;
};

/** Recalcula el trabajo desde su registro. Ignora eventos fuera de orden o que el modelo no permite. */
export function reduce(id: string, events: readonly FactoryEvent[]): JobSnapshot {
  const first = events[0];
  if (!first || first.type !== "job.created") throw new Error(`El trabajo ${id} no empieza con job.created.`);
  const snap: JobSnapshot = {
    id,
    created: { ...first.data, at: first.at },
    state: "RECEIVED",
    enteredAt: first.seq,
    maxRepairs: first.data.maxRepairs,
    repairCycles: 0,
    verifyRetries: 0,
    receipts: [],
    reviews: [],
    resolutions: new Map(),
    approvals: [],
    artifacts: [],
    runs: [],
    history: [],
    lastSeq: first.seq,
  };
  for (const e of events.slice(1)) {
    if (e.seq <= snap.lastSeq) continue;
    snap.lastSeq = e.seq;
    switch (e.type) {
      case "state.changed": {
        if (e.data.from !== snap.state) break;
        // Reanudar es explícito; un BLOCKED solo lo reanuda una persona.
        const resuming = e.data.resume === true && PAUSED.includes(snap.state) && e.data.to === snap.resumeTo && (snap.state !== "BLOCKED" || isHuman(e.actor));
        if (!resuming && !canTransition(snap.state, e.data.to)) break;
        if (PAUSED.includes(e.data.to)) snap.resumeTo = snap.state;
        else if (PAUSED.includes(snap.state)) snap.resumeTo = undefined;
        if (e.data.to === "FIXING" && !resuming) {
          if (snap.state === "VERIFYING") snap.verifyRetries++;
          else snap.repairCycles++;
        }
        // Volver a verificar o revisar tras el gate también es una ronda: si no, cambiar un espacio
        // permitiría repetir revisiones hasta que una diga APROBADO.
        if (!resuming && REVISIT_FROM.includes(snap.state) && (e.data.to === "VERIFYING" || e.data.to === "REVIEWING")) snap.repairCycles++;
        snap.history.push({ seq: e.seq, at: e.at, actor: e.actor, ...e.data });
        snap.state = e.data.to;
        snap.enteredAt = e.seq;
        break;
      }
      case "lanes.planned":
        snap.lanes = e.data;
        break;
      case "check.recorded":
        snap.receipts.push(e.data);
        break;
      case "review.recorded":
        // «La lanzó la fábrica» solo vale si la firma la fábrica: si no, cuenta como traída a mano.
        snap.reviews.push({ ...e.data, launchedBy: e.data.launchedBy === "factory" && e.actor === FACTORY_ACTOR ? "factory" : "director", seq: e.seq, actor: e.actor });
        break;
      case "finding.resolved":
        snap.resolutions.set(e.data.fingerprint, { ...e.data, actor: e.actor });
        break;
      case "approval.recorded":
        if (!isHuman(e.actor)) break;
        snap.approvals.push({ ...e.data, seq: e.seq, actor: e.actor });
        break;
      case "gate.evaluated":
        snap.lastGate = { ...e.data, seq: e.seq };
        break;
      case "artifact.added":
        snap.artifacts.push(e.data);
        break;
      case "run.started":
        snap.runs.push({ ...e.data, seq: e.seq, at: e.at });
        break;
      case "run.finished": {
        const run = snap.runs.find((r) => r.runId === e.data.runId && !r.finished);
        // Con su coste: también el de las ejecuciones que fallaron, que es justo el gasto sin revisión.
        if (run) run.finished = { ...e.data, at: e.at };
        break;
      }
      case "rounds.granted":
        // Solo una persona amplía el presupuesto de rondas; un evento de otro actor no cuenta.
        if (isHuman(e.actor) && Number.isInteger(e.data.extra) && e.data.extra > 0 && e.data.extra <= 3) snap.maxRepairs += e.data.extra;
        break;
      case "job.created":
        break;
    }
  }
  return snap;
}

/** Coste y tokens de todas las ejecuciones del trabajo, incluidas las fallidas. */
export function totalUsage(snap: JobSnapshot): Required<Usage> & { failedCostUsd: number } {
  const out = { costUsd: 0, inputTokens: 0, outputTokens: 0, failedCostUsd: 0 };
  for (const r of snap.runs) {
    const f = r.finished;
    if (!f) continue;
    out.costUsd += f.costUsd ?? 0;
    out.inputTokens += f.inputTokens ?? 0;
    out.outputTokens += f.outputTokens ?? 0;
    if (f.status !== "succeeded") out.failedCostUsd += f.costUsd ?? 0;
  }
  return out;
}

/** Recibo vigente de cada comprobación para un candidato: el último registrado gana. */
export function receiptsFor(snap: JobSnapshot, candidate: string): Map<string, Receipt> {
  const out = new Map<string, Receipt>();
  for (const r of snap.receipts) if (r.candidate === candidate) out.set(r.name, r);
  return out;
}

/** Revisión vigente de cada carril para un candidato. Las de otro candidato quedan obsoletas. */
export function reviewsFor(snap: JobSnapshot, candidate: string): Map<string, Review> {
  const out = new Map<string, Review>();
  for (const r of snap.reviews) if (r.candidate === candidate) out.set(r.lane, r);
  return out;
}

/**
 * ¿Cuenta para el gate? Solo con origen garantizado: la lanzó la fábrica (`review-run`) o la registró una
 * persona desde su terminal. Un informe que trajo el director queda como nota: el carril sigue pendiente.
 */
export const countsForGate = (r: Review) => r.launchedBy === "factory" || isHuman(r.actor ?? "");

/** Última revisión que cuenta por carril sobre un candidato (ver `countsForGate`). */
export function gateReviewsFor(snap: JobSnapshot, candidate: string): Map<string, Review> {
  const out = new Map<string, Review>();
  for (const r of snap.reviews) if (r.candidate === candidate && countsForGate(r)) out.set(r.lane, r);
  return out;
}

/** Último artefacto registrado de un tipo (la spec aprobada se ata a su hash). */
export function latestArtifact(snap: JobSnapshot, kind: string): Artifact | undefined {
  return snap.artifacts.filter((a) => a.kind === kind).at(-1);
}

export function isReadOnly(snap: JobSnapshot): boolean {
  return READ_ONLY_WORKFLOWS.includes(snap.created.workflow);
}
