import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultSettings } from "../../../../src/core/agents/settings.ts";
import type { JavDocument } from "../../../../src/core/model/types.ts";
import { baseModeOf, costLine, exploreOf, executionSummary, idleDraft, setAgents, setBaseMode, setExplore } from "../../../../src/editor/features/agent/executionModel.ts";
import { isSingle } from "../../../../src/editor/features/agent/launchFlags.ts";
import { DEFAULT_MULTI, countUpBlocker, initialDraft, multiPrefsOf, normalizeMulti, launchBlocker, launchLabel, modelCatalog, taskPlaceholder } from "../../../../src/editor/features/agent/launchModel.ts";
import { TEAM_READONLY, TEAM_TOO_MANY, teamBlocker, teamCheck, teamReadonly, toTeamRequest } from "../../../../src/editor/features/agent/teamLaunch.ts";
import { HIDDEN_TEAMS_MAX, activeTeam, loadHiddenTeams, saveHiddenTeams, teamActions, teamHidden, teamsOfDoc, withHiddenTeam } from "../../../../src/editor/features/teams/teamModel.ts";
import type { TeamState } from "../../../../src/core/agents/team.ts";

const both = modelCatalog({ claude: true, codex: true });
const base = { provider: "claude" as const, settings: defaultSettings("claude") };
const idle = () => idleDraft(DEFAULT_MULTI, base, both, null);
const doc: JavDocument = {
  format: "jav", version: 2, name: "Doc", variables: {},
  pages: [{ id: "p1", name: "P", children: [
    { id: "hero", type: "frame", name: "Hero", children: [{ id: "t", type: "text", text: "x" }] },
    { id: "foot", type: "frame", name: "Pie de página" },
  ] }],
  meta: { createdWith: "Jav Design", createdAt: "", updatedAt: "" },
};

test("teamCheck: destino por selección o mención; ambiguo, el texto del error", () => {
  const ok = teamCheck(doc, "d", ["hero"], "", "p1");
  assert.deepEqual(ok.target, { docId: "d", pageId: "p1", frameId: "hero" });
  assert.equal(ok.name, "Hero");
  // Un hijo sube hasta su frame.
  assert.equal(teamCheck(doc, "d", ["t"], "", "p1").target?.frameId, "hero");
  assert.equal(teamCheck(doc, "d", [], "mejora el Pie de página", "p1").target?.frameId, "foot");
  const none = teamCheck(doc, "d", [], "algo", "p1");
  assert.equal(none.target, null);
  assert.match(none.problem!, /ambiguo/);
  assert.equal(teamCheck(null, "d", [], "").problem, "Abre un documento");
});

test("modo «Mejorar el frame»: se elige con 2+, recorta a 5, no se combina con variaciones", () => {
  const six = setAgents(idle(), 6, both);
  const team = setBaseMode(six, "team", both);
  assert.equal(team.team, true);
  assert.equal(team.rows.length, 5);
  assert.equal(baseModeOf(team), "team");
  assert.equal(countUpBlocker(team), "Máximo 5 agentes");
  assert.equal(setAgents(team, 9, both).rows.length, 5);
  assert.equal(executionSummary(team), "5 agentes · Mejorar el frame");
  assert.equal(costLine(team), "≈ 6× el coste de un mensaje");
  // Explorar apaga el equipo y «No» lo recupera.
  const e = setExplore(team, 2, both);
  assert.equal(e.team, false);
  assert.equal(exploreOf(e), 2);
  assert.equal(baseModeOf(e), "team");
  const back = setExplore(e, 0, both);
  assert.equal(back.team, true);
  assert.equal(back.rows.length, 5);
  // Volver a Repartir lo apaga.
  assert.equal(setBaseMode(team, "split", both).team, false);
  assert.equal(isSingle(setAgents(team, 1, both)), true);
  assert.equal(launchLabel(3, "split", true), "Iniciar equipo de 3");
  assert.match(taskPlaceholder("split", true), /coordinador/);
});

