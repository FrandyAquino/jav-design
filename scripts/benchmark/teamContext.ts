/**
 * Solo Node. Misma entrada, cinco trabajadores, 5 calentamientos y 30 pares alternados.
 * Las lecturas son una política sintética de inspección. No miden decisiones ni coste del modelo.
 */
import assert from "node:assert/strict";
import { pagesFixture } from "./pagesFixture.ts";
import type { TeamState, TeamTask } from "../../src/core/agents/team.ts";
import { locate, truncate, walk } from "../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../src/core/model/types.ts";
import { conciseBudget, conciseNode } from "../../src/server/api/conciseView.ts";
import { DESIGN_CRITERIA, teamContext, workerPrompt } from "../../src/server/agents/teamPrompts.ts";

function fixture(sectionsPerRoot: number) {
  const { doc, nodes } = pagesFixture({ roots: 1, sectionsPerRoot });
  const page = doc.pages[0], frame = page.children[0], cards: JavNode[] = [];
  walk([frame], node => { if (node.id.startsWith("card-")) cards.push(node); });
  const tasks = Array.from({length: 5}, (_, i): TeamTask => ({
    id: `task-${i}`, title: `Tarjeta ${i + 1}`, brief: "Ajusta la separación entre filas.",
    criteria: ["El gap mide 16 px."], state: "running", attempts: 1, dependencies: [],
    scope: { roots: [cards[Math.floor(i * (cards.length - 1) / 4)].id], variables: [], components: [], themes: false },
  }));
  const state: TeamState = {
    id: "team", objective: "Editar", target: {docId: "bench", pageId: page.id, frameId: frame.id},
    tasks, decisions: ["Mantener los títulos."], messages: [], participants: [],
    phase: "working", generation: 1, round: 1, createdAt: "", updatedAt: "",
    options: { maxWorkers: 5, maxRounds: 1, maxRetries: 0, maxTokens: 300000, timeoutMs: 120000, providers: ["codex"] },
    usage: { inputTokens: 0, outputTokens: 0, costUsd: 0, costKnown: false },
    checkpoint: { changed: 0, reverted: false },
  };
  return { state, doc, nodes };
}

interface Context {
  frame: JavNode;
  nodes?: JavNode[];
  revision?: string;
  decisions: string[];
}

// Una relectura de la tarjeta en todos los casos. Después, una lectura superficial por cada
// ancestro sin geometría en DATOS, siguiendo el parent obtenido del nodo anterior.
function inspect(doc: JavDocument, id: string, data: Context) {
  const known = new Map<string, JavNode>();
  walk([data.frame, ...(data.nodes ?? [])], node => { known.set(node.id, node); });
  const card = locate(doc, id)!;
  let reads = 1;
  let bytes = Buffer.byteLength(JSON.stringify({ ...truncate(card.node, 4), parent: card.parent?.id }));
  let ancestors = 0;
  for (let parent = card.parent; parent; parent = locate(doc, parent.id)!.parent) {
    ancestors++;
    const cached = known.get(parent.id);
    if (cached?.width === undefined) {
      reads++;
      bytes += Buffer.byteLength(JSON.stringify({
        ...conciseNode(parent, 0, conciseBudget()), parent: locate(doc, parent.id)!.parent?.id,
      }));
    } else {
      assert.equal(cached.width, parent.width);
      assert.equal(cached.layout, parent.layout);
    }
  }
  assert.equal(ancestors, 3);
  return { reads, bytes };
}

function measure(input: ReturnType<typeof fixture>, mode: "base" | "scope") {
  const { state, doc } = input;
  if (mode === "base") delete process.env.JAV_TEAM_CONTEXT;
  else process.env.JAV_TEAM_CONTEXT = "scope";
  const start = performance.now();
  const prompts = state.tasks.map(task => workerPrompt(state, task, doc, undefined, "rev-1"));
  const ms = performance.now() - start;
  let contextBytes = 0, promptBytes = 0, maxContextChars = 0, simulatedReads = 0, simulatedReadBytes = 0;
  for (const [i, prompt] of prompts.entries()) {
    const [instructions, payload] = prompt.split("\nTAREA:\n");
    assert.ok(instructions.includes(DESIGN_CRITERIA));
    for (const tool of ["jav_get_nodes", "jav_screenshot", "jav_preview_design"]) assert.ok(instructions.includes(tool));
    const [task, raw] = payload.split("\nDATOS:\n");
    assert.equal(task, JSON.stringify(state.tasks[i]));
    assert.ok(raw.length <= 48_000);
    const data: Context = JSON.parse(raw);
    assert.deepEqual(data.decisions, state.decisions);
    const id = state.tasks[i].scope.roots[0];
    if (mode === "scope") {
      assert.equal(data.revision, "rev-1");
      assert.ok(data.nodes?.some(node => node.id === id));
    }
    const { reads, bytes } = inspect(doc, id, data);
    simulatedReads += reads;
    simulatedReadBytes += bytes;
    promptBytes += Buffer.byteLength(prompt);
    contextBytes += Buffer.byteLength(raw);
    maxContextChars = Math.max(maxContextChars, raw.length);
  }
  return { ms, metrics: { promptBytes, contextBytes, maxContextChars, simulatedReads, simulatedReadBytes } };
}

function report(sections: number) {
  const input = fixture(sections);
  const minimal = teamContext({ ...input.state, tasks: [], decisions: [] }, input.doc);
  assert.equal(!!JSON.parse(minimal).frame.note, input.nodes >= 681);
  const samples: Record<"base" | "scope", number[]> = { base: [], scope: [] };
  const metrics: Partial<Record<"base" | "scope", ReturnType<typeof measure>["metrics"]>> = {};
  for (let i = -5; i < 30; i++) {
    for (const mode of (i % 2 ? ["base", "scope"] : ["scope", "base"]) as ("base" | "scope")[]) {
      const sample = measure(input, mode);
      if (i < 0) continue;
      samples[mode].push(sample.ms);
      metrics[mode] ??= sample.metrics;
      assert.deepEqual(sample.metrics, metrics[mode]);
    }
  }
  function summarize(mode: "base" | "scope") {
    const sorted = samples[mode].sort((a, b) => a - b);
    assert.equal(sorted.length, 30);
    return { ...metrics[mode], buildMs: { n: sorted.length, median: (sorted[14] + sorted[15]) / 2, p95: sorted[28], worst: sorted[29] } };
  }
  return { nodes: input.nodes, minimalBaseChars: minimal.length, base: summarize("base"), scope: summarize("scope") };
}

const previous = process.env.JAV_TEAM_CONTEXT;
try {
  console.log(JSON.stringify({
    node: process.version, workers: 5, warmupPairs: 5,
    note: "Totales de cinco prompts. Lecturas simuladas locales de la tarjeta y ancestros sin geometría. Sin MCP, proveedor, navegador ni red.",
    fixtures: [1, 3, 10, 28].map(report),
  }, null, 2));
} finally {
  if (previous === undefined) delete process.env.JAV_TEAM_CONTEXT;
  else process.env.JAV_TEAM_CONTEXT = previous;
}
