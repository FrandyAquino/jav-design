import assert from "node:assert/strict";
import { test } from "node:test";
import { reduce, type EventBody, type FactoryEvent, type JobState, type Workflow } from "../../../scripts/factory/model.ts";
import { classifyRisk, evaluateGate, guard, LANE_AGENTS, mirrorTests, planLanes, requiredChecks, ROLE_AGENTS, type Live } from "../../../scripts/factory/policy.ts";

function job(workflow: Workflow, bodies: EventBody[], extra: Partial<Extract<EventBody, { type: "job.created" }>["data"]> = {}) {
  const created: EventBody = {
    type: "job.created",
    data: { request: "r", workflow, source: "manual", base: "b", branch: "x", candidate: "c0", dirtyAtStart: [], policyVersion: "1", brainSnapshot: "s", maxRepairs: 2, requireSpecApproval: false, ...extra },
  };
  // Las aprobaciones de estas pruebas las firma una persona; las forjadas se prueban aparte.
  const events = [created, ...bodies].map((b, i) => ({ seq: i + 1, id: `e${i}`, at: "2026-10-28T00:00:00Z", actor: b.type === "approval.recorded" ? "humano:t" : b.type === "review.recorded" ? "fábrica" : "director", ...b }) as FactoryEvent);
  return reduce("j", events);
}
const path = (...states: JobState[]): EventBody[] => states.slice(1).map((to, i) => ({ type: "state.changed", data: { from: states[i]!, to, reason: "" } }));
const pass = (name: string, candidate = "c1"): EventBody => ({ type: "check.recorded", data: { name, status: "passed", exitCode: 0, candidate, durationMs: 1, log: "l", logSha256: "s", sandbox: "macos-seatbelt" } });
const review = (lane: string, text: { verdict: "approved" | "changes"; findings?: { severity: "high" | "medium" | "low"; title: string }[] }, candidate = "c1"): EventBody => ({
  type: "review.recorded",
  data: {
    lane,
    launchedBy: "factory",
    agent: `agent-${lane}`,
    provider: "claude",
    model: "sonnet",
    candidate,
    verdict: text.verdict,
    findings: (text.findings ?? []).map((f, i) => ({ fingerprint: `${lane}-${i}`, lane, severity: f.severity, title: f.title, detail: f.title })),
    artifact: "a",
  },
});

const EDITOR: Live = { candidate: "c1", files: ["src/editor/features/canvas/Canvas.tsx"], diffLines: 40 };
const SERVER: Live = { candidate: "c1", files: ["src/server/http/router.ts"], diffLines: 40 };
const TO_CONSOLIDATING = path("RECEIVED", "TRIAGING", "IMPLEMENTING", "VERIFYING", "REVIEWING", "CONSOLIDATING");

test("riesgo: servidor y dependencias son altos y exigen persona; editor es bajo", () => {
  assert.equal(classifyRisk(SERVER.files, 10).risk, "high");
  assert.equal(classifyRisk(["package.json"], 1).humanApproval.length, 1);
  assert.equal(classifyRisk(EDITOR.files, 10).risk, "low");
  assert.equal(classifyRisk(["src/core/model/tree.ts"], 10).risk, "medium");
  assert.match(classifyRisk(EDITOR.files, 5000).humanApproval[0]!, /cambio grande/);
});

test("carriles: el editor activa diseño; el servidor activa seguridad; los omitidos llevan motivo", () => {
  const ui = planLanes(job("feature", []), EDITOR.files, 10);
  assert.deepEqual(ui.lanes.map((l) => l.lane).sort(), ["code-review", "design"]);
  assert.match(ui.skipped.find((l) => l.lane === "security")!.reason, /no toca/);
  const server = planLanes(job("feature", []), SERVER.files, 10);
  assert.deepEqual(server.lanes.map((l) => l.lane).sort(), ["code-review", "security"]);
  const audit = planLanes(job("audit-only", [], { lanes: ["security"] }), [], 0);
  assert.deepEqual(audit.lanes.map((l) => l.lane), ["security"]);
});

test("comprobaciones obligatorias según lo que cambia", () => {
  assert.deepEqual(requiredChecks(job("feature", []), EDITOR.files).map((c) => c.name), ["typecheck", "test", "build", "ui-shots"]);
  assert.deepEqual(requiredChecks(job("feature", []), ["src/server/http/router.ts"]).map((c) => c.name), ["typecheck", "test"]);
  assert.deepEqual(requiredChecks(job("audit-only", []), []), []);
});