const ctx = { connected: true, uploading: false, task: "Mejora la cabecera", permissions: { level: "documents" as const }, available: { claude: true }, runningGrouped: 0 };
const okTeam = { check: teamCheck(doc, "d", ["hero"], "", "p1"), readonlyReason: null, images: 0 };

test("bloqueos del equipo: encargo, destino, permisos, imágenes y proveedor", () => {
  const d = setBaseMode(setAgents(idle(), 3, both), "team", both);
  assert.equal(launchBlocker(d, { ...ctx, team: okTeam }), null);
  assert.equal(launchBlocker(d, { ...ctx, task: " ", team: okTeam }), "Escribe el encargo");
  assert.match(launchBlocker(d, { ...ctx, team: { ...okTeam, check: teamCheck(doc, "d", [], "x", "p1") } })!, /ambiguo/);
  assert.equal(launchBlocker(d, { ...ctx, team: { ...okTeam, readonlyReason: TEAM_READONLY } }), TEAM_READONLY);
  assert.equal(launchBlocker(d, { ...ctx, team: { ...okTeam, images: 1 } }), "Un equipo no admite imágenes adjuntas");
  assert.equal(launchBlocker(d, { ...ctx, available: {}, team: okTeam }), "Claude Code no está instalado");
  // Sin contexto de equipo: no hay frame.
  assert.equal(launchBlocker(d, ctx), "Selecciona un frame");
  assert.equal(teamBlocker({ rows: new Array(6).fill(d.rows[0]) }, { ...okTeam, task: "x", available: { claude: true } }), TEAM_TOO_MANY);
  assert.equal(teamReadonly("critic", defaultSettings("claude")), TEAM_READONLY);
  assert.equal(teamReadonly("designer", { ...defaultSettings("claude"), plan: true }), TEAM_READONLY);
  assert.equal(teamReadonly("designer", defaultSettings("claude")), null);
});

test("toTeamRequest: proveedor, modelo y esfuerzo de la primera fila; presupuesto solo en Claude", () => {
  const d = setBaseMode(setAgents(idle(), 3, both), "team", both);
  const target = { docId: "d", pageId: "p1", frameId: "hero" };
  const req = toTeamRequest(d, { task: "  Mejora la cabecera ", target, budgetUsd: 2 });
  assert.equal(req.action, "launch");
  assert.equal(req.spec.objective, "Mejora la cabecera");
  assert.deepEqual(req.spec.target, target);
  const o = req.spec.options!;
  assert.deepEqual([o.maxWorkers, o.maxRounds, o.maxTokens, o.timeoutMs], [3, 3, 300_000, 1_200_000]);
  assert.deepEqual(o.providers, ["claude"]);
  assert.equal(o.model, d.rows[0]!.model);
  assert.equal(o.budgetUsd, 2);
  const codex = { rows: [{ ...d.rows[0]!, provider: "codex" as const, effort: "high" }] };
  const c = toTeamRequest(codex, { task: "x", target, budgetUsd: 2 }).spec.options!;
  assert.equal(c.budgetUsd, undefined);
  assert.equal(c.effort, "high");
});

const team = (over: Partial<TeamState> = {}) => ({ id: "t1", phase: "working", createdAt: "2026-11-20T10:00:00Z", target: { docId: "d", pageId: "p1", frameId: "hero" }, checkpoint: { changed: 1, reverted: false }, ...over }) as TeamState;

test("teamsOfDoc y teamActions: lo que antes decidían los disabled de la pestaña", () => {
  const list = teamsOfDoc({ a: team({ id: "a" }), b: team({ id: "b", createdAt: "2026-11-21T10:00:00Z" }), c: team({ id: "c", target: { docId: "x", pageId: "p", frameId: "f" } }) }, "d");
  assert.deepEqual(list.map((t) => t.id), ["b", "a"]);
  const o = { pending: false, connected: true, readonly: false, correction: "" };
  const active = teamActions(team(), o);
  assert.deepEqual(active, { correct: false, stop: true, resume: false, revert: false, archive: false });
  assert.equal(activeTeam(team()), true);
  const stopped = teamActions(team({ phase: "stopped" }), { ...o, correction: "más aire" });
  assert.deepEqual(stopped, { correct: true, stop: false, resume: true, revert: true, archive: true });
  assert.equal(teamActions(team({ phase: "stopped" }), { ...o, readonly: true, correction: "x" }).resume, false);
  assert.equal(teamActions(team({ phase: "stopped", checkpoint: { changed: 1, reverted: true } as TeamState["checkpoint"] }), o).revert, false);
  assert.equal(teamActions(team({ phase: "stopped" }), { ...o, pending: true }).archive, false);
});

