import assert from "node:assert/strict";
import { test } from "node:test";
import { EDITOR_SIGNATURE, isPersonSignature, personName, personSignature } from "../../../src/core/agents/signature.ts";

test("la persona no se confunde con un agente, tenga nombre o no", () => {
  assert.ok(isPersonSignature(EDITOR_SIGNATURE));
  assert.ok(isPersonSignature(personSignature("Ana")));
  for (const agent of ["Milo", "Milo · Diseñador", "Persona", "Jav Agent", ""]) assert.ok(!isPersonSignature(agent), agent);
  assert.equal(personName(personSignature("Ana")), "Ana");
  assert.equal(personName(EDITOR_SIGNATURE), "Persona");
});
