import assert from "node:assert/strict";
import { test } from "node:test";
import { parseLaunchSpec } from "../../../../src/core/agents/group.ts";
import { defaultSettings } from "../../../../src/core/agents/settings.ts";
import {
  baseModeOf,
  costLine,
  exploreOf,
  executionSummary,
  idleDraft,
  setAgents,
  setBaseMode,
  setExplore,
} from "../../../../src/editor/features/agent/executionModel.ts";
import { hasManualDirections, hasManualParts, isSingle, sequentialOf, usesLead } from "../../../../src/editor/features/agent/launchFlags.ts";
import {
  DEFAULT_MULTI,
  initialDraft,
  launchBlocker,
  modelCatalog,
  setAxis,
  setDirection,
  setPart,
  setSequential,
  targetOptions,
  toLaunchSpec,
  type LaunchDraft,
} from "../../../../src/editor/features/agent/launchModel.ts";

const both = modelCatalog({ claude: true, codex: true });
const base = { provider: "claude" as const, settings: defaultSettings("claude") };
const idle = () => idleDraft(DEFAULT_MULTI, base, both, null);
const input = (d: LaunchDraft) => ({
  task: "Una landing",
  permissions: { level: "documents" as const, export: false, remoteImages: false },
  settings: {},
  options: targetOptions(null, [], d.mode),
  source: { id: "hero" },
});

test("idleDraft: un agente, Repartir y sin variaciones aunque lo recordado sea otra cosa", () => {
  const d = idleDraft({ ...DEFAULT_MULTI, mode: "variants", count: 4, axis: "creative" }, base, both, null);
  assert.equal(d.rows.length, 1);
  assert.equal(d.mode, "split");
  assert.equal(d.axis, "creative");
  assert.equal(isSingle(d), true);
  assert.equal(exploreOf(d), 0);
  assert.equal(idleDraft({ ...DEFAULT_MULTI, mode: "compare" }, base, both, null).mode, "compare");
});

test("agentes 1…6 y modo; con variaciones el nº de agentes no se toca", () => {
  let d = setAgents(idle(), 3, both);
  assert.equal(d.rows.length, 3);
  assert.equal(isSingle(d), false);
  assert.equal(setAgents(d, 9, both).rows.length, 6);
  assert.equal(setAgents(d, 1, both).rows.length, 1);
  d = setBaseMode(d, "compare", both);
  assert.equal(d.mode, "compare");
  assert.equal(baseModeOf(d), "compare");
  // Explorando, el modo solo se recuerda para volver.
  const e = setExplore(d, 2, both);
  assert.equal(setAgents(e, 5, both), e);
  assert.equal(baseModeOf(setBaseMode(e, "split", both)), "split");
  assert.equal(setBaseMode(e, "split", both).mode, "variants");
});

test("explorar variaciones: 1…6, vuelve al modo y nº de agentes de antes con «No»", () => {
  const three = setBaseMode(setAgents(idle(), 3, both), "compare", both);
  const e = setExplore(three, 4, both);
  assert.equal(e.mode, "variants");
  assert.equal(exploreOf(e), 4);
  assert.deepEqual(e.back, { mode: "compare", count: 3 });
  assert.equal(exploreOf(setExplore(e, 9, both)), 6);
  assert.equal(exploreOf(setExplore(e, 1, both)), 1);
  const back = setExplore(e, 0, both);
  assert.equal(back.mode, "compare");
  assert.equal(back.rows.length, 3);
  assert.equal(back.back, null);
  // Desde un solo agente, «No» vuelve a Repartir con 1 (sin grupo).
  const one = setExplore(setExplore(idle(), 2, both), 0, both);
  assert.equal(isSingle(one), true);
  // No sobre algo que no explora no cambia nada.
  assert.equal(setExplore(three, 0, both), three);
  // Una variación sigue siendo un grupo (con orquestador): no es «un agente».
  assert.equal(isSingle(setExplore(idle(), 1, both)), false);
});

test("Una a una: por defecto activo con una variación y apagado con varias; lo elegido manda", () => {
  const one = setExplore(idle(), 1, both);
  const many = setExplore(idle(), 3, both);
  assert.equal(sequentialOf(one), true);
  assert.equal(sequentialOf(many), false);
  assert.equal(sequentialOf(setSequential(many, true)), true);
  assert.equal(sequentialOf(setSequential(one, false)), false);
});