test("el modo equipo se recuerda en prefs.multi y se restaura al entrar en grupo", () => {
  const team = setBaseMode(setAgents(idle(), 3, both), "team", both);
  const saved = multiPrefsOf(team);
  assert.equal(saved.team, true);
  assert.equal(normalizeMulti(JSON.parse(JSON.stringify(saved))).team, true);
  // Entrar en grupo (menú +) y el popover en reposo lo recuperan; las prefs antiguas no lo traen.
  assert.equal(initialDraft({ ...saved, count: 3 }, base, both).team, true);
  assert.equal(idleDraft(saved, base, both, null).team, true);
  assert.equal(initialDraft({ mode: "split", count: 3, preset: "desktop" }, base, both).team, false);
  assert.equal(initialDraft({ ...saved, mode: "compare" }, base, both).team, false);
  // Con 6 recordados el equipo recorta a 5.
  assert.equal(initialDraft({ ...saved, count: 6 }, base, both).rows.length, 5);
  // Explorando se guarda lo que se recuperará con «No».
  assert.equal(multiPrefsOf(setExplore(team, 2, both)).team, true);
  assert.equal(multiPrefsOf(setBaseMode(team, "split", both)).team, false);
  assert.equal(DEFAULT_MULTI.team, false);
});

test("equipos terminados ocultos: por id y generación, acotados y tolerantes al almacenamiento", () => {
  const done = team({ id: "a", phase: "completed", generation: 2 });
  assert.equal(teamHidden(done, []), false);
  const hidden = withHiddenTeam([], done);
  assert.deepEqual(hidden, ["a@2"]);
  assert.equal(teamHidden(done, hidden), true);
  // Un equipo activo se ve siempre, aunque esté marcado; reanudar sube la generación y lo vuelve a mostrar.
  assert.equal(teamHidden({ ...done, phase: "working" }, hidden), false);
  assert.equal(teamHidden({ ...done, generation: 3 }, hidden), false);
  // Sin repetidos y acotado a los últimos 50.
  assert.deepEqual(withHiddenTeam(hidden, done), ["a@2"]);
  let many: string[] = [];
  for (let i = 0; i < 60; i++) many = withHiddenTeam(many, team({ id: `t${i}`, generation: 1 }));
  assert.equal(many.length, HIDDEN_TEAMS_MAX);
  assert.equal(many[0], "t10@1");
  // Almacenamiento: ida y vuelta por documento; errores y datos inválidos = ninguno.
  const mem = new Map<string, string>();
  const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  saveHiddenTeams("d1", hidden, store);
  assert.deepEqual(loadHiddenTeams("d1", store), ["a@2"]);
  assert.deepEqual(loadHiddenTeams("d2", store), []);
  mem.set("jav.teams.hidden.d3", "{no json");
  assert.deepEqual(loadHiddenTeams("d3", store), []);
  mem.set("jav.teams.hidden.d4", JSON.stringify(["x@1", 5, { a: 1 }]));
  assert.deepEqual(loadHiddenTeams("d4", store), ["x@1"]);
  const broken = { getItem: () => { throw new Error("denegado"); }, setItem: () => { throw new Error("lleno"); } };
  assert.deepEqual(loadHiddenTeams("d1", broken), []);
  assert.doesNotThrow(() => saveHiddenTeams("d1", hidden, broken));
  assert.deepEqual(loadHiddenTeams("d1", null), []);
});
