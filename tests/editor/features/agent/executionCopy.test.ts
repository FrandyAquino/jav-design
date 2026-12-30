import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultSettings } from "../../../../src/core/agents/settings.ts";
import { executionLine } from "../../../../src/editor/features/agent/executionCopy.ts";
import { idleDraft, setAgents, setBaseMode, setExplore } from "../../../../src/editor/features/agent/executionModel.ts";
import { DEFAULT_MULTI, modelCatalog, setAxis, setJudge } from "../../../../src/editor/features/agent/launchModel.ts";

const both = modelCatalog({ claude: true, codex: true });
const idle = () => idleDraft(DEFAULT_MULTI, { provider: "claude", settings: defaultSettings("claude") }, both, null);

test("executionLine: una frase con lo que va a pasar en cada modo", () => {
  assert.equal(executionLine(idle()), "Un agente: como un mensaje normal.");
  const split = setAgents(idle(), 3, both);
  assert.match(executionLine(split), /^3 agentes dividen un diseño: cada uno hace una parte/);
  assert.match(executionLine(setBaseMode(split, "compare", both)), /^3 agentes hacen el mismo encargo, cada uno en su frame/);
  assert.match(executionLine(setBaseMode(split, "team", both), "Hero"), /^3 agentes mejoran «Hero» con un coordinador/);
});

test("executionLine: variaciones con eje, marco y juez solo si se enciende", () => {
  const v = setAxis(setExplore(idle(), 3, both), "style");
  const line = executionLine(v, "Hero");
  assert.match(line, /^3 variaciones de estilo de «Hero»/);
  assert.ok(!line.includes("Crítico"), "el juez viene apagado");
  assert.match(executionLine(setJudge(v, true), "Hero"), /el Crítico las puntúa/);
  assert.match(executionLine(setExplore(idle(), 1, both)), /^Una variación de layout/);
});
