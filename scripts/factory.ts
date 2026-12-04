/**
 * Orquestador de la fábrica (jav-factory): trabajos con estados, recibos, revisiones y gates.
 * El director de /jav-factory lo llama en cada paso; la política (scripts/factory/policy.ts) acepta o
 * rechaza cada transición. Registro en .factory/jobs/<id>/. Guía: docs/jav-factory/README.md.
 *
 *   npx tsx scripts/factory.ts new "<pedido>" [--workflow feature|bugfix|ui-change|refactor|review-only|audit-only]
 *                              [--lanes design,security] [--aprobar] [--aprobar-spec] [--max-repairs 2] [--source manual] [--allow-dirty] [--rapido]
 *     Por defecto nada pide firma humana; --aprobar (entrega) y --aprobar-spec la activan para ese trabajo.
 *     --rapido: typecheck + pruebas espejo de los archivos tocados, solo code-review (seguridad si toca servidor,
 *     procesos o disco) y una sola ronda de correcciones.
 *   npx tsx scripts/factory.ts new --from-issue <owner/repo#n | URL> | --from-sentry <evento.json>   (fuentes de confianza)
 *   npx tsx scripts/factory.ts trust github <owner/repo> | trust sentry <proyecto> [--remove]   (solo humano) · sources
 *   npx tsx scripts/factory.ts dashboard [--open]   (panel HTML local en .factory/runs/dashboard.html)
 *   npx tsx scripts/factory.ts list | recover
 *   npx tsx scripts/factory.ts status|lanes|report|gate|deliver|cancel <id>
 *   npx tsx scripts/factory.ts advance <id> <ESTADO|resume> [--reason "…"]
 *   npx tsx scripts/factory.ts check <id> [typecheck test build ui-shots] [--no-sandbox (solo humano)]
 *   npx tsx scripts/factory.ts run-start <id> <code-review|design|security> <agente>   (antes de lanzar cada revisor)
 *   npx tsx scripts/factory.ts review-run <id> [carril…] [--provider carril=claude|codex] [--allow-codex-home-read] [--model carril=m] [--budget-usd 3]
 *   npx tsx scripts/factory.ts review <id> <code-review|design|security> --candidate <c> --file <informe.md> [--provider claude] [--model sonnet]
 *   npx tsx scripts/factory.ts artifact <id> spec <ruta>
 *   npx tsx scripts/factory.ts run-start <id> <rol> <agente> [--provider claude] [--model opus]   → imprime runId
 *   npx tsx scripts/factory.ts run-finish <id> <runId> <succeeded|failed|cancelled> [--note "…"]
 *   npx tsx scripts/factory.ts resolve <id> <huella> <false-positive|accepted-risk> --reason "…"
 *   npx tsx scripts/factory.ts grant <id> <1-3> --reason "…"   (solo humano: rondas extra para un trabajo bloqueado)
 *   npx tsx scripts/factory.ts approve <id> <scope|spec|delivery> [--reject] [--note "…"]   (solo humano, en su terminal)
 */
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join, relative, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { runCheck } from "./factory/checks.ts";
import { findSecret, parseReview, redact, stripControl } from "./factory/findings.ts";
import { fileSha, verifyJob } from "./factory/integrity.ts";
import {
  FACTORY_ACTOR,
  gateReviewsFor,
  HUMAN_PREFIX,
  isHuman,
  isReadOnly,
  latestArtifact,
  receiptsFor,
  reviewsFor,
  STATES,
  TERMINAL,
  WORKFLOWS,
  type EventBody,
  type GateName,
  type JobSnapshot,
  type JobState,
  type Usage,
  type Workflow,
} from "./factory/model.ts";
import {
  approvalBinding,
  CHECKS,
  DEFAULT_MAX_REPAIRS,
  RAPID_MAX_REPAIRS,
  evaluateGate,
  guard,
  LANE_AGENTS,
  lookup,
  planLanes,
  POLICY_VERSION,
  requiredChecks,
  ROLE_AGENTS,
  type CheckName,
} from "./factory/policy.ts";
import { DEFAULT_PROVIDER, PROVIDERS, SAFE_MODEL, type Provider, type ReviewTask } from "./factory/providers.ts";
import { renderDashboard } from "./factory/dashboard.ts";
import { renderReport, renderStatus } from "./factory/render.ts";
import { resolveProvider, resolveTool, REVIEW_TIMEOUT_MS, runReviewer } from "./factory/reviewers.ts";
import { issueIntake, parseIssueRef, REPO_RE, sentryIntake } from "./factory/intake.ts";
import { append, jobDir, jobsDir, listJobs, loadJob, newJobId, readEvents, tryLoadJob, withDirLock } from "./factory/store.ts";
import { childEnv } from "./factory/checks.ts";
import { isHumanTerminal, psLister } from "./factory/terminal.ts";
import { agentInfo, branch, brainSnapshot, candidate, dirtyFiles, head, isSecretPath, live, patch } from "./factory/workspace.ts";

// JAV_FACTORY_ROOT solo lo usan las pruebas (un repo temporal); por defecto, este repositorio.
const OWN_REPO = fileURLToPath(new URL("..", import.meta.url));
const ROOT = process.env.JAV_FACTORY_ROOT ? resolve(process.env.JAV_FACTORY_ROOT) : OWN_REPO;
// CLIs falsos de las pruebas: solo sobre un repositorio que no es este, así no sirven para fingir un revisor aquí.
const TEST_PROVIDERS_DIR = resolve(ROOT) !== resolve(OWN_REPO) ? process.env.JAV_FACTORY_PROVIDERS_DIR : undefined;
const DIRECTOR = "director";
const FACTORY = FACTORY_ACTOR;
const AGENT_RUN_STALE_MS = 3 * 60 * 60_000;
const MAX_REQUEST = 20_000;
const DEFAULT_REVIEW_BUDGET_USD = 3;

class Refused extends Error {}

const [cmd, ...rest] = process.argv.slice(2);
const positional: string[] = [];
const flags = new Map<string, string | true>();
// Banderas sin valor: no se tragan el argumento siguiente (`check <id> --no-sandbox typecheck`).
const BOOLEAN_FLAGS = new Set(["no-sandbox", "allow-dirty", "aprobar", "aprobar-spec", "reject", "remove", "allow-codex-home-read", "open", "rapido"]);
for (let i = 0; i < rest.length; i++) {
  const a = rest[i]!;
  if (a.startsWith("--")) {
    const next = rest[i + 1];
    if (!BOOLEAN_FLAGS.has(a.slice(2)) && next !== undefined && !next.startsWith("--")) {
      flags.set(a.slice(2), next);
      i++;
    } else flags.set(a.slice(2), true);
  } else positional.push(a);
}
// Todo texto que entra por argumentos acaba impreso en la terminal de aprobación: sin secuencias de control.
const flag = (name: string): string | undefined => {
  const v = flags.get(name);
  return typeof v === "string" ? stripControl(v) : undefined;
};

/**
 * Terminal de una persona: TTY, sin variables de agente y sin Claude Code/Codex entre los procesos padre
 * (`factory/terminal.ts`). Barrera de uso, no autenticación.
 */
function humanTerminal(): boolean {
  return isHumanTerminal({ stdinTTY: Boolean(process.stdin.isTTY), stdoutTTY: Boolean(process.stdout.isTTY), env: process.env, pid: process.pid, list: psLister });
}
/** Ruta de archivo de entrada dentro del repo (sin enlaces simbólicos que salgan de él). */
function insideRoot(path: string): string {
  const abs = realpathSync(resolve(path));
  const root = realpathSync(ROOT);
  if (abs !== root && !abs.startsWith(`${root}/`)) throw new Refused(`La ruta debe estar dentro del repositorio: ${path}`);
  return abs;
}

