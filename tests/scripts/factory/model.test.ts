import assert from "node:assert/strict";
import { test } from "node:test";
import { canTransition, reduce, receiptsFor, reviewsFor, totalUsage, type EventBody, type FactoryEvent, type JobState } from "../../../scripts/factory/model.ts";

const created: EventBody = {
  type: "job.created",
  data: {
    request: "Exportar presupuesto",
    workflow: "feature",
    source: "manual",
    base: "a".repeat(40),
    branch: "master",
    candidate: "aaaaaaaaaaaa",
    dirtyAtStart: [],
    policyVersion: "1",
    brainSnapshot: "b",
    maxRepairs: 2,
    requireSpecApproval: false,
  },
};

function log(...bodies: EventBody[]): FactoryEvent[] {
  return [created, ...bodies].map((b, i) => ({ seq: i + 1, id: `e${i}`, at: new Date(i * 1000).toISOString(), actor: "director", ...b }) as FactoryEvent);
}
const move = (from: JobState, to: JobState): EventBody => ({ type: "state.changed", data: { from, to, reason: "" } });

test("canTransition sigue el flujo y permite salidas de emergencia", () => {
  assert.ok(canTransition("RECEIVED", "TRIAGING"));
  assert.ok(!canTransition("RECEIVED", "IMPLEMENTING"));
  assert.ok(canTransition("IMPLEMENTING", "CANCEL_REQUESTED"));
  assert.ok(canTransition("REVIEWING", "INTERRUPTED"));
  assert.ok(!canTransition("COMPLETED", "TRIAGING"));
  assert.ok(!canTransition("CANCEL_REQUESTED", "IMPLEMENTING"));
  assert.ok(canTransition("CANCEL_REQUESTED", "CANCELLED"));
  assert.ok(!canTransition("BLOCKED", "INTERRUPTED"));
});

test("reduce ignora transiciones que el modelo no permite o con origen equivocado", () => {
  const snap = reduce("j", log(move("RECEIVED", "TRIAGING"), move("TRIAGING", "COMPLETED"), move("VERIFYING", "REVIEWING")));
  assert.equal(snap.state, "TRIAGING");
  assert.equal(snap.history.length, 1);
});

test("pausar y reanudar vuelve al estado de origen", () => {
  const snap = reduce("j", log(move("RECEIVED", "TRIAGING"), move("TRIAGING", "IMPLEMENTING"), move("IMPLEMENTING", "INTERRUPTED")));
  assert.equal(snap.resumeTo, "IMPLEMENTING");
  const resumed = reduce("j", log(move("RECEIVED", "TRIAGING"), move("TRIAGING", "IMPLEMENTING"), move("IMPLEMENTING", "INTERRUPTED"), { type: "state.changed", data: { from: "INTERRUPTED", to: "IMPLEMENTING", reason: "", resume: true } }));
  assert.equal(resumed.state, "IMPLEMENTING");
  assert.equal(resumed.resumeTo, undefined);
  const wrong = reduce("j", log(move("RECEIVED", "TRIAGING"), move("TRIAGING", "IMPLEMENTING"), move("IMPLEMENTING", "INTERRUPTED"), move("INTERRUPTED", "PR_READY")));
  assert.equal(wrong.state, "INTERRUPTED");
});

test("reanudar exige marca explícita, un BLOCKED pide persona y reanudar a FIXING no gasta ronda", () => {
  const toFixing = [move("RECEIVED", "TRIAGING"), move("TRIAGING", "IMPLEMENTING"), move("IMPLEMENTING", "VERIFYING"), move("VERIFYING", "FIXING"), move("FIXING", "INTERRUPTED")];
  const sneaky = reduce("j", log(...toFixing, move("INTERRUPTED", "FIXING")));
  assert.equal(sneaky.state, "INTERRUPTED");
  const resumed = reduce("j", log(...toFixing, { type: "state.changed", data: { from: "INTERRUPTED", to: "FIXING", reason: "", resume: true } }));
  assert.equal(resumed.state, "FIXING");
  assert.equal(resumed.verifyRetries, 1);
  assert.equal(resumed.repairCycles, 0);
  const blocked = [move("RECEIVED", "TRIAGING"), move("TRIAGING", "IMPLEMENTING"), move("IMPLEMENTING", "BLOCKED"), { type: "state.changed", data: { from: "BLOCKED", to: "IMPLEMENTING", reason: "", resume: true } } as EventBody];
  assert.equal(reduce("j", log(...blocked)).state, "BLOCKED");
  const events = log(...blocked);
  events.at(-1)!.actor = "humano:ana";
  assert.equal(reduce("j", events).state, "IMPLEMENTING");
});

