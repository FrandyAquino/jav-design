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

import { planPrompt, workerPrompt, reviewPrompt } from "../../../src/server/agents/teamPrompts.ts";
import { evidenceProblem, retryReason } from "../../../src/server/agents/teamWorker.ts";
import { z } from "zod";

const small = {
  objective: "Landing", target: { docId: "d", pageId: "p", frameId: "f" },
  tasks: [], decisions: [], messages: [],
} as unknown as TeamState;
const smallDoc = { pages: [{ id: "p", children: [{ id: "f", type: "frame", children: [] }] }], variables: {}, themes: {} } as unknown as JavDocument;
const oneTask = { id: "t", title: "Hero", brief: "b", criteria: ["c"], dependencies: [], scope: { roots: ["f"], variables: [], components: [], themes: false }, state: "running", attempts: 1 } as unknown as Parameters<typeof workerPrompt>[1];

test("los prompts llevan criterios de diseño medibles", () => {
  const plan = planPrompt(small, smallDoc);
  assert.match(plan, /BIEN .*MAL/);
  assert.match(plan, /4\/8\/12\/16\/24\/32\/48\/64\/96\/128/);
  const worker = workerPrompt(small, oneTask, smallDoc);
  assert.match(worker, /ui-craft/);
  assert.match(worker, /anti-slop/);
  assert.match(worker, /4,5:1/);
  assert.ok(!worker.includes("INTENTO ANTERIOR"));
  const review = reviewPrompt(small, smallDoc);
  assert.match(review, /escala 2/);
  assert.match(review, /jav_audit_design/);
});

test("el reintento incluye el error anterior, acotado", () => {
  const prompt = workerPrompt(small, oneTask, smallDoc, "x".repeat(5000));
  assert.match(prompt, /INTENTO ANTERIOR RECHAZADO/);
  assert.ok(!prompt.includes("x".repeat(2001)));
  assert.ok(retryReason(new Error("y".repeat(5000))).length <= 2000);
  const zerr = z.object({ ops: z.array(z.string()) }).safeParse({ ops: [1] });
  assert.match(retryReason(zerr.error), /ops\.0/);
});

test("la evidencia vacía o repetida no cuenta", () => {
  assert.equal(evidenceProblem(["a", "b"], ["1", "2"]), undefined);
  assert.match(evidenceProblem(["a"], ["1", "2"])!, /1 de 2/);
  assert.match(evidenceProblem(["  ", "b"], ["1"])!, /vacía/);
  assert.match(evidenceProblem(["Igual", " igual "], ["1", "2"])!, /repetida/);
});
