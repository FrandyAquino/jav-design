import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatThread } from "../../../src/core/agents/chat.ts";
import { parseSettings } from "../../../src/core/agents/settings.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { SendObservation } from "../../../src/server/agents/sendObservation.ts";
import { TurnDiagnostics } from "../../../src/server/agents/turnDiagnostics.ts";
import type { CommittedEvent } from "../../../src/server/storage/documents.ts";

const ref = "693621f3-4090-4a20-aee2-bc9c67668f69";
const call = "32bee950-8c72-4b69-b70e-069bbf8bebea";
const page = blankDocument("local");
const event: CommittedEvent = { docId: "local", prev: page, next: page, agent: "Misma firma", summary: "", via: "commit" };

test("el RPC conserva el token del turno exacto frente a peticiones ajenas y turnos sucesivos", async () => {
  const stages: string[] = [];
  const diagnostics = new TurnDiagnostics(undefined, { trace: true, stage: (win, event) => stages.push(win + ":" + event.phase) });
  const observation = new SendObservation(diagnostics);
  const thread: ChatThread = { id: "test", title: "", provider: "codex", status: "running", model: "", items: [], sessions: {}, updatedAt: "", createdAt: "" };
  const begin = () => diagnostics.begin(thread, "designer", "codex", parseSettings("codex", {}), [], { sendRef: ref, preparationMs: 0, queueWaitMs: 0 });
  begin();
  const token = diagnostics.openObservation(thread, "origen")!;
  const headers = { "x-jav-client": "mcp", "x-jav-diagnostic-turn": token, "x-jav-diagnostic-call": call };
  const signal = new AbortController().signal;
  const calls: string[] = [];
  const commit = () => observation.committed(event, (win, _event, record) => {
    const result = record(7, ref)!;
    assert.equal(win, "origen");
    assert.equal(result.revision, 7);
    assert.equal(record(8, ref), undefined);
    assert.doesNotMatch(JSON.stringify(result), new RegExp(token + "|" + call));
    calls.push(result.turnId);
  });

  await observation.run({ ...headers, origin: "http://localhost" }, signal, event.agent, commit);
  await observation.run({ ...headers, "x-jav-diagnostic-turn": ref }, signal, event.agent, commit);
  assert.deepEqual(stages, []);
  assert.deepEqual(calls, []);
  await observation.run(headers, signal, event.agent, async () => {
    await Promise.resolve();
    commit();
  });
  assert.deepEqual(stages, ["origen:first-rpc"]);
  assert.deepEqual(calls, [thread.turnDiagnostics![0]!.id]);

  const late = observation.run(headers, signal, event.agent, async () => {
    await Promise.resolve();
    commit();
  });
  diagnostics.stopObservation(thread);
  diagnostics.finish(thread, "stopped");
  begin();
  const next = diagnostics.openObservation(thread, "otra")!;
  observation.lifecycle(headers, "mcp-listed");
  observation.lifecycle({ ...headers, "x-jav-diagnostic-turn": next }, "mcp-listed");
  await late;
  assert.deepEqual(stages, ["origen:first-rpc", "origen:stopped", "otra:mcp-listed"]);
  assert.equal(calls.length, 1);
});

test("un RPC abortado no aporta evidencia aunque su implementación llegue al commit", async () => {
  const diagnostics = new TurnDiagnostics(undefined, { trace: true });
  const observation = new SendObservation(diagnostics);
  const thread: ChatThread = { id: "test", title: "", provider: "codex", status: "running", model: "", items: [], sessions: {}, updatedAt: "", createdAt: "" };
  diagnostics.begin(thread, "designer", "codex", parseSettings("codex", {}), [], { sendRef: ref, preparationMs: 0, queueWaitMs: 0 });
  const token = diagnostics.openObservation(thread, "origen")!;
  const abort = new AbortController();
  await observation.run({ "x-jav-client": "mcp", "x-jav-diagnostic-turn": token, "x-jav-diagnostic-call": call }, abort.signal, event.agent, () => {
    abort.abort();
    observation.committed(event, () => assert.fail("Un resultado cancelado no se observa."));
  });
  assert.ok(!diagnostics.traceSnapshot().some(event => event.phase === "commit"));
});