test("volver a verificar o revisar tras el gate gasta ronda", () => {
  const snap = reduce("j", log(
    move("RECEIVED", "TRIAGING"), move("TRIAGING", "IMPLEMENTING"), move("IMPLEMENTING", "VERIFYING"),
    move("VERIFYING", "REVIEWING"), move("REVIEWING", "CONSOLIDATING"), move("CONSOLIDATING", "VERIFYING"),
  ));
  assert.equal(snap.repairCycles, 1);
});

test("solo una persona concede rondas extra", () => {
  const events = log({ type: "rounds.granted", data: { extra: 2, reason: "x" } });
  assert.equal(reduce("j", events).maxRepairs, 2);
  events.at(-1)!.actor = "humano:ana";
  assert.equal(reduce("j", events).maxRepairs, 4);
});

test("el coste incluye las ejecuciones que fallaron", () => {
  const start = (runId: string): EventBody => ({ type: "run.started", data: { runId, role: "security", agent: "a", provider: "claude", model: "m" } });
  const snap = reduce("j", log(
    start("r1"), { type: "run.finished", data: { runId: "r1", status: "failed", note: "presupuesto", costUsd: 4, inputTokens: 10, outputTokens: 1 } },
    start("r2"), { type: "run.finished", data: { runId: "r2", status: "succeeded", note: "", costUsd: 0.5 } },
  ));
  assert.deepEqual(totalUsage(snap), { costUsd: 4.5, inputTokens: 10, outputTokens: 1, failedCostUsd: 4 });
});

test("una revisión «lanzada por la fábrica» que no firma la fábrica cuenta como traída a mano", () => {
  const body: EventBody = { type: "review.recorded", data: { lane: "security", agent: "a", provider: "claude", model: "m", candidate: "c", verdict: "approved", findings: [], artifact: "x", launchedBy: "factory" } };
  const events = log(body);
  assert.equal(reduce("j", events).reviews[0]!.launchedBy, "director");
  events.at(-1)!.actor = "fábrica";
  assert.equal(reduce("j", events).reviews[0]!.launchedBy, "factory");
});

test("aprobaciones con actor no humano se ignoran", () => {
  const events = log({ type: "approval.recorded", data: { gate: "spec", decision: "approve", note: "", boundTo: "s" } });
  assert.equal(reduce("j", events).approvals.length, 0);
  events.at(-1)!.actor = "humano:ana";
  assert.equal(reduce("j", events).approvals.length, 1);
});

test("cuenta por separado rondas de revisión y reintentos de comprobaciones", () => {
  const snap = reduce(
    "j",
    log(
      move("RECEIVED", "TRIAGING"),
      move("TRIAGING", "IMPLEMENTING"),
      move("IMPLEMENTING", "VERIFYING"),
      move("VERIFYING", "FIXING"),
      move("FIXING", "VERIFYING"),
      move("VERIFYING", "REVIEWING"),
      move("REVIEWING", "CONSOLIDATING"),
      move("CONSOLIDATING", "FIXING"),
    ),
  );
  assert.equal(snap.verifyRetries, 1);
  assert.equal(snap.repairCycles, 1);
});

test("recibos y revisiones valen solo para su candidato; gana el último", () => {
  const receipt = (candidate: string, status: "passed" | "failed") => ({ type: "check.recorded", data: { name: "test", status, exitCode: status === "passed" ? 0 : 1, candidate, durationMs: 1, log: "l", logSha256: "s" } }) as EventBody;
  const review = (candidate: string) => ({ type: "review.recorded", data: { lane: "code-review", agent: "jav-code-reviewer", provider: "claude", model: "sonnet", candidate, verdict: "approved", findings: [], artifact: "a" } }) as EventBody;
  const snap = reduce("j", log(receipt("c1", "failed"), receipt("c1", "passed"), receipt("c2", "failed"), review("c1")));
  assert.equal(receiptsFor(snap, "c1").get("test")?.status, "passed");
  assert.equal(receiptsFor(snap, "c2").get("test")?.status, "failed");
  assert.equal(reviewsFor(snap, "c1").size, 1);
  assert.equal(reviewsFor(snap, "c2").size, 0);
});

test("un registro que no empieza por job.created es inválido", () => {
  assert.throws(() => reduce("j", [{ seq: 1, id: "x", at: "", actor: "d", ...move("RECEIVED", "TRIAGING") } as FactoryEvent]));
});
