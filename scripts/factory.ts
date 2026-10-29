/**
 * Orquestador de la fábrica (jav-factory): trabajos con estados, recibos, revisiones y gates.
 * El director de /jav-factory lo llama en cada paso; la política (scripts/factory/policy.ts) acepta o
 * rechaza cada transición. Registro en .factory/jobs/<id>/. Guía: docs/jav-factory/README.md.
 *
 *   npx tsx scripts/factory.ts new "<pedido>" [--workflow feature|bugfix|ui-change|refactor|review-only|audit-only]
 *                              [--lanes design,security] [--aprobar-spec] [--max-repairs 2] [--source manual] [--allow-dirty]
 *   npx tsx scripts/factory.ts list | recover
 *   npx tsx scripts/factory.ts status|lanes|report|gate|deliver|cancel <id>
 *   npx tsx scripts/factory.ts advance <id> <ESTADO|resume> [--reason "…"]
 *   npx tsx scripts/factory.ts check <id> [typecheck test build ui-shots]
 *   npx tsx scripts/factory.ts run-start <id> <code-review|design|security> <agente>   (antes de lanzar cada revisor)
 *   npx tsx scripts/factory.ts review <id> <code-review|design|security> --candidate <c> --file <informe.md> [--provider claude] [--model sonnet]
 *   npx tsx scripts/factory.ts artifact <id> spec <ruta>
 *   npx tsx scripts/factory.ts run-start <id> <rol> <agente> [--provider claude] [--model opus]   → imprime runId
 *   npx tsx scripts/factory.ts run-finish <id> <runId> <succeeded|failed|cancelled> [--note "…"]
 *   npx tsx scripts/factory.ts resolve <id> <huella> <false-positive|accepted-risk> --reason "…"
 *   npx tsx scripts/factory.ts approve <id> <scope|spec|delivery> [--reject] [--note "…"]   (solo humano, en su terminal)
 */
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join, relative, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { runCheck } from "./factory/checks.ts";
import { findSecret, parseReview, redact, stripControl } from "./factory/findings.ts";
import { fileSha, verifyJob } from "./factory/integrity.ts";
import {
  HUMAN_PREFIX,
  isReadOnly,
  latestArtifact,
  reviewsFor,
  STATES,
  TERMINAL,
  WORKFLOWS,
  type EventBody,
  type GateName,
  type JobSnapshot,
  type JobState,
  type Workflow,
} from "./factory/model.ts";
import {
  approvalBinding,
  CHECKS,
  DEFAULT_MAX_REPAIRS,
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
import { renderReport, renderStatus } from "./factory/render.ts";
import { append, jobDir, listJobs, loadJob, newJobId, readEvents } from "./factory/store.ts";
import { agentInfo, branch, brainSnapshot, candidate, dirtyFiles, head, isSecretPath, live, patch } from "./factory/workspace.ts";

// JAV_FACTORY_ROOT solo lo usan las pruebas (un repo temporal); por defecto, este repositorio.
const ROOT = process.env.JAV_FACTORY_ROOT ? resolve(process.env.JAV_FACTORY_ROOT) : fileURLToPath(new URL("..", import.meta.url));
const DIRECTOR = "director";
const FACTORY = "fábrica";
const AGENT_RUN_STALE_MS = 3 * 60 * 60_000;
const MAX_REQUEST = 20_000;

class Refused extends Error {}

const [cmd, ...rest] = process.argv.slice(2);
const positional: string[] = [];
const flags = new Map<string, string | true>();
for (let i = 0; i < rest.length; i++) {
  const a = rest[i]!;
  if (a.startsWith("--")) {
    const next = rest[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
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

/** Terminal de una persona: con TTY y fuera de las shells de agentes (Claude Code, Codex). */
function humanTerminal(): boolean {
  const agentEnv = ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CODEX_SANDBOX", "CODEX_SANDBOX_NETWORK_DISABLED", "CODEX_THREAD_ID"];
  return Boolean(process.stdin.isTTY && process.stdout.isTTY) && !agentEnv.some((k) => process.env[k]);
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
  const checks = requiredChecks(snap, l.files);
  if (checks.length) console.log(`Comprobaciones: ${checks.map((c) => c.name).join(", ")}`);
}

function activeWriteJob(): JobSnapshot | undefined {
  return listJobs(ROOT)
    .map((id) => loadJob(ROOT, id))
    .find((j) => !TERMINAL.includes(j.state) && !isReadOnly(j));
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
  const names = (requested.length ? requested : requiredChecks(snap, l.files).map((c) => c.name)) as CheckName[];
  const ordered = CHECKS.filter((c) => names.includes(c));
  if (!ordered.length) {
    console.log("No hay comprobaciones obligatorias para este trabajo.");
    return;
  }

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
      const receipt = await runCheck(ROOT, snap.id, name, abort.signal);
      append(ROOT, snap.id, FACTORY, { type: "check.recorded", data: receipt }, `check:${runId}:${name}`);
      console.log(`${receipt.status}${receipt.exitCode !== null ? ` (código ${receipt.exitCode})` : ""}${receipt.reason ? ` — ${receipt.reason}` : ""} · ${receipt.log}`);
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
    else if (now.verifyRetries < now.created.maxRepairs) now = transition(now, "FIXING", "fallaron comprobaciones obligatorias", FACTORY);
    else now = transition(now, "BLOCKED", `fallan comprobaciones tras ${now.created.maxRepairs} rondas`, FACTORY);
    console.log(`→ ${now.state}`);
    if (now.state === "REVIEWING") printLanes(now);
  }
  if (failed || inconclusive) process.exitCode = 1;
}

function review(snap: JobSnapshot) {
  const lane = positional[1];
  if (!lookup(LANE_AGENTS, lane)) throw new Refused(`Carril no válido: ${lane ?? "(falta)"}. Válidos: ${Object.keys(LANE_AGENTS).join(", ")}.`);
  if (snap.state !== "REVIEWING") throw new Refused(`Las revisiones se registran en REVIEWING; el trabajo está en ${snap.state}.`);
  const agent = LANE_AGENTS[lane!]!;
  const info = agentInfo(ROOT, agent);
  if (!info) throw new Refused(`No encuentro el agente ${agent} en .claude/agents.`);
  if (!info.readOnly) throw new Refused(`${agent} puede editar: un revisor con Edit/Write no puede aprobar.`);
  const l = liveOf(snap);
  const claimed = flag("candidate");
  if (!claimed) throw new Refused(`Falta --candidate (el candidato que se dio al revisor). Actual: ${l.candidate}.`);
  if (claimed !== l.candidate) throw new Refused(`El árbol cambió desde que se lanzó la revisión (${claimed} → ${l.candidate}): repite la revisión.`);
  if (reviewsFor(snap, l.candidate).has(lane!)) throw new Refused(`${lane} ya tiene revisión sobre ${l.candidate}: es inmutable. Si cambias el código, el candidato cambia y toca revisar de nuevo.`);
  // La revisión responde a una ejecución del revisor abierta sobre este mismo candidato.
  const run = snap.runs.find((r) => r.role === lane && r.agent === agent && r.candidate === l.candidate && !r.finished);
  if (!run) throw new Refused(`Antes de lanzar al revisor: run-start ${snap.id} ${lane} ${agent} (ata la ejecución al candidato ${l.candidate}).`);
  const file = flag("file");
  const raw = file ? readFileSync(insideRoot(file), "utf8") : readFileSync(0, "utf8");
  if (!raw.trim()) throw new Refused("El informe del revisor está vacío.");
  const text = redact(raw);
  const { verdict, findings } = parseReview(lane!, text);
  if (verdict === "missing") throw new Refused("El informe no termina con `VEREDICTO: APROBADO|CAMBIOS`: no se registra. Pide al revisor que lo repita con el formato de su skill.");
  const dir = join(jobDir(ROOT, snap.id), "reviews");
  mkdirSync(dir, { recursive: true });
  const digest = createHash("sha256").update(text).digest("hex");
  const artifactPath = join(dir, `${lane}-${l.candidate.replace("+", "-")}-${digest.slice(0, 8)}.md`);
  writeFileSync(artifactPath, text);
  const artifactSha256 = createHash("sha256").update(text).digest("hex");
  append(
    ROOT,
    snap.id,
    DIRECTOR,
    { type: "review.recorded", data: { lane, agent, provider: flag("provider") ?? "claude", model: flag("model") ?? info.model, candidate: l.candidate, verdict, findings, artifact: relative(ROOT, artifactPath), artifactSha256 } },
    `review:${lane}:${l.candidate}:${digest}`,
  );
  append(ROOT, snap.id, DIRECTOR, { type: "run.finished", data: { runId: run.runId, status: "succeeded", note: `informe ${digest.slice(0, 12)}` } }, `finish:${run.runId}`);
  console.log(`${lane}: ${verdict} · ${findings.length} hallazgos (${findings.map((f) => f.severity).join(", ") || "ninguno"})`);
  const now = loadJob(ROOT, snap.id);
  const reviews = reviewsFor(now, l.candidate);
  const pending = planLanes(now, l.files, l.diffLines).lanes.filter((x) => !reviews.has(x.lane));
  if (!pending.length) {
    transition(now, "CONSOLIDATING", "todos los carriles revisaron el mismo candidato", FACTORY);
    console.log("→ CONSOLIDATING (ejecuta `gate`).");
  } else console.log(`Faltan: ${pending.map((p) => p.lane).join(", ")}.`);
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
    if (decision.next !== "BLOCKED") decision.next = snap.repairCycles >= snap.created.maxRepairs ? "BLOCKED" : "FIXING";
  }
  if (!broken.length && rulesChanged && !isReadOnly(snap)) {
    // El cambio toca las reglas con las que se juzga: no puede aprobarse a sí mismo.
    decision.humanApproval.push("cambian las reglas de la fábrica (guías, agentes, skills u orquestador)");
    if (decision.pass) decision.next = "AWAITING_DELIVERY_APPROVAL";
  }
  append(ROOT, snap.id, FACTORY, { type: "gate.evaluated", data: decision });
  for (const m of decision.missing) console.log(`falta     ${m}`);
  for (const b of decision.blockers) console.log(`bloquea   ${b}`);
  for (const h of decision.humanApproval) console.log(`humano    ${h}`);
  if (decision.missing.length) {
    process.exitCode = 1;
    console.log("Gate incompleto: aporta la evidencia que falta.");
    return;
  }
  const reason = decision.pass ? (decision.humanApproval.length ? `aprobado; requiere persona: ${decision.humanApproval.join("; ")}` : "aprobado") : decision.blockers.slice(0, 5).join("; ");
  const now = transition(snap, decision.next, reason, FACTORY, { gated: true });
  console.log(`→ ${now.state}`);
  if (now.state === "FIXING") console.log(`Ronda ${now.repairCycles}/${now.created.maxRepairs}: corrige los bloqueos con el builder dueño de cada archivo y vuelve a VERIFYING.`);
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
      const request = positional[0] && stripControl(positional[0]).trim();
      if (!request) throw new Refused('Uso: new "<pedido>" [--workflow …]');
      if (request.length > MAX_REQUEST) throw new Refused(`El pedido supera ${MAX_REQUEST} caracteres.`);
      const workflow = (flag("workflow") ?? "feature") as Workflow;
      if (!WORKFLOWS.includes(workflow)) throw new Refused(`Flujo no válido: ${workflow}. Válidos: ${WORKFLOWS.join(", ")}.`);
      const lanes = flag("lanes")?.split(",").map((s) => s.trim()).filter(Boolean);
      const badLane = lanes?.find((x) => !lookup(LANE_AGENTS, x));
      if (badLane) throw new Refused(`Carril no válido: ${badLane}.`);
      const maxRepairs = Number(flag("max-repairs") ?? DEFAULT_MAX_REPAIRS);
      if (!Number.isInteger(maxRepairs) || maxRepairs < 0 || maxRepairs > 5) throw new Refused("--max-repairs entre 0 y 5.");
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
      append(ROOT, id, DIRECTOR, {
        type: "job.created",
        data: {
          request,
          workflow,
          source: flag("source") ?? "manual",
          base: head(ROOT),
          branch: branch(ROOT),
          candidate: candidate(ROOT),
          dirtyAtStart: dirty,
          policyVersion: POLICY_VERSION,
          brainSnapshot: brainSnapshot(ROOT, "HEAD"),
          maxRepairs,
          requireSpecApproval: flags.has("aprobar-spec"),
          ...(lanes?.length ? { lanes } : {}),
        },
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
      console.log(`${print}: ${status} por ${actor}${actor === DIRECTOR ? " (si es alta o crítica, la entrega pedirá aprobación humana)" : ""}.`);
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
      console.error("Uso: npx tsx scripts/factory.ts <new|list|status|lanes|advance|check|review|gate|deliver|approve|artifact|run-start|run-finish|resolve|cancel|recover|report> …");
      process.exitCode = 2;
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = err instanceof Refused ? 1 : 2;
});
