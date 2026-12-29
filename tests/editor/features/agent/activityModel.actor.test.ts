import assert from "node:assert/strict";
import { test } from "node:test";
import { activityCounts, filterActivity } from "../../../../src/editor/features/agent/activityModel.ts";

test("Actividad: Personas por actor comprobado; sin comprobar, solo «Tú»", () => {
  const at = new Date().toISOString();
  const entries = [
    { at, agent: "Persona: Claude", summary: "", actor: "human" as const },
    { at, agent: "Tú", summary: "", actor: "agent" as const },
    { at, agent: "Nova", summary: "", actor: "unknown" as const },
    { at, agent: "Tú", summary: "", actor: "unknown" as const },
    { at, agent: "Tú", summary: "" },
    { at, agent: "Persona: Ana", summary: "" },
  ];
  assert.deepEqual(filterActivity(entries, "people").map(e => e.agent), ["Persona: Claude", "Tú", "Tú"]);
  assert.equal(activityCounts(entries).people, 3);
});
