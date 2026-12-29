import assert from "node:assert/strict";
import { test } from "node:test";
import { actorKindOf, isAgentActivity } from "../../../src/core/agents/activityActor.ts";

test("solo el actor tipado `agent` se anuncia como agente; ausente o ajeno es `unknown`", () => {
  assert.equal(isAgentActivity({ actor: "agent" }), true);
  for (const actor of ["human", "system", "unknown", undefined, "Agent", 1, "__proto__"]) {
    assert.equal(isAgentActivity({ actor }), false, String(actor));
  }
  assert.equal(actorKindOf({}), "unknown");
  assert.equal(actorKindOf({ actor: "toString" }), "unknown");
});