const shellQuote = (s: string) => (/^[\w./@+-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`);

const humanActor = () => `${HUMAN_PREFIX}${userInfo().username}`;

function job(id: string | undefined): JobSnapshot {
  if (!id) throw new Refused("Falta el id del trabajo.");
  return loadJob(ROOT, id);
}

const liveOf = (snap: JobSnapshot) => live(ROOT, snap.created.base);

function transition(snap: JobSnapshot, to: JobState, reason: string, actor = DIRECTOR, opts: { gated?: boolean; resume?: boolean } = {}): JobSnapshot {
  if (!(STATES as readonly string[]).includes(to)) throw new Refused(`Estado desconocido: ${to}. Válidos: ${STATES.join(", ")}.`);
  if (!opts.resume) {
    const refusal = guard(snap, to, liveOf(snap), opts);
    if (refusal) throw new Refused(`${snap.state} → ${to} rechazado: ${refusal}`);
  }
  if (snap.state === "AWAITING_SPEC_APPROVAL" && to === "PLANNING") specUnchanged(snap);
  const body: EventBody = { type: "state.changed", data: { from: snap.state, to, reason, ...(opts.resume ? { resume: true } : {}) } };
  append(ROOT, snap.id, actor, body);
  const next = loadJob(ROOT, snap.id);
  if (next.state !== to) throw new Refused(`${snap.state} → ${to} no está permitido por el modelo de estados.`);
  if (to === "REVIEWING") recordLanes(next);
  return next;
}

/** La aprobación de la spec vale para el archivo que se aprobó, no para el que hay ahora si se editó. */
function specUnchanged(snap: JobSnapshot) {
  const spec = latestArtifact(snap, "spec");
  if (spec && fileSha(join(ROOT, spec.path)) !== spec.sha256) {
    throw new Refused(`La spec cambió desde que se registró (${spec.path}): regístrala de nuevo con \`artifact\` y vuelve a pedir aprobación.`);
  }
}

function recordLanes(snap: JobSnapshot) {
  const l = liveOf(snap);
  const plan = planLanes(snap, l.files, l.diffLines);
  append(ROOT, snap.id, FACTORY, { type: "lanes.planned", data: { candidate: l.candidate, ...plan } }, `lanes:${l.candidate}`);
}

function printLanes(snap: JobSnapshot) {
  const l = liveOf(snap);
  const plan = planLanes(snap, l.files, l.diffLines);
  console.log(`Candidato: ${l.candidate}  (pásalo a cada revisor y a \`review --candidate\`)`);
  console.log(`Riesgo: ${plan.risk} — ${plan.riskReasons.join("; ")}`);
  for (const lane of plan.lanes) console.log(`  revisar  ${lane.lane.padEnd(12)} ${lane.agent.padEnd(24)} ${lane.reason}`);
  for (const lane of plan.skipped) console.log(`  omitido  ${lane.lane.padEnd(12)} ${"".padEnd(24)} ${lane.reason}`);
  const checks = requiredChecks(snap, l.files, ROOT);
  if (checks.length) console.log(`Comprobaciones: ${checks.map((c) => c.name).join(", ")}`);
}

function activeWriteJob(): JobSnapshot | undefined {
  const jobs = listJobs(ROOT).map((id) => ({ id, job: tryLoadJob(ROOT, id) }));
  // Un registro ilegible podría ser un trabajo que escribe: no se ignora en silencio.
  const broken = jobs.find((x) => !x.job);
  if (broken) throw new Refused(`No puedo leer el registro de ${broken.id}: podría ser un trabajo que escribe en este árbol. Revísalo antes de abrir otro.`);
  return jobs.map((x) => x.job!).find((j) => !TERMINAL.includes(j.state) && !isReadOnly(j));
}

function processStart(pid: number): string | undefined {
  try {
    return execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8" }).trim() || undefined;
  } catch {
    return undefined;
  }
}

/** El pid sigue siendo el proceso que lo registró: mismo inicio y es la fábrica (los pids se reutilizan). */
function pidIsFactory(pid: number, pidStart?: string): boolean {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    if (!pidStart || processStart(pid) !== pidStart) return false;
    return execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" }).includes("scripts/factory.ts");
  } catch {
    return false;
  }
}

/** Reconcilia trabajos tras un cierre: procesos muertos o caducados → INTERRUPTED; nada se repite solo. */
function recover(): string[] {
  const notes: string[] = [];
  for (const id of listJobs(ROOT)) {
    let snap = loadJob(ROOT, id);
    if (TERMINAL.includes(snap.state)) continue;
    let lost = false;
    for (const run of snap.runs.filter((r) => !r.finished)) {
      const expired = run.leaseUntil ? Date.parse(run.leaseUntil) < Date.now() : Date.now() - Date.parse(run.at) > AGENT_RUN_STALE_MS;
      const dead = run.pid !== undefined && !pidIsFactory(run.pid, run.pidStart);
      if (!dead && !expired) continue;
      append(ROOT, id, FACTORY, { type: "run.finished", data: { runId: run.runId, status: "interrupted", note: dead ? "el proceso ya no existe" : "concesión caducada" } }, `recover:${run.runId}`);
      if (run.pid !== undefined) lost = true;
      notes.push(`${id}: ${run.role}/${run.agent} interrumpido (${dead ? "proceso perdido" : "caducado"})`);
    }
    snap = loadJob(ROOT, id);
    if (snap.state === "CANCEL_REQUESTED" && !snap.runs.some((r) => !r.finished)) {
      transition(snap, "CANCELLED", "cancelado sin procesos activos", FACTORY);
      notes.push(`${id}: cancelado`);
    } else if (lost && !["BLOCKED", "INTERRUPTED", "CANCEL_REQUESTED"].includes(snap.state)) {
      transition(snap, "INTERRUPTED", "se perdió un proceso de la fábrica; revisa y reanuda con `advance <id> resume`", FACTORY);
      notes.push(`${id}: INTERRUPTED`);
    }
  }
  return notes;
}

async function checks(snap: JobSnapshot) {
  const allowedStates: JobState[] = isReadOnly(snap) ? ["TRIAGING", "REVIEWING", "CONSOLIDATING"] : ["VERIFYING"];
  if (!allowedStates.includes(snap.state)) throw new Refused(`Las comprobaciones se ejecutan en ${allowedStates.join("/")}; el trabajo está en ${snap.state}.`);
  const requested = positional.slice(1);
  const unknown = requested.filter((n) => !(CHECKS as readonly string[]).includes(n));
  if (unknown.length) throw new Refused(`Comprobación fuera del catálogo: ${unknown.join(", ")}. Válidas: ${CHECKS.join(", ")}.`);
  const l = liveOf(snap);
  const required = requiredChecks(snap, l.files, ROOT);
  const names = (requested.length ? requested : required.map((c) => c.name)) as CheckName[];
  // Modo rápido: `test` ejecuta solo las pruebas espejo de los archivos tocados, no la suite completa.
  const testFiles = snap.created.rapido ? required.find((c) => c.name === "test")?.files : undefined;
  const ordered = CHECKS.filter((c) => names.includes(c));
  if (!ordered.length) {
    console.log("No hay comprobaciones obligatorias para este trabajo.");
    return;
  }

  // Quitar el sandbox es decisión de una persona (p. ej. un test que de verdad necesita red).
  const noSandbox = flags.has("no-sandbox");
  if (noSandbox && !humanTerminal()) throw new Refused("--no-sandbox solo lo decide una persona, desde su terminal.");
  const runId = randomBytes(6).toString("hex");
  const leaseUntil = new Date(Date.now() + ordered.length * 15 * 60_000 + 5 * 60_000).toISOString();
  append(ROOT, snap.id, FACTORY, { type: "run.started", data: { runId, role: "qa", agent: "factory-checks", provider: "local", model: "-", candidate: l.candidate, pid: process.pid, pidStart: processStart(process.pid), leaseUntil } });
  const abort = new AbortController();
  const stop = () => abort.abort();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  let failed = false;
  // cancelled/invalid no son defectos del código: no gastan una ronda de corrección.
  let inconclusive = false;
  try {
    for (const name of ordered) {
      if (loadJob(ROOT, snap.id).state === "CANCEL_REQUESTED") abort.abort();
      if (abort.signal.aborted) break;
      process.stdout.write(`· ${name}… `);
      const receipt = await runCheck(ROOT, snap.id, name, abort.signal, { sandbox: !noSandbox, testFiles });
      append(ROOT, snap.id, FACTORY, { type: "check.recorded", data: receipt }, `check:${runId}:${name}`);
      console.log(`${receipt.status}${receipt.exitCode !== null ? ` (código ${receipt.exitCode})` : ""}${receipt.reason ? ` — ${receipt.reason}` : ""} · sandbox: ${receipt.sandbox ?? "none"}${receipt.sandboxNote ? ` (${receipt.sandboxNote})` : ""} · ${receipt.log}`);
      if (receipt.status === "failed") failed = true;
      else if (receipt.status !== "passed") inconclusive = true;
    }
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    const status = abort.signal.aborted ? "cancelled" : failed || inconclusive ? "failed" : "succeeded";
    append(ROOT, snap.id, FACTORY, { type: "run.finished", data: { runId, status, note: ordered.join(", ") } }, `finish:${runId}`);
  }

  let now = loadJob(ROOT, snap.id);
  if (now.state === "CANCEL_REQUESTED") {
    transition(now, "CANCELLED", "cancelado durante las comprobaciones", FACTORY);
    console.log("Trabajo cancelado.");
    process.exitCode = 1;
    return;
  }
  // La fábrica, no el director, decide qué sigue tras las comprobaciones obligatorias.
  if (now.state === "VERIFYING" && !requested.length && (inconclusive || abort.signal.aborted) && !failed) {
    console.log("Comprobaciones sin resultado (cancelado o el árbol cambió): sigue en VERIFYING; repite `check` con el árbol quieto.");
    process.exitCode = 1;
    return;
  }
  if (now.state === "VERIFYING" && !requested.length) {
    if (!failed) now = transition(now, "REVIEWING", "comprobaciones obligatorias en verde", FACTORY);
    else if (now.verifyRetries < now.maxRepairs) now = transition(now, "FIXING", "fallaron comprobaciones obligatorias", FACTORY);
    else now = transition(now, "BLOCKED", `fallan comprobaciones tras ${now.maxRepairs} rondas`, FACTORY);
    console.log(`→ ${now.state}`);
    if (now.state === "REVIEWING") printLanes(now);
  }
  if (failed || inconclusive) process.exitCode = 1;
}