test("modo rápido: typecheck + pruebas espejo, solo code-review y seguridad con servidor, procesos, disco o fronteras de confianza", () => {
  const rapido = job("feature", [], { rapido: true, maxRepairs: 1 });
  const files = ["src/core/model/safe.ts", "src/editor/x.tsx", "scripts/factory/policy.ts", "tests/core/a.test.ts", "docs/x.md"];
  const existing = new Set(["tests/core/model/safe.test.ts", "tests/scripts/factory/policy.test.ts", "tests/core/a.test.ts"]);
  assert.deepEqual(mirrorTests(files, (p) => existing.has(p)), ["tests/core/a.test.ts", "tests/core/model/safe.test.ts", "tests/scripts/factory/policy.test.ts"]);
  // Sin build ni ui-shots aunque cambie el editor; sin `test` si no hay pruebas espejo.
  assert.deepEqual(requiredChecks(rapido, EDITOR.files, "/no/existe").map((c) => c.name), ["typecheck"]);
  const repo = new URL("../../..", import.meta.url).pathname;
  const tests = requiredChecks(rapido, ["scripts/factory/policy.ts", "src/editor/x.tsx"], repo).find((c) => c.name === "test");
  assert.deepEqual(tests?.files, ["tests/scripts/factory/policy.test.ts"]);
  assert.deepEqual(planLanes(rapido, EDITOR.files, 10).lanes.map((l) => l.lane), ["code-review"]);
  // Fronteras de confianza: el modo rápido no relaja la revisión de seguridad de saneadores, permisos ni de su propio gate.
  for (const f of ["scripts/factory/policy.ts", "src/core/model/safe.ts", "src/core/agents/settings.ts", "package.json", ".claude/agents/x.md", "AGENTS.md"]) {
    assert.deepEqual(planLanes(rapido, [f], 10).lanes.map((l) => l.lane).sort(), ["code-review", "security"], f);
  }
  assert.deepEqual(planLanes(rapido, ["scripts/ui-shots.ts", "src/core/model/tree.ts"], 10).lanes.map((l) => l.lane), ["code-review"]);
  assert.deepEqual(planLanes(rapido, SERVER.files, 10).lanes.map((l) => l.lane).sort(), ["code-review", "security"]);
  assert.deepEqual(planLanes(rapido, ["src/core/export/png.ts"], 10).lanes.map((l) => l.lane).sort(), ["code-review", "security"]);
  // Borrar la prueba espejo no deja el cambio en solo typecheck: pide la suite completa (sin lista de archivos).
  const deletedTest = requiredChecks(rapido, ["src/core/model/safe.ts", "tests/core/model/borrada.test.ts"], repo).find((c) => c.name === "test");
  assert.ok(deletedTest, "una prueba borrada exige la comprobación test");
  assert.equal(deletedTest.files, undefined);
  // --lanes explícito gana también en modo rápido.
  const pedido = job("feature", [], { rapido: true, maxRepairs: 1, lanes: ["design"] });
  assert.deepEqual(planLanes(pedido, EDITOR.files, 10).lanes.map((l) => l.lane).sort(), ["code-review", "design"]);
  // Una sola ronda: tras ella, CONSOLIDATING no puede volver a VERIFYING.
  const spent = job("feature", [...TO_CONSOLIDATING, { type: "state.changed", data: { from: "CONSOLIDATING", to: "FIXING", reason: "" } }, ...path("FIXING", "VERIFYING", "REVIEWING", "CONSOLIDATING")], { rapido: true, maxRepairs: 1 });
  assert.match(guard(spent, "VERIFYING", { ...EDITOR, candidate: "c2" }) ?? "", /rondas de corrección/);
});

test("advance no puede saltarse el gate ni las comprobaciones", () => {
  const consolidating = job("feature", TO_CONSOLIDATING);
  assert.match(guard(consolidating, "PREPARING_PR", EDITOR)!, /gate/);
  const verifying = job("feature", path("RECEIVED", "TRIAGING", "IMPLEMENTING", "VERIFYING"));
  assert.match(guard(verifying, "REVIEWING", EDITOR)!, /faltan recibos/);
  const green = job("feature", [...path("RECEIVED", "TRIAGING", "IMPLEMENTING", "VERIFYING"), ...["typecheck", "test", "build", "ui-shots"].map((n) => pass(n))]);
  assert.equal(guard(green, "REVIEWING", EDITOR), null);
  assert.match(guard(green, "REVIEWING", { ...EDITOR, candidate: "c2" })!, /faltan recibos/);
});

