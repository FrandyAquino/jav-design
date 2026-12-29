import assert from "node:assert/strict";
import { test } from "node:test";
import { activityCounts, filterActivity } from "../../../../src/editor/features/agent/activityModel.ts";

test("Actividad: Personas y Agentes solo por actor comprobado; sistema, unknown y sin actor solo en Todo", () => {
  const at = new Date().toISOString();
  const entries = [
    { at, agent: "Persona: Claude", summary: "", actor: "human" as const },
    { at, agent: "Persona: Ana", summary: "", actor: "agent" as const },
    { at, agent: "Jav Design", summary: "", actor: "system" as const },
    { at, agent: "Tú", summary: "", actor: "unknown" as const },
    { at, agent: "Tú", summary: "" },
    { at, agent: "Nova", summary: "" },
  ];
  assert.deepEqual(filterActivity(entries, "people").map(e => e.agent), ["Persona: Claude"]);
  assert.deepEqual(filterActivity(entries, "agents").map(e => e.agent), ["Persona: Ana"]);
  assert.equal(filterActivity(entries, "all").length, 6);
  assert.deepEqual(activityCounts(entries), { all: 6, people: 1, agents: 1 });
});