/** Agente del carril, si existe y no puede editar (un revisor con Edit/Write no aprueba). */
function laneAgent(lane: string | undefined) {
  if (!lookup(LANE_AGENTS, lane)) throw new Refused(`Carril no válido: ${lane ?? "(falta)"}. Válidos: ${Object.keys(LANE_AGENTS).join(", ")}.`);
  const agent = LANE_AGENTS[lane!]!;
  const info = agentInfo(ROOT, agent);
  if (!info) throw new Refused(`No encuentro el agente ${agent} en .claude/agents.`);
  if (!info.readOnly) throw new Refused(`${agent} puede editar: un revisor con Edit/Write no puede aprobar.`);
  return { lane: lane!, agent, info };
}

/**
 * Registra el informe de un revisor sobre el candidato actual y cierra su ejecución. Común a `review`
 * (informe que trae el director) y `review-run` (lo lanza la fábrica: `launchedBy: "factory"`).
 */
function recordReview(
  snapId: string,
  lane: string,
  agent: string,
  run: { runId: string; candidate?: string },
  raw: string,
  meta: { actor: string; provider: string; model: string; launchedBy: "director" | "factory"; costUsd?: number; inputTokens?: number; outputTokens?: number },
): { verdict: string; findings: number } {
  const snap = loadJob(ROOT, snapId);
  if (snap.state !== "REVIEWING") throw new Refused(`El trabajo ya no está en REVIEWING (${snap.state}): no se registra la revisión.`);
  const l = liveOf(snap);
  if (run.candidate !== l.candidate) throw new Refused(`El árbol cambió durante la revisión (${run.candidate} → ${l.candidate}): repítela.`);
  // Inmutable la que cuenta; la que trajo el director (no cuenta) la puede sustituir `review-run` o una persona.
  const counts = meta.launchedBy === "factory" || isHuman(meta.actor);
  if (gateReviewsFor(snap, l.candidate).has(lane) || (!counts && reviewsFor(snap, l.candidate).has(lane))) throw new Refused(`${lane} ya tiene revisión sobre ${l.candidate}: es inmutable. Si cambias el código, el candidato cambia y toca revisar de nuevo.`);
  if (!raw.trim()) throw new Refused("El informe del revisor está vacío.");
  const text = redact(raw);
  const { verdict, findings } = parseReview(lane, text);
  if (verdict === "missing") throw new Refused("El informe no termina con `VEREDICTO: APROBADO|CAMBIOS`: no se registra. Repite la revisión con el formato de su skill.");
  const dir = join(jobDir(ROOT, snap.id), "reviews");
  mkdirSync(dir, { recursive: true });
  const artifactSha256 = createHash("sha256").update(text).digest("hex");
  const artifactPath = join(dir, `${lane}-${l.candidate.replace("+", "-")}-${artifactSha256.slice(0, 8)}.md`);
  writeFileSync(artifactPath, text);
  const { actor, provider, model, launchedBy, ...usage } = meta;
  append(
    ROOT,
    snap.id,
    actor,
    { type: "review.recorded", data: { lane, agent, provider, model, candidate: l.candidate, verdict, findings, artifact: relative(ROOT, artifactPath), artifactSha256, launchedBy, ...usage } },
    `review:${lane}:${l.candidate}:${artifactSha256}`,
  );
  const cost = usage.costUsd !== undefined ? ` · ${usage.costUsd.toFixed(2)} USD` : "";
  append(ROOT, snap.id, actor, { type: "run.finished", data: { runId: run.runId, status: "succeeded", note: `informe ${artifactSha256.slice(0, 12)}${cost}`, ...usage } }, `finish:${run.runId}`);
  return { verdict, findings: findings.length };
}

/** Si ya revisaron todos los carriles el mismo candidato, pasa a CONSOLIDATING. */
function closeReviewing(snapId: string) {
  const now = loadJob(ROOT, snapId);
  if (now.state !== "REVIEWING") return;
  const l = liveOf(now);
  const reviews = gateReviewsFor(now, l.candidate);
  const pending = planLanes(now, l.files, l.diffLines).lanes.filter((x) => !reviews.has(x.lane));
  if (!pending.length) {
    transition(now, "CONSOLIDATING", "todos los carriles revisaron el mismo candidato", FACTORY);
    console.log("→ CONSOLIDATING (ejecuta `gate`).");
  } else console.log(`Faltan: ${pending.map((p) => p.lane).join(", ")}.`);
}

function review(snap: JobSnapshot) {
  const { lane, agent, info } = laneAgent(positional[1]);
  if (snap.state !== "REVIEWING") throw new Refused(`Las revisiones se registran en REVIEWING; el trabajo está en ${snap.state}.`);
  const l = liveOf(snap);
  const claimed = flag("candidate");
  if (!claimed) throw new Refused(`Falta --candidate (el candidato que se dio al revisor). Actual: ${l.candidate}.`);
  if (claimed !== l.candidate) throw new Refused(`El árbol cambió desde que se lanzó la revisión (${claimed} → ${l.candidate}): repite la revisión.`);
  // Registrado por una persona desde su terminal cuenta como suyo; por el director queda como nota y el carril
  // sigue pendiente hasta que lo lance `review-run` (sin pedir firma).
  const actor = humanTerminal() ? humanActor() : DIRECTOR;
  if (gateReviewsFor(snap, l.candidate).has(lane) || (!isHuman(actor) && reviewsFor(snap, l.candidate).has(lane))) throw new Refused(`${lane} ya tiene revisión sobre ${l.candidate}: es inmutable. Si cambias el código, el candidato cambia y toca revisar de nuevo.`);
  // La revisión responde a una ejecución del revisor abierta sobre este mismo candidato.
  const run = snap.runs.find((r) => r.role === lane && r.agent === agent && r.candidate === l.candidate && !r.finished);
  if (!run) throw new Refused(`Antes de lanzar al revisor: run-start ${snap.id} ${lane} ${agent} (ata la ejecución al candidato ${l.candidate}).`);
  const file = flag("file");
  const raw = file ? readFileSync(insideRoot(file), "utf8") : readFileSync(0, "utf8");
  const r = recordReview(snap.id, lane, agent, run, raw, { actor, provider: flag("provider") ?? "claude", model: flag("model") ?? info.model, launchedBy: "director" });
  console.log(`${lane}: ${r.verdict} · ${r.findings} hallazgos${isHuman(actor) ? "" : " (registrada por el director: no cuenta para el gate; lanza `review-run`)"}`);
  closeReviewing(snap.id);
}

/** `lane=valor,lane=valor` → mapa validado. */
function laneMap(raw: string | undefined, valid: (v: string) => boolean, what: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of (raw ?? "").split(",").filter(Boolean)) {
    const parts = pair.split("=");
    const [lane, value] = parts;
    if (parts.length !== 2 || !lookup(LANE_AGENTS, lane) || !value || !valid(value)) throw new Refused(`${what} no válido: ${pair}`);
    out[lane!] = value;
  }
  return out;
}