test("solo lectura no puede pasar a implementar", () => {
  const audit = job("audit-only", path("RECEIVED", "TRIAGING"));
  assert.match(guard(audit, "IMPLEMENTING", EDITOR)!, /solo lectura/);
  assert.equal(guard(audit, "REVIEWING", EDITOR), null);
  assert.equal(guard(audit, "CANCEL_REQUESTED", EDITOR), null);
});

test("aprobaciones humanas: sin firma no se avanza y caducan si cambia la spec", () => {
  const spec = (sha: string): EventBody => ({ type: "artifact.added", data: { kind: "spec", path: "docs/specs/1.md", sha256: sha, version: 1 } });
  const approval = (boundTo: string): EventBody => ({ type: "approval.recorded", data: { gate: "spec", decision: "approve", note: "", boundTo } });
  const base = [...path("RECEIVED", "TRIAGING", "SPECIFYING"), spec("s1"), ...path("SPECIFYING", "AWAITING_SPEC_APPROVAL")];
  assert.match(guard(job("feature", base), "PLANNING", EDITOR)!, /aprobación humana/);
  assert.equal(guard(job("feature", [...base, approval("s1")]), "PLANNING", EDITOR), null);
  assert.match(guard(job("feature", [...base, approval("s1"), spec("s2")]), "PLANNING", EDITOR)!, /aprobación humana/);
  assert.match(guard(job("feature", path("RECEIVED", "TRIAGING", "SPECIFYING"), { requireSpecApproval: true }), "PLANNING", EDITOR)!, /aprobar la spec/);
  // Con --aprobar-spec tampoco se puede saltar la spec desde TRIAGING.
  assert.match(guard(job("feature", path("RECEIVED", "TRIAGING"), { requireSpecApproval: true }), "IMPLEMENTING", EDITOR)!, /aprobar la spec/);
  // Una aprobación con actor no humano (escrita a mano en el registro) no cuenta.
  const forgedLog = [{ type: "job.created", data: job("feature", []).created } as EventBody, ...base, approval("s1")].map(
    (b, i) => ({ seq: i + 1, id: `f${i}`, at: "2026-10-28T00:00:00Z", actor: "director", ...b }) as FactoryEvent,
  );
  assert.match(guard(reduce("j", forgedLog), "PLANNING", EDITOR)!, /aprobación humana/);
});

test("gate: falta evidencia → no decide; hallazgo medio → FIXING; agotadas las rondas → BLOCKED", () => {
  const incomplete = evaluateGate(job("feature", TO_CONSOLIDATING), EDITOR);
  assert.equal(incomplete.next, "CONSOLIDATING");
  assert.ok(incomplete.missing.some((m) => m.includes("typecheck")));

  const evidence = ["typecheck", "test", "build", "ui-shots"].map((n) => pass(n));
  const withFinding = [...TO_CONSOLIDATING, ...evidence, review("code-review", { verdict: "changes", findings: [{ severity: "medium", title: "efecto sin limpieza" }] }), review("design", { verdict: "approved" })];
  const decision = evaluateGate(job("feature", withFinding), EDITOR);
  assert.equal(decision.pass, false);
  assert.equal(decision.next, "FIXING");

  const exhausted = evaluateGate(job("feature", withFinding, { maxRepairs: 0 }), EDITOR);
  assert.equal(exhausted.next, "BLOCKED");

  const clean = evaluateGate(job("feature", [...TO_CONSOLIDATING, ...evidence, review("code-review", { verdict: "approved", findings: [{ severity: "low", title: "pulido" }] }), review("design", { verdict: "approved" })]), EDITOR);
  assert.equal(clean.pass, true);
  assert.equal(clean.next, "PREPARING_PR");
});

