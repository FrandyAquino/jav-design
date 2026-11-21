import assert from "node:assert/strict";
import { test } from "node:test";
import { teamContext } from "../../../src/server/agents/teamPrompts.ts";
import type { TeamState } from "../../../src/core/agents/team.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";

test("el contexto grande permanece acotado y no reintroduce binarios", () => {
  const state = {
    objective: "Actualizar el frame",
    target: { docId: "test", pageId: "p", frameId: "f" },
    tasks: Array.from({ length: 24 }, (_, i) => ({ id: `t${i}`, state: "blocked", title: "Título".repeat(600), result: "r".repeat(100000), error: "e".repeat(100000) })),
    decisions: Array(40).fill("d".repeat(4000)),
    messages: Array.from({ length: 40 }, (_, i) => ({ id: i, text: "m".repeat(4000) })),
  } as unknown as TeamState;
  const doc = {
    pages: [{ id: "p", children: [{ id: "f", type: "frame", children: [] }] }],
    variables: { image: { type: "string", value: { src: "BINARY_SENTINEL", data: "BINARY_SENTINEL" } } },
    themes: {},
  } as unknown as JavDocument;
  const text = teamContext(state, doc);
  assert.ok(text.length <= 48000, `contexto de ${text.length} caracteres`);
  assert.ok(!text.includes("BINARY_SENTINEL"));
  const data = JSON.parse(text);
  assert.deepEqual(data.target, state.target);
  assert.equal(data.objective, state.objective);
  assert.equal(data.tasks.length, 24);
});