/**
 * La fábrica lanza ella misma a los revisores de los carriles pedidos (o de todos los que faltan), en
 * paralelo y en solo lectura, y registra su informe: el director no toca el texto.
 */
async function reviewRun(snap: JobSnapshot) {
  if (snap.state !== "REVIEWING") throw new Refused(`Las revisiones se lanzan en REVIEWING; el trabajo está en ${snap.state}.`);
  const l = liveOf(snap);
  const plan = planLanes(snap, l.files, l.diffLines);
  const done = gateReviewsFor(snap, l.candidate);
  // Cada revisión cuesta: sin repetidos, sin carriles ya revisados sobre este candidato ni fuera del plan.
  const asked = [...new Set(positional.slice(1))];
  for (const lane of asked) {
    if (done.has(lane)) throw new Refused(`${lane} ya tiene revisión sobre ${l.candidate}.`);
    if (!plan.lanes.some((x) => x.lane === lane)) throw new Refused(`${lane} no es un carril de este trabajo (${plan.lanes.map((x) => x.lane).join(", ")}).`);
  }
  // Un carril con una revisión en curso (otro review-run vivo) no se lanza otra vez: se pagaría dos veces.
  const busy = new Set(snap.runs.filter((r) => !r.finished && r.candidate === l.candidate && r.pid !== undefined && pidIsFactory(r.pid, r.pidStart) && lookup(LANE_AGENTS, r.role)).map((r) => r.role));
  for (const lane of asked) if (busy.has(lane)) throw new Refused(`${lane} ya tiene una revisión en curso sobre ${l.candidate}.`);
  const lanes = (asked.length ? asked : plan.lanes.map((x) => x.lane).filter((x) => !done.has(x) && !busy.has(x))).map((x) => laneAgent(x));
  if (!lanes.length) {
    if (busy.size) throw new Refused(`Los carriles pendientes ya se están revisando (${[...busy].join(", ")}): espera a que terminen.`);
    console.log("No falta ningún carril por revisar.");
    closeReviewing(snap.id);
    return;
  }
  const providers = laneMap(flag("provider"), (v) => (PROVIDERS as readonly string[]).includes(v), "Proveedor");
  const models = laneMap(flag("model"), (v) => SAFE_MODEL.test(v), "Modelo");
  const unused = [...Object.keys(providers), ...Object.keys(models)].filter((x) => !lanes.some((y) => y.lane === x));
  if (unused.length) console.log(`Aviso: ${[...new Set(unused)].join(", ")} no se revisa en esta ejecución; su --provider/--model se ignora.`);
  const budgetUsd = Number(flag("budget-usd") ?? DEFAULT_REVIEW_BUDGET_USD);
  if (!Number.isFinite(budgetUsd) || budgetUsd <= 0 || budgetUsd > 50) throw new Refused("--budget-usd entre 0 y 50 por revisor.");
  const codexLanes = lanes.filter(({ lane }) => (providers[lane] ?? DEFAULT_PROVIDER[lane]) === "codex").map((x) => x.lane);
  if (codexLanes.length && !flags.has("allow-codex-home-read")) {
    throw new Refused(`Codex no se puede confinar al repositorio: su sandbox impide escribir, pero puede leer ~ (~/.aws, ~/.ssh) y un documento manipulado podría hacerle copiar un secreto codificado al informe. Si lo aceptas para ${codexLanes.join(", ")}, añade --allow-codex-home-read.`);
  }
  if (codexLanes.length) console.log(`Aviso: Codex lee ~, no admite tope de gasto ni informa coste; ${codexLanes.join(", ")} solo tiene el límite de ${REVIEW_TIMEOUT_MS / 60_000} min.`);

  const abort = new AbortController();
  const stop = () => abort.abort();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  const leaseUntil = new Date(Date.now() + REVIEW_TIMEOUT_MS + 5 * 60_000).toISOString();
  // Lo que el revisor necesita, en una carpeta temporal fuera del repo (ver más abajo). Se crea antes del try
  // y todo lo demás va dentro, para que el finally la borre aunque falle la preparación.
  const inputsDir = mkdtempSync(join(tmpdir(), "jav-factory-inputs-"));
  try {
    // Lo que el revisor necesita, preparado por la fábrica en una carpeta temporal fuera del repo: así los
    // de Claude no necesitan shell ni leer .factory (donde están los informes de los otros revisores).
    const tag = l.candidate.replace("+", "-");
    const diffFile = join(inputsDir, `diff-${tag}.patch`);
    writeFileSync(diffFile, redact(patch(ROOT, snap.created.base)));
    const receipts = receiptsFor(snap, l.candidate);
    const shotsSrc = join(jobDir(ROOT, snap.id), "shots", tag);
    const shotsDir = receipts.get("ui-shots")?.status === "passed" && existsSync(shotsSrc) ? join(inputsDir, "shots") : undefined;
    if (shotsDir) cpSync(shotsSrc, shotsDir, { recursive: true });
    const shared = {
      root: ROOT,
      base: snap.created.base,
      candidate: l.candidate,
      request: snap.created.request,
      diffFile,
      inputsDir,
      files: l.files,
      shotsDir,
      checks: [...receipts.values()].map((r) => `${r.name}: ${r.status}`),
    };
    // allSettled y cada carril con su try: un fallo inesperado en uno cierra su ejecución y no deja al
    // otro revisor gastando sin registro.
    const settled = await Promise.allSettled(
      lanes.map(async ({ lane, agent, info }) => {
        const provider = (providers[lane] ?? DEFAULT_PROVIDER[lane] ?? "claude") as Provider;
        // El modelo del frontmatter también va como argumento: debe tener forma de nombre de modelo.
        const fromAgent = provider === "claude" && info.model !== "inherit" && SAFE_MODEL.test(info.model) ? info.model : undefined;
        const model = models[lane] ?? fromAgent;
        const runId = randomBytes(6).toString("hex");
        let started = false;
        const fail = (raw: string, usage: Usage = {}) => {
          // stderr de un revisor puede citar algo que leyó: redactado y sin secuencias de control.
          const note = redact(stripControl(raw)).slice(0, 2000);
          if (started) append(ROOT, snap.id, FACTORY, { type: "run.finished", data: { runId, status: abort.signal.aborted ? "cancelled" : "failed", note, ...usage } }, `finish:${runId}`);
          return `${lane}: ✗ ${note}`;
        };
        try {
          const bin = await resolveProvider(provider, ROOT, TEST_PROVIDERS_DIR);
          if ("error" in bin) return fail(bin.error);
          // El pid es el de este proceso (el que registra y cancela), no el del CLI; el binario queda con su hash.
          append(ROOT, snap.id, FACTORY, { type: "run.started", data: { runId, role: lane, agent, provider, model: model ?? "por defecto", candidate: l.candidate, pid: process.pid, pidStart: processStart(process.pid), leaseUntil, binary: { real: bin.real, sha256: bin.sha256 } } });
          started = true;
          console.log(`· ${lane}: ${agent} con ${provider}${model ? `/${model}` : ""}…`);
          const task: ReviewTask = { ...shared, lane, agent, severities: lane === "security" ? "crítica|alta|media|baja" : "alta|media|baja" };
          // Se lanza la ruta real cuyo hash se registró, no el enlace del PATH (que podría cambiar entre medias).
          const res = await runReviewer(provider, task, info, { bin: bin.real, model, budgetUsd, signal: abort.signal });
          if (!res.ok) {
            const { model: _m, ...usage } = res.usage ?? {};
            return fail(res.error, usage);
          }
          const usage = { costUsd: res.output.costUsd, inputTokens: res.output.inputTokens, outputTokens: res.output.outputTokens };
          try {
            const r = recordReview(snap.id, lane, agent, { runId, candidate: l.candidate }, res.output.text, {
              actor: FACTORY,
              provider,
              model: res.output.model ?? model ?? "por defecto",
              launchedBy: "factory",
              ...usage,
            });
            const cost = usage.costUsd !== undefined ? ` · ${usage.costUsd.toFixed(2)} USD` : "";
            return `${lane}: ${r.verdict} · ${r.findings} hallazgos${cost}`;
          } catch (err) {
            // El informe ya costó: se guarda (redactado) para auditarlo aunque no cuente.
            const rejected = join(jobDir(ROOT, snap.id), "reviews", `rejected-${lane}-${runId}.md`);
            mkdirSync(join(jobDir(ROOT, snap.id), "reviews"), { recursive: true });
            writeFileSync(rejected, redact(res.output.text));
            return fail(`${err instanceof Error ? err.message : String(err)} (informe en ${relative(ROOT, rejected)})`, usage);
          }
        } catch (err) {
          // Solo este carril: los demás siguen y se registran (ya están costando).
          return fail(`error inesperado: ${err instanceof Error ? err.message : String(err)}`);
        }
      }),
    );
    const results = settled.map((r) => (r.status === "fulfilled" ? r.value : `✗ ${String(r.reason)}`));
    for (const line of results) console.log(line);
    if (results.some((r) => r.includes("✗"))) process.exitCode = 1;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    rmSync(inputsDir, { recursive: true, force: true });
  }
  if (loadJob(ROOT, snap.id).state === "CANCEL_REQUESTED") {
    transition(loadJob(ROOT, snap.id), "CANCELLED", "cancelado durante las revisiones", FACTORY);
    return;
  }
  closeReviewing(snap.id);
}