test("gate: el modelo no puede aprobar con un hallazgo alto ni con revisiones de otro candidato", () => {
  const evidence = ["typecheck", "test"].map((n) => pass(n));
  const lying = [...TO_CONSOLIDATING, ...evidence, review("code-review", { verdict: "approved", findings: [{ severity: "high", title: "inyección" }] }), review("security", { verdict: "approved" })];
  assert.equal(evaluateGate(job("feature", lying), SERVER).pass, false);
  const stale = [...TO_CONSOLIDATING, ...evidence, review("code-review", { verdict: "approved" }, "c0"), review("security", { verdict: "approved" }, "c0")];
  assert.ok(evaluateGate(job("feature", stale), SERVER).missing.length >= 2);
});

test("por defecto nada pide firma: los motivos quedan como avisos y el trabajo sigue a la entrega", () => {
  const evidence = ["typecheck", "test"].map((n) => pass(n));
  const d = evaluateGate(job("feature", [...TO_CONSOLIDATING, ...evidence, review("code-review", { verdict: "approved" }), review("security", { verdict: "approved" })]), SERVER);
  assert.equal(d.next, "PREPARING_PR");
  assert.match(d.humanApproval.join(), /riesgo alto/);
});

test("con --aprobar: riesgo alto pasa a aprobación humana; un alto descartado por el director sigue bloqueando", () => {
  const evidence = ["typecheck", "test"].map((n) => pass(n));
  const ok = evaluateGate(job("feature", [...TO_CONSOLIDATING, ...evidence, review("code-review", { verdict: "approved" }), review("security", { verdict: "approved" })], { requireHumanApproval: true }), SERVER);
  assert.equal(ok.next, "AWAITING_DELIVERY_APPROVAL");

  const suppressed: EventBody = { type: "finding.resolved", data: { fingerprint: "code-review-0", status: "false-positive", rationale: "no aplica" } };
  const editorEvidence = ["typecheck", "test", "build", "ui-shots"].map((n) => pass(n));
  const withHigh = [...TO_CONSOLIDATING, ...editorEvidence, review("code-review", { verdict: "changes", findings: [{ severity: "high", title: "x" }] }), review("design", { verdict: "approved" }), suppressed];
  const decision = evaluateGate(job("feature", withHigh, { requireHumanApproval: true }), EDITOR);
  assert.equal(decision.pass, false);
  assert.match(decision.blockers.join(), /descartado por el director/);
  assert.equal(decision.next, "FIXING");
});

test("un BLOCKED solo sale por resume; CONSOLIDATING vuelve a verificar si falta evidencia", () => {
  const blocked = job("feature", [...path("RECEIVED", "TRIAGING", "IMPLEMENTING", "VERIFYING", "BLOCKED")]);
  assert.match(guard(blocked, "VERIFYING", EDITOR)!, /resume/);
  assert.equal(guard(blocked, "CANCEL_REQUESTED", EDITOR), null);
  const consolidating = job("feature", TO_CONSOLIDATING);
  assert.equal(guard(consolidating, "VERIFYING", EDITOR), null);
  const evidence = ["typecheck", "test", "build", "ui-shots"].map((n) => pass(n));
  const complete = job("feature", [...TO_CONSOLIDATING, ...evidence, review("code-review", { verdict: "approved" }), review("design", { verdict: "approved" })]);
  assert.match(guard(complete, "VERIFYING", EDITOR)!, /gate/);
});

test("con las rondas agotadas, CONSOLIDATING ya no vuelve a VERIFYING", () => {
  const snap = job("feature", TO_CONSOLIDATING, { maxRepairs: 0 });
  assert.match(guard(snap, "VERIFYING", EDITOR)!, /rondas/);
});

test("el tope de rondas vale también desde la espera de aprobación y la entrega", () => {
  const gate: EventBody = { type: "gate.evaluated", data: { candidate: "c1", pass: true, missing: [], blockers: [], humanApproval: ["x"], next: "AWAITING_DELIVERY_APPROVAL" } };
  const awaiting = job("feature", [...TO_CONSOLIDATING, gate, ...path("CONSOLIDATING", "AWAITING_DELIVERY_APPROVAL")], { maxRepairs: 0 });
  assert.match(guard(awaiting, "VERIFYING", { ...EDITOR, candidate: "c2" })!, /rondas/);
  const preparing = job("feature", [...TO_CONSOLIDATING, gate, ...path("CONSOLIDATING", "PREPARING_PR")], { maxRepairs: 0 });
  assert.match(guard(preparing, "VERIFYING", { ...EDITOR, candidate: "c2" })!, /rondas/);
});