test("coste: agentes + orquestador; nada con un solo agente", () => {
  assert.equal(costLine(idle()), null);
  assert.equal(costLine(setAgents(idle(), 3, both)), "≈ 4× el coste de un mensaje");
  assert.equal(costLine(setPart(setAgents(idle(), 2, both), 0, "Cabecera")), "≈ 2× el coste de un mensaje");
  assert.equal(costLine(setBaseMode(setAgents(idle(), 3, both), "compare", both)), "≈ 3× el coste de un mensaje");
  assert.equal(costLine(setExplore(idle(), 1, both)), "≈ 2× el coste de un mensaje");
  assert.equal(costLine(setDirection(setExplore(idle(), 2, both), 0, "Otra")), "≈ 2× el coste de un mensaje");
});

test("resumen de la píldora", () => {
  assert.equal(executionSummary(setAgents(idle(), 3, both)), "3 agentes · Repartir");
  assert.equal(executionSummary(setBaseMode(setAgents(idle(), 2, both), "compare", both)), "2 agentes · Versiones separadas");
  assert.equal(executionSummary(setAxis(setExplore(idle(), 3, both), "creative")), "3 variaciones · Creativo");
  assert.equal(executionSummary(setExplore(idle(), 1, both)), "1 variación · Layout");
});

test("Repartir sin partes manda orchestrate; con partes, sin orchestrate", () => {
  const d = setAgents(idle(), 3, both);
  const spec = toLaunchSpec(d, input(d));
  assert.equal(spec.orchestrate, true);
  assert.ok(spec.agents.every((a) => a.part === undefined));
  assert.doesNotThrow(() => parseLaunchSpec(JSON.parse(JSON.stringify(spec))));
  assert.equal(usesLead(d), true);
  let m = d;
  for (let i = 0; i < 3; i++) m = setPart(m, i, `Parte ${i + 1}`);
  const manual = toLaunchSpec(m, input(m));
  assert.equal(manual.orchestrate, undefined);
  assert.deepEqual(manual.agents.map((a) => a.part), ["Parte 1", "Parte 2", "Parte 3"]);
  assert.equal(hasManualParts(m), true);
  assert.equal(usesLead(m), false);
  // Versiones separadas: ni partes ni orquestador.
  const c = setBaseMode(d, "compare", both);
  assert.equal(toLaunchSpec(c, input(c)).orchestrate, undefined);
});

test("variaciones: auto, secuencial y juez solo con 2 o más", () => {
  const d = setAxis(setExplore(idle(), 3, both), "creative");
  const spec = toLaunchSpec(d, input(d));
  assert.equal(spec.mode, "variants");
  // El juez (Crítico) viene apagado por defecto: se enciende a mano.
  assert.deepEqual(spec.variant, { sourceId: "hero", axis: "creative", judge: false, auto: true });
  assert.ok(spec.agents.every((a) => a.direction === undefined && a.style === undefined));
  assert.equal(parseLaunchSpec(JSON.parse(JSON.stringify(spec))).variant!.auto, true);
  const seq = toLaunchSpec(setSequential(d, true), input(d));
  assert.equal(seq.variant!.sequential, true);
  const one = setExplore(idle(), 1, both);
  const s1 = toLaunchSpec(one, input(one));
  // Una sola: sin Crítico y sin «una a una» (no hay con qué comparar ni qué esperar).
  assert.deepEqual(s1.variant, { sourceId: "hero", axis: "layout", judge: false, auto: true });
  assert.equal(parseLaunchSpec(JSON.parse(JSON.stringify(s1))).agents.length, 1);
  // Una dirección escrita a mano apaga `auto`.
  const manual = setDirection(d, 1, "Con barra lateral");
  assert.equal(hasManualDirections(manual), true);
  const ms = toLaunchSpec(manual, input(manual));
  assert.equal(ms.variant!.auto, undefined);
  assert.equal(ms.agents[1]!.direction, "Con barra lateral");
});

test("bloqueo: variaciones sin encargo se lanzan; Repartir sin encargo, no; sin frame, el motivo", () => {
  const ctx = { connected: true, uploading: false, task: "", permissions: { level: "documents" as const }, available: { claude: true }, runningGrouped: 0 };
  const e = setExplore(idle(), 2, both);
  assert.equal(launchBlocker(e, { ...ctx, source: { id: "hero", name: "Hero" } }), null);
  assert.equal(launchBlocker(e, { ...ctx, source: { problem: "Selecciona un frame para pedir variantes" } }), "Selecciona un frame para pedir variantes");
  assert.equal(launchBlocker(setAgents(idle(), 3, both), ctx), "Escribe el encargo");
  assert.equal(launchBlocker(setAgents(idle(), 3, both), { ...ctx, task: "x" }), null);
});

test("initialDraft recupera «una a una» recordado y lo ignora en prefs antiguas", () => {
  assert.equal(initialDraft({ ...DEFAULT_MULTI, sequential: true }, base, both).sequential, true);
  assert.equal(initialDraft({ mode: "split", count: 2, preset: "desktop" }, base, both).sequential, null);
});