// ── Entrada externa (fase 3) ──────────────────────────────────────────

const SENTRY_PROJECT_RE = /^[\w.-]{1,100}$/;
const TRUSTED_FILE = () => join(ROOT, ".factory", "trusted-sources.json");

function readTrusted(): { github: string[]; sentry: string[] } {
  try {
    const raw = JSON.parse(readFileSync(TRUSTED_FILE(), "utf8")) as { github?: unknown; sentry?: unknown };
    const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    return { github: list(raw.github).filter((r) => REPO_RE.test(r)).map((r) => r.toLowerCase()), sentry: list(raw.sentry).filter((p) => SENTRY_PROJECT_RE.test(p)) };
  } catch {
    return { github: [], sentry: [] };
  }
}

function writeTrusted(trusted: { github: string[]; sentry: string[] }, by: string) {
  mkdirSync(join(ROOT, ".factory"), { recursive: true });
  // tmp + rename: un corte a mitad no deja el archivo truncado.
  const tmp = `${TRUSTED_FILE()}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ ...trusted, updatedBy: by, updatedAt: new Date().toISOString() }, null, 2)}\n`);
  renameSync(tmp, TRUSTED_FILE());
}

/** Issue de GitHub de un repositorio de confianza, leído con `gh` (sin shell; el texto es de un tercero). */
async function fromIssue(raw: string) {
  const ref = parseIssueRef(raw);
  if (!ref) throw new Refused(`Referencia de issue no válida: ${stripControl(raw).slice(0, 80)} (usa owner/repo#n o la URL de github.com).`);
  if (!readTrusted().github.includes(ref.repo)) throw new Refused(`${ref.repo} no es un repositorio de confianza. Una persona lo añade con: npx tsx scripts/factory.ts trust github ${ref.repo}`);
  // Mismas defensas que con los revisores: nada dentro del repo ni en un directorio temporal.
  const tool = await resolveTool("gh", ROOT, TEST_PROVIDERS_DIR);
  if ("error" in tool) throw new Refused(tool.error);
  const gh = tool.real;
  let json: unknown;
  try {
    // Entorno por lista blanca más la autenticación de gh, y fuera del repo: gh no necesita nada más.
    const env = childEnv();
    // Sin GH_HOST/GH_ENTERPRISE_*: los repositorios de confianza son de github.com, no de otro host.
    for (const [k, v] of Object.entries(process.env)) if (/^(GH_TOKEN|GITHUB_TOKEN|GH_CONFIG_DIR)$/.test(k)) env[k] = v;
    const out = execFileSync(gh, ["issue", "view", String(ref.number), "--repo", ref.repo, "--json", "number,title,body,url,state,labels,author"], { encoding: "utf8", timeout: 60_000, maxBuffer: 10 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"], env, cwd: tmpdir() });
    json = JSON.parse(out);
  } catch (err) {
    throw new Refused(`gh no pudo leer ${ref.repo}#${ref.number}: ${redact(stripControl(err instanceof Error ? err.message : String(err))).slice(0, 300)}`);
  }
  const res = issueIntake(ref, json);
  if ("error" in res) throw new Refused(res.error);
  return res;
}

/** Donde una persona deja los incidentes exportados: el agente desatendido no puede escribir aquí. */
const SENTRY_INBOX = () => join(ROOT, ".factory", "inbox", "sentry");

/**
 * Incidente de Sentry exportado a JSON (el CLI no habla con la API de Sentry: nada de tokens aquí). El
 * proyecto lo declara el propio archivo, así que no basta: el archivo debe estar en la bandeja que deja una
 * persona (.factory/inbox/sentry/), y su proyecto en la lista de confianza.
 */
function fromSentry(file: string) {
  let json: unknown;
  let abs: string;
  try {
    abs = insideRoot(resolve(ROOT, file));
  } catch {
    abs = "";
  }
  const inbox = existsSync(SENTRY_INBOX()) ? realpathSync(SENTRY_INBOX()) : "";
  if (!abs || !inbox || !abs.startsWith(`${inbox}/`)) throw new Refused("El incidente debe estar en .factory/inbox/sentry/ (lo deja ahí una persona tras exportarlo de Sentry).");
  try {
    if (statSync(abs).size > 5 * 1024 * 1024) throw new Refused("El incidente pesa más de 5 MB: exporta solo el evento.");
    json = JSON.parse(readFileSync(abs, "utf8"));
  } catch (err) {
    if (err instanceof Refused) throw err;
    throw new Refused("No pude leer el incidente como JSON (¿permisos o formato?).");
  }
  if (typeof json !== "object" || json === null || Array.isArray(json)) throw new Refused("El JSON no es un evento o issue de Sentry.");
  const ev = json as { project?: { slug?: unknown }; projectSlug?: unknown };
  const project = (typeof ev.project === "object" && ev.project !== null ? ev.project.slug : undefined) ?? ev.projectSlug;
  if (typeof project !== "string" || !readTrusted().sentry.includes(project)) {
    throw new Refused(`El proyecto de Sentry ${typeof project === "string" ? stripControl(project).slice(0, 60) : "(sin proyecto)"} no es de confianza. Una persona lo añade con: npx tsx scripts/factory.ts trust sentry <proyecto>`);
  }
  const res = sentryIntake(json);
  if ("error" in res) throw new Refused(res.error);
  return res;
}

/** Registro roto → no se decide nada. Reglas cambiadas (guías, agentes, skills u orquestador) → decide una persona. */
function integrity(snap: JobSnapshot): { broken: string[]; rulesChanged: boolean } {
  return { broken: verifyJob(ROOT, readEvents(ROOT, snap.id)), rulesChanged: snap.created.brainSnapshot !== brainSnapshot(ROOT) };
}

function gate(snap: JobSnapshot) {
  if (snap.state !== "CONSOLIDATING") throw new Refused(`El gate se evalúa en CONSOLIDATING; el trabajo está en ${snap.state}.`);
  const decision = evaluateGate(snap, liveOf(snap));
  const { broken, rulesChanged } = integrity(snap);
  if (broken.length) {
    decision.pass = false;
    decision.blockers.unshift(...broken.map((p) => `integridad: ${p}`));
    decision.next = "BLOCKED";
  }
  // Una spec aprobada no se reescribe a posteriori para que cuadre con lo construido: el archivo debe
  // seguir igual que lo registrado y, si se exigía aprobación, igual que lo que la persona aprobó.
  const spec = latestArtifact(snap, "spec");
  // La última decisión sobre la spec, sea cual sea: un rechazo posterior anula una aprobación anterior.
  const lastSpecDecision = snap.approvals.filter((a) => a.gate === "spec").at(-1);
  const approvedSpec = lastSpecDecision?.decision === "approve" ? lastSpecDecision : undefined;
  const specDrift = spec && fileSha(join(ROOT, spec.path)) !== spec.sha256
    ? `la spec ${spec.path} cambió desde que se registró (v${spec.version})`
    : snap.created.requireSpecApproval && spec && approvedSpec?.boundTo !== spec.sha256
      ? `la spec registrada (v${spec.version}) no es la que aprobó la persona`
      : null;
  if (specDrift) {
    decision.pass = false;
    decision.blockers.push(specDrift);
    if (decision.next !== "BLOCKED") decision.next = snap.repairCycles >= snap.maxRepairs ? "BLOCKED" : "FIXING";
  }
  if (!broken.length && rulesChanged && !isReadOnly(snap)) {
    // El cambio toca las reglas con las que se juzga: no puede aprobarse a sí mismo.
    decision.humanApproval.push("cambian las reglas de la fábrica (guías, agentes, skills u orquestador)");
    if (decision.pass && snap.created.requireHumanApproval) decision.next = "AWAITING_DELIVERY_APPROVAL";
  }
  append(ROOT, snap.id, FACTORY, { type: "gate.evaluated", data: decision });
  for (const m of decision.missing) console.log(`falta     ${m}`);
  for (const b of decision.blockers) console.log(`bloquea   ${b}`);
  const asks = Boolean(snap.created.requireHumanApproval);
  for (const h of decision.humanApproval) console.log(`${asks ? "humano " : "aviso  "}   ${h}`);
  if (decision.missing.length) {
    process.exitCode = 1;
    console.log("Gate incompleto: aporta la evidencia que falta.");
    return;
  }
  const reason = decision.pass ? (decision.humanApproval.length ? `aprobado; ${asks ? "requiere persona" : "avisos"}: ${decision.humanApproval.join("; ")}` : "aprobado") : decision.blockers.slice(0, 5).join("; ");
  const now = transition(snap, decision.next, reason, FACTORY, { gated: true });
  console.log(`→ ${now.state}`);
  if (now.state === "FIXING") console.log(`Ronda ${now.repairCycles}/${now.maxRepairs}: corrige los bloqueos con el builder dueño de cada archivo y vuelve a VERIFYING.`);
  if (now.state === "AWAITING_DELIVERY_APPROVAL") console.log(`Pide a la persona que ejecute en su terminal: npx tsx scripts/factory.ts approve ${now.id} delivery`);
  if (!decision.pass) process.exitCode = 1;
}

function deliver(snap: JobSnapshot) {
  if (snap.state !== "PREPARING_PR") throw new Refused(`Solo se entrega en PREPARING_PR; el trabajo está en ${snap.state}.`);
  const l = liveOf(snap);
  if (!snap.lastGate?.pass || snap.lastGate.candidate !== l.candidate) {
    throw new Refused(`El candidato cambió desde el gate (${snap.lastGate?.candidate ?? "—"} → ${l.candidate}): vuelve a verificar.`);
  }
  const { broken } = integrity(snap);
  if (broken.length) throw new Refused(`Registro alterado: ${broken.join("; ")}`);
  const recheck = evaluateGate(snap, l);
  if (!recheck.pass) throw new Refused(`El gate ya no pasa: ${[...recheck.missing, ...recheck.blockers].join("; ")}`);
  const dir = join(jobDir(ROOT, snap.id), "delivery");
  mkdirSync(dir, { recursive: true });
  // Versión en el nombre: una entrega repetida no pisa la anterior (cuyo hash sigue en el registro).
  const version = snap.artifacts.filter((a) => a.kind === "patch").length + 1;
  const tag = `${l.candidate.replace("+", "-")}-v${version}`;
  const patchPath = join(dir, `${tag}.patch`);
  const prPath = join(dir, `${tag}-pr.md`);
  const diff = patch(ROOT, snap.created.base);
  if (candidate(ROOT) !== l.candidate) throw new Refused("El árbol cambió mientras se generaba el parche: vuelve a verificar.");
  // Redactar dentro de un parche lo dejaría inaplicable (y corrompería binarios): mejor no entregarlo.
  const pr = renderReport(snap, l);
  for (const [what, text] of [["El parche", diff], ["El borrador de PR", pr]] as const) {
    const hit = findSecret(text);
    if (hit) {
      const file = text.split("\n").slice(0, hit.line).reverse().find((x) => x.startsWith("+++ b/") || x.startsWith("diff --git"));
      throw new Refused(`${what} contiene algo con forma de credencial (${hit.match}… en la línea ${hit.line}${file ? `, ${file}` : ""}): quítalo del cambio antes de entregar.`);
    }
  }
  writeFileSync(patchPath, diff);
  writeFileSync(prPath, pr);
  for (const [kind, path, content] of [["patch", patchPath, diff], ["pr-draft", prPath, readFileSync(prPath, "utf8")]] as const) {
    const sha256 = createHash("sha256").update(content).digest("hex");
    append(ROOT, snap.id, FACTORY, { type: "artifact.added", data: { kind, path: relative(ROOT, path), sha256, version } }, `deliver:${l.candidate}:${kind}:v${version}`);
  }
  const now = transition(loadJob(ROOT, snap.id), "PR_READY", `parche y borrador de PR para ${l.candidate}`, FACTORY, { gated: true });
  console.log(`→ ${now.state}`);
  console.log(`Parche:          ${relative(ROOT, patchPath)}`);
  console.log(`Borrador de PR:  ${relative(ROOT, prPath)}`);
  console.log("La fábrica no hace commit, push ni PR. Si la persona lo pide:");
  if (["main", "master"].includes(branch(ROOT))) console.log(`  git switch -c factory/${snap.id}`);
  const files = l.files.filter((f) => !isSecretPath(f));
  if (files.length < l.files.length) console.log(`  (fuera del parche por parecer secretos: ${l.files.filter(isSecretPath).join(", ")})`);
  console.log(`  git add -- ${files.map(shellQuote).join(" ")}`);
  console.log(`  gh pr create --draft --body-file ${relative(ROOT, prPath)}`);
  console.log(`Después: npx tsx scripts/factory.ts advance ${snap.id} COMPLETED`);
}

async function approve(snap: JobSnapshot) {
  const gateName = positional[1] as GateName | undefined;
  const states: Record<GateName, JobState> = { scope: "AWAITING_SCOPE_APPROVAL", spec: "AWAITING_SPEC_APPROVAL", delivery: "AWAITING_DELIVERY_APPROVAL" };
  if (!gateName || !states[gateName]) throw new Refused("Gate no válido: scope, spec o delivery.");
  if (!humanTerminal()) throw new Refused("Las aprobaciones solo se firman desde la terminal de una persona, no desde un agente.");
  if (snap.state !== states[gateName]) throw new Refused(`El trabajo no espera la aprobación de ${gateName} (está en ${snap.state}).`);
  const l = liveOf(snap);
  if (gateName === "spec") specUnchanged(snap);
  if (gateName === "delivery" && (!snap.lastGate?.pass || snap.lastGate.candidate !== l.candidate)) {
    throw new Refused(`El árbol cambió desde el gate (${snap.lastGate?.candidate ?? "—"} → ${l.candidate}): no se aprueba algo que nadie revisó. El director debe volver a VERIFYING.`);
  }
  console.log(renderStatus(snap, l));
  if (gateName === "spec") console.log(`\nSpec: ${stripControl(latestArtifact(snap, "spec")?.path ?? "—")}`);
  // La persona ve el estado del registro y por qué se le pide firmar.
  const { broken, rulesChanged } = integrity(snap);
  if (broken.length) throw new Refused(`Registro alterado, no se aprueba nada: ${broken.join("; ")}`);
  if (rulesChanged) console.log("\nAtención: este cambio modifica las reglas de la fábrica (guías, agentes, skills u orquestador).");
  const decision = flags.has("reject") ? "reject" : "approve";
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`\nEscribe ${snap.id.slice(-4)} para ${decision === "approve" ? "APROBAR" : "RECHAZAR"} ${gateName}: `);
  rl.close();
  if (answer.trim() !== snap.id.slice(-4)) throw new Refused("No coincide: no se registró nada.");
  append(ROOT, snap.id, humanActor(), { type: "approval.recorded", data: { gate: gateName, decision, note: flag("note") ?? "", boundTo: approvalBinding(snap, gateName, l) } });
  console.log(`${gateName}: ${decision} registrado por ${humanActor()}.`);
}

async function main() {
  switch (cmd) {
    case "new": {
      // Desde fuera (issue o incidente) o a mano; el origen externo fija pedido, flujo y aprobación de spec.
      if ((flags.has("from-issue") || flags.has("from-sentry")) && process.env.JAV_FACTORY_UNATTENDED) {
        throw new Refused("En una ejecución desatendida (factory-improve.sh) no se abren trabajos desde fuera: tráelos en una sesión con una persona.");
      }
      const intake = flag("from-issue") ? await fromIssue(flag("from-issue")!) : flag("from-sentry") ? fromSentry(flag("from-sentry")!) : null;
      const request = intake?.request ?? (positional[0] && stripControl(positional[0]).trim());
      if (!request) throw new Refused('Uso: new "<pedido>" [--workflow …] | new --from-issue <o/r#n> | new --from-sentry <evento.json>');
      if (request.length > MAX_REQUEST) throw new Refused(`El pedido supera ${MAX_REQUEST} caracteres.`);
      const source = intake?.source ?? flag("source") ?? "manual";
      if (!intake && /^\s*(github|sentry)\s*:/i.test(source)) throw new Refused("Los orígenes github: y sentry: los fija --from-issue / --from-sentry.");

      const workflow = (flag("workflow") ?? intake?.workflow ?? "feature") as Workflow;
      if (!WORKFLOWS.includes(workflow)) throw new Refused(`Flujo no válido: ${workflow}. Válidos: ${WORKFLOWS.join(", ")}.`);
      const lanes = flag("lanes")?.split(",").map((s) => s.trim()).filter(Boolean);
      const badLane = lanes?.find((x) => !lookup(LANE_AGENTS, x));
      if (badLane) throw new Refused(`Carril no válido: ${badLane}.`);
      const rapido = flags.has("rapido");
      const maxRepairs = Number(flag("max-repairs") ?? (rapido ? RAPID_MAX_REPAIRS : DEFAULT_MAX_REPAIRS));
      if (!Number.isInteger(maxRepairs) || maxRepairs < 0 || maxRepairs > 5) throw new Refused("--max-repairs entre 0 y 5.");
      if (rapido && maxRepairs > RAPID_MAX_REPAIRS) throw new Refused(`El modo rápido admite como mucho ${RAPID_MAX_REPAIRS} ronda de corrección.`);
      const readOnly = workflow === "review-only" || workflow === "audit-only";
      const dirty = dirtyFiles(ROOT);
      if (!readOnly) {
        const busy = activeWriteJob();
        if (busy) throw new Refused(`Ya hay un trabajo que escribe en este árbol: ${busy.id} (${busy.state}). Termínalo o cancélalo, o usa un worktree (scripts/factory-improve.sh).`);
        if (dirty.length && !flags.has("allow-dirty")) {
          throw new Refused(`Hay cambios sin confirmar que no son de este trabajo (${dirty.slice(0, 5).join(", ")}${dirty.length > 5 ? "…" : ""}): se mezclarían con la entrega. Haz commit o usa un worktree; --allow-dirty si son parte del pedido.`);
        }
      }
      const id = newJobId();
      // Comprobar duplicados y crear bajo un mismo candado: dos `new` del mismo issue a la vez no abren dos trabajos.
      withDirLock(jobsDir(ROOT), () => {
        if (intake) {
          const all = listJobs(ROOT).map((x) => ({ id: x, job: tryLoadJob(ROOT, x) }));
          // Un registro ilegible podría ser justo el trabajo vivo de este issue: no se adivina, se para.
          const broken = all.filter((x) => !x.job).map((x) => x.id);
          if (broken.length) throw new Refused(`No puedo leer el registro de ${broken.join(", ")}: no sé si ya hay un trabajo para ${intake.source}. Revísalo (verify) antes de abrir otro.`);
          const dup = all.map((x) => x.job!).find((j) => j.created.source === intake.source && !TERMINAL.includes(j.state));
          if (dup) throw new Refused(`Ya hay un trabajo para ${intake.source}: ${dup.id} (${dup.state}).`);
        }
        append(ROOT, id, DIRECTOR, {
          type: "job.created",
          data: {
            request,
            workflow,
            source,
            base: head(ROOT),
            branch: branch(ROOT),
            candidate: candidate(ROOT),
            dirtyAtStart: dirty,
            policyVersion: POLICY_VERSION,
            brainSnapshot: brainSnapshot(ROOT, "HEAD"),
            maxRepairs,
            requireSpecApproval: flags.has("aprobar-spec"),
            requireHumanApproval: flags.has("aprobar"),
            ...(rapido ? { rapido } : {}),
            ...(lanes?.length ? { lanes } : {}),
            ...(intake ? { payloadSha256: intake.payloadSha256 } : {}),
          },
        });
      });
      transition(loadJob(ROOT, id), "TRIAGING", "recibido", FACTORY);
      console.log(id);
      return;
    }
    case "list": {
      for (const note of recover()) console.log(`recuperado: ${note}`);
      for (const id of listJobs(ROOT)) {
        const j = loadJob(ROOT, id);
        console.log(`${id}  ${j.state.padEnd(26)} ${j.created.workflow.padEnd(11)} ${j.created.request.split("\n")[0]!.slice(0, 70)}`);
      }
      return;
    }
    case "verify": {
      const snap = job(positional[0]);
      const { broken, rulesChanged } = integrity(snap);
      console.log(broken.length ? broken.map((p) => `✗ ${p}`).join("\n") : "Registro íntegro: secuencia, logs, informes y entregas coinciden.");
      if (rulesChanged) console.log("Aviso: las reglas de la fábrica cambiaron desde que empezó el trabajo (la entrega pedirá persona).");
      if (broken.length) process.exitCode = 1;
      return;
    }
    case "recover": {
      const notes = recover();
      console.log(notes.length ? notes.join("\n") : "Nada que recuperar.");
      return;
    }
    case "status": {
      const snap = job(positional[0]);
      console.log(renderStatus(snap, liveOf(snap)));
      if (snap.created.brainSnapshot !== brainSnapshot(ROOT)) console.log("\nAviso: guías, agentes o skills cambiaron desde que empezó el trabajo.");
      return;
    }
    case "lanes":
      printLanes(job(positional[0]));
      return;
    case "report": {
      const snap = job(positional[0]);
      const out = join(ROOT, ".factory", "runs", `job-${snap.id}.md`);
      mkdirSync(join(ROOT, ".factory", "runs"), { recursive: true });
      writeFileSync(out, renderReport(snap, liveOf(snap)));
      console.log(relative(ROOT, out));
      return;
    }
    case "advance": {
      const snap = job(positional[0]);
      const target = positional[1];
      if (!target) throw new Refused("Uso: advance <id> <ESTADO|resume>");
      if (target === "resume") {
        if (!snap.resumeTo) throw new Refused(`${snap.state} no es una pausa que se pueda reanudar.`);
        if (snap.state === "BLOCKED" && !humanTerminal()) throw new Refused("Un trabajo BLOQUEADO lo reanuda una persona desde su terminal, tras resolver el bloqueo.");
        const now = transition(snap, snap.resumeTo, flag("reason") ?? "reanudado", snap.state === "BLOCKED" ? humanActor() : DIRECTOR, { resume: true });
        console.log(`→ ${now.state}`);
        return;
      }
      if (target === "CANCELLED" || target === "CANCEL_REQUESTED") throw new Refused("Usa `cancel <id>`.");
      const now = transition(snap, target as JobState, flag("reason") ?? "");
      console.log(`→ ${now.state}`);
      if (now.state === "REVIEWING") printLanes(now);
      return;
    }
    case "check":
      await checks(job(positional[0]));
      return;
    case "review":
      review(job(positional[0]));
      return;
    case "review-run":
      await reviewRun(job(positional[0]));
      return;
    case "gate":
      gate(job(positional[0]));
      return;
    case "deliver":
      deliver(job(positional[0]));
      return;
    case "approve":
      await approve(job(positional[0]));
      return;
    case "artifact": {
      const snap = job(positional[0]);
      const [, kind, path] = positional;
      if (kind !== "spec" || !path) throw new Refused("Uso: artifact <id> spec <ruta en docs/specs/>");
      if (stripControl(path) !== path) throw new Refused("La ruta de la spec contiene caracteres de control.");
      if (!existsSync(resolve(ROOT, path))) throw new Refused("La spec debe ser un archivo existente en docs/specs/.");
      const abs = insideRoot(resolve(ROOT, path));
      if (!relative(realpathSync(ROOT), abs).startsWith("docs/specs/")) throw new Refused("La spec debe ser un archivo existente en docs/specs/.");
      // La spec se registra mientras se escribe o se espera su aprobación; después ya es la base del
      // trabajo y cambiarla exige un trabajo nuevo (si no, se aprobaría v1 y se construiría contra v2).
      if (snap.state !== "SPECIFYING" && snap.state !== "AWAITING_SPEC_APPROVAL") {
        throw new Refused(`La spec solo se registra en SPECIFYING o AWAITING_SPEC_APPROVAL (el trabajo está en ${snap.state}).`);
      }
      const content = readFileSync(abs);
      const sha256 = createHash("sha256").update(content).digest("hex");
      const last = latestArtifact(snap, kind);
      if (last && last.sha256 === sha256 && last.path === relative(realpathSync(ROOT), abs)) {
        console.log(`spec v${last.version} · ${sha256.slice(0, 12)} (sin cambios)`);
        return;
      }
      const version = snap.artifacts.filter((a) => a.kind === kind).length + 1;
      const copy = join(jobDir(ROOT, snap.id), "artifacts", `spec-v${version}.md`);
      mkdirSync(join(jobDir(ROOT, snap.id), "artifacts"), { recursive: true });
      // Los mismos bytes que se hashearon: la copia no puede divergir del sha registrado.
      writeFileSync(copy, content);
      const e = append(ROOT, snap.id, DIRECTOR, { type: "artifact.added", data: { kind, path: relative(realpathSync(ROOT), abs), sha256, version } }, `artifact:${kind}:v${version}:${sha256}`);
      console.log(`spec v${e.type === "artifact.added" ? e.data.version : version} · ${sha256.slice(0, 12)}`);
      return;
    }
    case "run-start": {
      const snap = job(positional[0]);
      const [, role, agent] = positional;
      const agents = lookup(ROLE_AGENTS, role);
      if (!agents) throw new Refused(`Rol no válido: ${role ?? "(falta)"}. Válidos: ${Object.keys(ROLE_AGENTS).join(", ")}.`);
      if (!agent || !agents.includes(agent)) throw new Refused(`El rol ${role} lo cubren: ${ROLE_AGENTS[role]!.join(", ")}.`);
      const info = agent === "director" ? { model: "sesión principal" } : agentInfo(ROOT, agent);
      if (!info) throw new Refused(`No encuentro el agente ${agent} en .claude/agents.`);
      if (TERMINAL.includes(snap.state) || snap.state === "CANCEL_REQUESTED") throw new Refused(`El trabajo está ${snap.state}.`);
      const runId = randomBytes(6).toString("hex");
      append(ROOT, snap.id, DIRECTOR, { type: "run.started", data: { runId, role, agent, provider: flag("provider") ?? "claude", model: flag("model") ?? info.model, candidate: candidate(ROOT) } });
      console.log(runId);
      return;
    }
    case "run-finish": {
      const snap = job(positional[0]);
      const [, runId, status] = positional;
      if (!runId || !snap.runs.some((r) => r.runId === runId && !r.finished)) throw new Refused(`No hay una ejecución abierta ${runId ?? ""}.`);
      if (status !== "succeeded" && status !== "failed" && status !== "cancelled") throw new Refused("Estado: succeeded, failed o cancelled.");
      append(ROOT, snap.id, DIRECTOR, { type: "run.finished", data: { runId, status, note: flag("note") ?? "" } }, `finish:${runId}`);
      return;
    }
    case "resolve": {
      const snap = job(positional[0]);
      const [, print, status] = positional;
      const reason = flag("reason");
      if (status !== "false-positive" && status !== "accepted-risk") throw new Refused("Estado: false-positive o accepted-risk.");
      if (!reason) throw new Refused("--reason es obligatorio: una supresión sin motivo no vale.");
      if (!snap.reviews.some((r) => r.findings.some((f) => f.fingerprint === print))) throw new Refused(`No hay ningún hallazgo con huella ${print}.`);
      const actor = humanTerminal() ? humanActor() : DIRECTOR;
      append(ROOT, snap.id, actor, { type: "finding.resolved", data: { fingerprint: print!, status, rationale: reason } });
      console.log(`${print}: ${status} por ${actor}${actor === DIRECTOR ? " (si es media o mayor, sigue bloqueando hasta que una persona lo confirme desde su terminal o una revisión nueva ya no lo reporte)" : ""}.`);
      return;
    }
    case "trust": {
      // Qué repositorios de GitHub y proyectos de Sentry pueden abrir trabajos: lo decide una persona.
      const kind = positional[0];
      let value = positional[1];
      if (kind !== "github" && kind !== "sentry") throw new Refused("Uso: trust github <owner/repo> | trust sentry <proyecto> [--remove]");
      if (!value || !(kind === "github" ? REPO_RE.test(value) : SENTRY_PROJECT_RE.test(value))) throw new Refused(`Valor no válido: ${value ?? "(falta)"}`);
      if (!humanTerminal()) throw new Refused("Las fuentes de confianza las fija una persona, desde su terminal.");
      const trusted = readTrusted();
      const list = new Set(trusted[kind]);
      if (kind === "github") value = value.toLowerCase();
      if (flags.has("remove")) list.delete(value);
      else list.add(value);
      trusted[kind] = [...list].sort();
      writeTrusted(trusted, humanActor());
      console.log(`Confianza ${kind}: ${trusted[kind].join(", ") || "(ninguna)"}`);
      return;
    }
    case "dashboard": {
      // Panel local (HTML estático, sin red ni scripts) con todos los trabajos; --open lo abre en el navegador.
      const ids = listJobs(ROOT);
      const loaded = ids.map((x) => ({ id: x, job: tryLoadJob(ROOT, x) }));
      const out = join(ROOT, ".factory", "runs", "dashboard.html");
      mkdirSync(join(ROOT, ".factory", "runs"), { recursive: true });
      writeFileSync(out, renderDashboard(loaded.flatMap((x) => (x.job ? [x.job] : [])), loaded.filter((x) => !x.job).map((x) => x.id)));
      console.log(relative(ROOT, out));
      if (flags.has("open")) execFileSync("/usr/bin/open", [out]);
      return;
    }
    case "sources": {
      const trusted = readTrusted();
      console.log(`github: ${trusted.github.join(", ") || "(ninguno)"}\nsentry: ${trusted.sentry.join(", ") || "(ninguno)"}`);
      return;
    }
    case "grant": {
      // Más rondas para un trabajo que agotó las suyas: decisión de una persona, nunca del director.
      const snap = job(positional[0]);
      const extra = Number(positional[1]);
      if (!humanTerminal()) throw new Refused("Solo una persona concede rondas, desde su terminal.");
      if (TERMINAL.includes(snap.state)) throw new Refused(`El trabajo ya está ${snap.state}.`);
      if (!Number.isInteger(extra) || extra < 1 || extra > 3) throw new Refused("Uso: grant <id> <1-3> --reason \"…\"");
      const reason = flag("reason");
      if (!reason) throw new Refused("--reason es obligatorio.");
      append(ROOT, snap.id, humanActor(), { type: "rounds.granted", data: { extra, reason } });
      const now = loadJob(ROOT, snap.id);
      console.log(`Rondas: ${now.repairCycles}/${now.maxRepairs}.${now.state === "BLOCKED" ? ` Reanuda con: npx tsx scripts/factory.ts advance ${now.id} resume` : ""}`);
      return;
    }
    case "cancel": {
      const snap = job(positional[0]);
      if (TERMINAL.includes(snap.state)) throw new Refused(`El trabajo ya está ${snap.state}.`);
      const now = snap.state === "CANCEL_REQUESTED" ? snap : transition(snap, "CANCEL_REQUESTED", flag("reason") ?? "cancelado por el director");
      const active = now.runs.filter((r) => !r.finished && r.pid !== undefined && pidIsFactory(r.pid, r.pidStart));
      for (const run of active) process.kill(run.pid!, "SIGTERM");
      if (!active.length) transition(loadJob(ROOT, now.id), "CANCELLED", "sin procesos activos", FACTORY);
      console.log(active.length ? `Cancelando: señal enviada a ${active.length} proceso(s); quedará CANCELLED al terminar.` : "→ CANCELLED");
      return;
    }
    default:
      console.error("Uso: npx tsx scripts/factory.ts <new|list|status|dashboard|lanes|advance|check|review-run|review|gate|deliver|approve|grant|trust|sources|artifact|run-start|run-finish|resolve|cancel|recover|verify|report> …");
      process.exitCode = 2;
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = err instanceof Refused ? 1 : 2;
});