test("cambiar AGENTS.md, CLAUDE.md o la guía de la fábrica es riesgo alto con carril de seguridad", () => {
  assert.equal(classifyRisk(["AGENTS.md"], 1).risk, "high");
  assert.ok(planLanes(job("feature", []), ["docs/jav-factory/README.md"], 1).lanes.some((l) => l.lane === "security"));
});

test("comprobaciones sin sandbox piden persona, ui-shots incluido (carga la app con tu usuario)", () => {
  const unsandboxed: EventBody = { type: "check.recorded", data: { name: "test", status: "passed", exitCode: 0, candidate: "c1", durationMs: 1, log: "l", logSha256: "s", sandbox: "none" } };
  const shots: EventBody = { type: "check.recorded", data: { name: "ui-shots", status: "passed", exitCode: 0, candidate: "c1", durationMs: 1, log: "l", logSha256: "s", sandbox: "none" } };
  const reviews = [review("code-review", { verdict: "approved" }), review("design", { verdict: "approved" })];
  const withShots = evaluateGate(job("feature", [...TO_CONSOLIDATING, ...["typecheck", "test", "build"].map((n) => pass(n)), shots, ...reviews]), EDITOR);
  assert.match(withShots.humanApproval.join(), /sin sandbox: ui-shots/);
  const server = evaluateGate(job("feature", [...TO_CONSOLIDATING, ...["typecheck", "test"].map((n) => pass(n)), review("code-review", { verdict: "approved" }), review("security", { verdict: "approved" })]), SERVER);
  assert.ok(!server.humanApproval.some((h) => /sin sandbox/.test(h)));
  const bare = evaluateGate(job("feature", [...TO_CONSOLIDATING, ...["typecheck", "build", "ui-shots"].map((n) => pass(n)), unsandboxed, ...reviews]), EDITOR);
  assert.match(bare.humanApproval.join(), /sin sandbox: test/);
});

test("una revisión traída a mano por el director no cuenta para el carril, sin forzar firma", () => {
  const evidence = ["typecheck", "test", "build", "ui-shots"].map((n) => pass(n));
  const manual = review("design", { verdict: "approved" }) as Extract<EventBody, { type: "review.recorded" }>;
  manual.data.launchedBy = "director";
  const d = evaluateGate(job("feature", [...TO_CONSOLIDATING, ...evidence, review("code-review", { verdict: "approved" }), manual]), EDITOR);
  assert.equal(d.pass, false);
  assert.match(d.missing.join(), /design.*a mano el director/);
  assert.ok(!d.humanApproval.some((h) => /a mano/.test(h)));
  assert.notEqual(d.next, "AWAITING_DELIVERY_APPROVAL");
  // Cuando la fábrica la lanza después, el carril queda cubierto y no se pide firma (sin --aprobar).
  const later = evaluateGate(job("feature", [...TO_CONSOLIDATING, ...evidence, review("code-review", { verdict: "approved" }), manual, review("design", { verdict: "approved" })]), EDITOR);
  assert.deepEqual(later.missing, []);
  assert.equal(later.next, "PREPARING_PR");
});

test("una revisión registrada a mano por una persona cuenta sin firma extra", () => {
  const evidence = ["typecheck", "test", "build", "ui-shots"].map((n) => pass(n));
  const manual = review("design", { verdict: "approved" }) as Extract<EventBody, { type: "review.recorded" }>;
  manual.data.launchedBy = "director";
  const bodies = [...TO_CONSOLIDATING, ...evidence, review("code-review", { verdict: "approved" }), manual];
  const created: EventBody = { type: "job.created", data: { request: "r", workflow: "feature", source: "manual", base: "b", branch: "x", candidate: "c0", dirtyAtStart: [], policyVersion: "1", brainSnapshot: "s", maxRepairs: 2, requireSpecApproval: false } };
  const events = [created, ...bodies].map((b, i) => ({ seq: i + 1, id: `e${i}`, at: "2026-10-28T00:00:00Z", actor: b === manual ? "humano:t" : b.type === "review.recorded" ? "fábrica" : "director", ...b }) as FactoryEvent);
  const d = evaluateGate(reduce("j", events), EDITOR);
  assert.deepEqual(d.missing, []);
  assert.equal(d.next, "PREPARING_PR");
});

