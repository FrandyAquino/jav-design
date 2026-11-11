import assert from "node:assert/strict";
import { test } from "node:test";
import { deckSendProblem } from "../../../../src/editor/features/agent/deckIntent.ts";
const request = { docId: "d1", page: "p1", prompt: "Brief" };
const context = { docId: "d1", page: "p1", provider: "codex", grouped: false };
test("el brief conserva el proveedor elegido y solo sale al destino preparado, nunca como grupo", () => {
  for (const provider of ["codex", "claude", "api"]) assert.equal(deckSendProblem(request, { ...context, provider }), null);
  for (const patch of [{ docId: "d2" }, { page: "p2" }, { grouped: true }]) assert.ok(deckSendProblem(request, { ...context, ...patch }));
});