test("descartar: el director solo quita hallazgos bajos; una persona, cualquiera", () => {
  const evidence = ["typecheck", "test", "build", "ui-shots"].map((n) => pass(n));
  const findings = review("code-review", { verdict: "changes", findings: [{ severity: "medium", title: "m" }, { severity: "low", title: "l" }] });
  const resolve = (print: string): EventBody => ({ type: "finding.resolved", data: { fingerprint: print, status: "false-positive", rationale: "x" } });
  const bodies = [...TO_CONSOLIDATING, ...evidence, findings, review("design", { verdict: "approved" }), resolve("code-review-0"), resolve("code-review-1")];
  const byDirector = evaluateGate(job("feature", bodies), EDITOR);
  assert.equal(byDirector.blockers.length, 1);
  assert.match(byDirector.blockers[0]!, /\[medium\].*descartado por el director/);
  const created: EventBody = { type: "job.created", data: { request: "r", workflow: "feature", source: "manual", base: "b", branch: "x", candidate: "c0", dirtyAtStart: [], policyVersion: "1", brainSnapshot: "s", maxRepairs: 2, requireSpecApproval: false } };
  const events = [created, ...bodies].map((b, i) => ({ seq: i + 1, id: `e${i}`, at: "2026-10-28T00:00:00Z", actor: b.type === "finding.resolved" ? "humano:t" : b.type === "review.recorded" ? "fábrica" : "director", ...b }) as FactoryEvent);
  const byHuman = evaluateGate(reduce("j", events), EDITOR);
  assert.equal(byHuman.blockers.length, 0);
  assert.equal(byHuman.next, "PREPARING_PR");
});

test("roles opcionales: director de diseño, breaker y rendimiento registran ejecuciones pero no son carriles", () => {
  assert.ok(ROLE_AGENTS.direction!.includes("jav-design-director"));
  assert.ok(ROLE_AGENTS.adversarial!.includes("jav-design-breaker"));
  assert.ok(ROLE_AGENTS.builder!.includes("jav-performance-engineer"));
  for (const agent of Object.values(LANE_AGENTS)) assert.ok(!["jav-design-breaker", "jav-design-director"].includes(agent));
});

test("suprimir un medio sin persona no lo quita del gate", () => {
  const evidence = ["typecheck", "test", "build", "ui-shots"].map((n) => pass(n));
  const suppressed: EventBody = { type: "finding.resolved", data: { fingerprint: "code-review-0", status: "false-positive", rationale: "x" } };
  const d = evaluateGate(job("feature", [...TO_CONSOLIDATING, ...evidence, review("code-review", { verdict: "changes", findings: [{ severity: "medium", title: "y" }] }), review("design", { verdict: "approved" }), suppressed], { requireHumanApproval: true }), EDITOR);
  assert.equal(d.next, "FIXING");
});

test("entrega: aprobar y entregar exige el mismo candidato que pasó el gate", () => {
  const evidence = ["typecheck", "test"].map((n) => pass(n));
  const gate: EventBody = { type: "gate.evaluated", data: { candidate: "c1", pass: true, missing: [], blockers: [], humanApproval: ["riesgo alto"], next: "AWAITING_DELIVERY_APPROVAL" } };
  const awaiting = job("feature", [...TO_CONSOLIDATING, ...evidence, gate, ...path("CONSOLIDATING", "AWAITING_DELIVERY_APPROVAL")]);
  assert.match(guard(awaiting, "PREPARING_PR", { ...SERVER, candidate: "c2" })!, /cambió desde el gate/);
  assert.equal(guard(awaiting, "VERIFYING", { ...SERVER, candidate: "c2" }), null);
  assert.match(guard(awaiting, "VERIFYING", SERVER)!, /no cambió/);
});

test("gate de solo lectura: completa con hallazgos, pero bloquea si el árbol cambió", () => {
  const reviewed = [...path("RECEIVED", "TRIAGING", "REVIEWING", "CONSOLIDATING"), review("design", { verdict: "changes", findings: [{ severity: "high", title: "contraste" }] }, "c0")];
  const audit = job("audit-only", reviewed);
  assert.equal(evaluateGate(audit, { candidate: "c0", files: [], diffLines: 0 }).next, "COMPLETED");
  const touched = evaluateGate(audit, { candidate: "c9", files: ["src/x.ts"], diffLines: 1 });
  assert.equal(touched.pass, false);
});
