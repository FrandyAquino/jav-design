import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatItem, ChatThread } from "../../../../src/core/agents/chat.ts";
import type { ThreadGroup } from "../../../../src/core/agents/group.ts";
import {
  canStopAll,
  groupColorVar,
  groupOf,
  groupPhase,
  groupSummary,
  judgeOf,
  leadOf,
  memberAccessibleName,
  phaseLabel,
  memberState,
  relativeTime,
  runningGroupColors,
  runningGroupCount,
  runningLabel,
  stopMemberLabel,
  threadSubtitle,
} from "../../../../src/editor/features/agent/groupModel.ts";

const NOW = Date.parse("2026-10-30T12:00:00Z");
const twoMinAgo = new Date(NOW - 2 * 60000).toISOString();

const item = (kind: ChatItem["kind"], text: string): ChatItem => ({ id: 0, kind, text, at: twoMinAgo });

const thread = (id: string, over: Partial<ChatThread> = {}, group?: Partial<ThreadGroup>): ChatThread => ({
  id,
  provider: "claude",
  model: "claude-sonnet-5-5",
  title: id,
  agentName: id,
  status: "idle",
  items: [],
  sessions: {},
  createdAt: twoMinAgo,
  updatedAt: twoMinAgo,
  ...(group ? { group: { id: "gabc", mode: "split", index: 0, size: 3, color: 0, zoneId: `z-${id}`, docId: "doc", origin: "editor", ...group } } : {}),
  ...over,
});

test("la recuperación pertenece al grupo activo, también antes de crear sus miembros", () => {
  const recovery = { state: "paused", reason: "Interrumpido", canResume: true } as const;
  const lead = thread("lead", { judge: { groupId: "gabc", origin: "editor", lead: true }, orchestraRecovery: recovery });
  assert.deepEqual(groupOf([lead], "lead")?.recovery, recovery);
  assert.equal(memberState(lead), "stopped");
  const member = thread("member", {}, { id: "gabc" });
  const other = thread("other", {}, { id: "gother" });
  assert.deepEqual(groupOf([lead, member, other], "member")?.recovery, recovery);
  assert.equal(groupOf([lead, member, other], "other")?.recovery, undefined);
});

test("memberState: trabajando, terminado, error y detenido (Detenido / Tiempo agotado)", () => {
  assert.equal(memberState(thread("a", { status: "running" })), "running");
  assert.equal(memberState(thread("a", { status: "error" })), "error");
  assert.equal(memberState(thread("a", { items: [item("assistant", "Hecho")] })), "done");
  assert.equal(memberState(thread("a", { items: [item("assistant", "…"), item("status", "Detenido")] })), "stopped");
  assert.equal(memberState(thread("a", { items: [item("status", "Detenido"), item("status", "Tiempo agotado (20 min)")] })), "stopped");
  assert.equal(memberState(thread("a", { items: [item("status", "Tiempo agotado (20 min)")] })), "stopped");
  // Detenido y luego otra vez terminado: ya no cuenta como detenido.
  assert.equal(memberState(thread("a", { items: [item("status", "Detenido"), item("user", "sigue"), item("assistant", "Listo")] })), "done");
  // Un estado cualquiera al final (crítica aprobada) es terminado.
  assert.equal(memberState(thread("a", { items: [item("status", "El Crítico aprobó el diseño")] })), "done");
});

test("groupOf: ordena por index, cuenta los que trabajan y deja fuera los de otro grupo", () => {
  const threads = {
    c: thread("Bruno", { id: "c", status: "running" }, { index: 2, color: 2, part: "Preguntas frecuentes" }),
    a: thread("Nova", { id: "a", status: "running" }, { index: 0, color: 0, part: "Cabecera" }),
    b: thread("Lía", { id: "b", status: "error" }, { index: 1, color: 1, part: "Precios" }),
    x: thread("Otto", { id: "x", status: "running" }, { id: "gzzz", index: 0, color: 3 }),
    s: thread("Suelto", { id: "s", status: "running" }),
  };
  const g = groupOf(threads, "b")!;
  assert.equal(g.id, "gabc");
  assert.deepEqual(g.members.map((m) => m.threadId), ["a", "b", "c"]);
  assert.deepEqual(g.members.map((m) => m.name), ["Nova", "Lía", "Bruno"]);
  assert.deepEqual(g.members.map((m) => m.label), ["Cabecera", "Precios", "Preguntas frecuentes"]);
  assert.deepEqual(g.members.map((m) => m.state), ["running", "error", "running"]);
  assert.equal(g.members[2]!.colorVar, "var(--color-agent-3)");
  assert.equal(g.running, 2);
  assert.ok(canStopAll(g));
  assert.equal(runningLabel(g.running), "2 trabajando");
  assert.equal(groupSummary(g), "Repartir · 3 agentes");
  assert.equal(memberAccessibleName(g.members[0]!), "Nova · Cabecera · trabajando");
  assert.equal(stopMemberLabel("Nova"), "Detener a Nova");
  // Hilo suelto o inexistente: sin grupo.
  assert.equal(groupOf(threads, "s"), null);
  assert.equal(groupOf(threads, "nope"), null);
  assert.equal(groupOf(threads, null), null);
  // También acepta una lista.
  assert.equal(groupOf(Object.values(threads), "x")!.members.length, 1);
});

test("groupOf: grupo terminado sin «Detener todos» ni indicador; Lado a lado etiqueta por modelo", () => {
  const threads = [
    thread("Nova", { id: "a", model: "claude-opus-5-5" }, { mode: "compare", index: 0 }),
    thread("Lía", { id: "b", provider: "codex", model: "" }, { mode: "compare", index: 1, color: 1 }),
  ];
  const g = groupOf(threads, "a")!;
  assert.deepEqual(g.members.map((m) => m.label), ["Opus 5.5", "Codex"]);
  assert.equal(g.running, 0);
  assert.equal(canStopAll(g), false);
  assert.equal(runningLabel(0), null);
  assert.equal(groupSummary(g), "Lado a lado · 2 agentes");
});

test("groupSummary: lanzado por un agente externo", () => {
  const g = groupOf([thread("Nova", { id: "a" }, { origin: "mcp", by: "Claude Code", size: 1 })], "a")!;
  assert.equal(g.by, "Claude Code");
  assert.equal(groupSummary(g), "Lanzado por Claude Code · Repartir · 1 agente");
  assert.equal(groupSummary({ ...g, by: undefined }), "Lanzado por un agente externo · Repartir · 1 agente");
});

test("runningGroupColors y runningGroupCount: solo hilos de grupo que trabajan", () => {
  const threads = {
    a: thread("a", { status: "running" }, { color: 0 }),
    b: thread("b", { status: "idle" }, { color: 1 }),
    c: thread("c", { status: "running" }, { color: 4 }),
    d: thread("d", { status: "running" }),
  };
  assert.deepEqual(runningGroupColors(threads).sort(), [0, 4]);
  assert.equal(runningGroupCount(threads), 2);
  assert.equal(groupColorVar(5), "var(--color-agent-6)");
});

test("threadSubtitle: Repartir, Lado a lado e hilo suelto", () => {
  assert.equal(threadSubtitle(thread("a", {}, { part: "Cabecera" }), NOW), "Repartir · Cabecera · Claude · hace 2 min");
  assert.equal(threadSubtitle(thread("a", { model: "claude-opus-5-5", settings: undefined }, { mode: "compare" }), NOW), "Lado a lado · Opus 5.5 · hace 2 min");
  assert.equal(threadSubtitle(thread("a", { provider: "codex", model: "" }), NOW), "Codex · hace 2 min");
});

test("relativeTime", () => {
  assert.equal(relativeTime(new Date(NOW - 10_000).toISOString(), NOW), "ahora");
  assert.equal(relativeTime(new Date(NOW - 3 * 3600_000).toISOString(), NOW), "hace 3 h");
  assert.equal(relativeTime("no", NOW), "");
});

// ── Variantes (spec 019) ─────────────────────────────────────────────

const VINFO = { sourceId: "hero", sourceName: "Hero", pageId: "p1", axis: "layout" as const, judge: true };
const variant = (name: string, index: number, over: Partial<ChatThread> = {}, g: Partial<ThreadGroup> = {}) =>
  thread(name, { id: name, ...over }, { mode: "variants", index, color: index, zoneId: `z${index + 1}`, direction: ["Dos columnas", "Tarjetas en rejilla", "Asimétrica editorial"][index], variant: VINFO, ...g });
const judgeThread = (text: string, over: Partial<ChatThread> = {}): ChatThread =>
  thread("Otto", { id: "j", judge: { groupId: "gabc", origin: "editor" }, items: [{ ...item("assistant", text), role: "critic" }], ...over });
const VERDICT = "PUNTUACIÓN Nova: 8/10 — clara\nPUNTUACIÓN Lía: 6,5/10 — densa\nPUNTUACIÓN Bruno: 7/10 — rara\nRECOMENDADA: Nova";

test("variantes: resumen (normal, elegida, MCP) y memberLabel con dirección", () => {
  const threads = [variant("Nova", 0), variant("Lía", 1), variant("Bruno", 2)];
  const g = groupOf(threads, "Lía")!;
  assert.equal(g.mode, "variants");
  assert.deepEqual(g.members.map((m) => m.label), ["Dos columnas", "Tarjetas en rejilla", "Asimétrica editorial"]);
  assert.deepEqual(g.members.map((m) => m.zoneId), ["z1", "z2", "z3"]);
  assert.equal(g.members[0]!.zoneName, "Nova · Dos columnas");
  assert.equal(groupSummary(g), "Variantes de «Hero» · 3 agentes");
  const picked = { zoneId: "z1", action: "archive" as const, at: twoMinAgo };
  const withPick = threads.map((t) => ({ ...t, group: { ...t.group!, variant: { ...VINFO, picked } } }));
  const gp = groupOf(withPick, "Nova")!;
  assert.equal(groupSummary(gp), "Variantes de «Hero» · elegida Nova");
  assert.equal(gp.members[0]!.picked, true);
  assert.equal(gp.members[1]!.picked, undefined);
  assert.equal(groupSummary({ ...g, origin: "mcp", by: "Claude Code" }), "Lanzado por Claude Code · Variantes de «Hero» · 3 agentes");
});

test("variantes: notas, recomendada y nombre accesible derivados del hilo juez", () => {
  const threads = [variant("Nova", 0), variant("Lía", 1), variant("Bruno", 2), judgeThread(VERDICT)];
  const g = groupOf(threads, "Nova")!;
  assert.deepEqual(g.members.map((m) => m.score), [8, 6.5, 7]);
  assert.deepEqual(g.members.map((m) => !!m.recommended), [true, false, false]);
  assert.equal(g.variant!.judge!.threadId, "j");
  assert.equal(g.variant!.judge!.state, "done");
  assert.equal(memberAccessibleName(g.members[0]!), "Nova · Dos columnas · terminado · 8 de 10 · recomendada por el Crítico");
  assert.equal(memberAccessibleName(g.members[1]!), "Lía · Tarjetas en rejilla · terminado · 6,5 de 10");
  assert.equal(memberAccessibleName({ ...g.members[2]!, picked: true }), "Bruno · Asimétrica editorial · terminado · 7 de 10 · elegida");
  // Desde la conversación del juez también se ve el grupo.
  assert.equal(groupOf(threads, "j")!.id, "gabc");
  // Juez trabajando: sin notas y cuenta en «N trabajando».
  const busy = groupOf([...threads.slice(0, 3), judgeThread(VERDICT, { status: "running" })], "Nova")!;
  assert.equal(busy.running, 1);
  assert.equal(busy.variant!.judge!.judgement, null);
  assert.ok(busy.members.every((m) => m.score === undefined));
  // Juez sin formato: juicio sin notas.
  const raw = groupOf([...threads.slice(0, 3), judgeThread("Me gustan todas.")], "Nova")!;
  assert.deepEqual(raw.variant!.judge!.judgement, { scores: [], recommended: null, inferred: false });
});

test("variantes: subtítulos de variante, elegida y juez; runningGroupCount con juez", () => {
  assert.equal(threadSubtitle(variant("Nova", 0), NOW), "Variantes · Dos columnas · hace 2 min");
  const picked = variant("Nova", 0, {}, { variant: { ...VINFO, picked: { zoneId: "z1", action: "archive", at: twoMinAgo } } });
  assert.equal(threadSubtitle(picked, NOW), "Variantes · Dos columnas · elegida · hace 2 min");
  assert.equal(threadSubtitle(judgeThread(VERDICT), NOW), "Crítico de variantes · hace 2 min");
  const threads = [variant("Nova", 0, { status: "running" }), variant("Lía", 1), judgeThread(VERDICT, { status: "running" })];
  assert.equal(runningGroupCount(threads), 2);
  // El juez no tiene color: no ocupa hueco de color.
  assert.deepEqual(runningGroupColors(threads), [0]);
});

// ── Orquestador (spec 065) ────────────────────────────────────────────

const lead = (over: Partial<ChatThread> = {}): ChatThread =>
  thread("Orq", { id: "lead", title: "Orquestador", judge: { groupId: "gabc", origin: "editor", lead: true }, ...over });

test("orquestador: planificando sin agentes aún, el grupo se ve con «Planificando…»", () => {
  const threads = { lead: lead({ status: "running" }) };
  const g = groupOf(threads, "lead")!;
  assert.equal(g.members.length, 0);
  assert.equal(g.running, 1);
  assert.equal(g.lead!.threadId, "lead");
  assert.equal(groupPhase(g), "planning");
  assert.equal(groupSummary(g), "Planificando…");
  assert.equal(canStopAll(g), true);
  // Un hilo suelto que es Crítico (sin lead) sigue sin grupo.
  assert.equal(groupOf({ j: thread("J", { id: "j", judge: { groupId: "gabc", origin: "editor" } }) }, "j"), null);
});

test("orquestador: «N de M» con agentes y «Revisando…» al final; no puntúa como juez", () => {
  const members = (states: ChatThread["status"][]) =>
    Object.fromEntries(states.map((status, i) => [`m${i}`, thread(`A${i}`, { id: `m${i}`, status }, { index: i, color: i, size: 3, part: `P${i}` })]));
  const working = { lead: lead(), ...members(["idle", "running", "running"]) };
  const g = groupOf(working, "m1")!;
  assert.equal(groupPhase(g), "working");
  assert.equal(phaseLabel(g), "1 de 3");
  assert.equal(groupSummary(g), "Repartir · 3 agentes · 1 de 3");
  assert.equal(g.lead!.state, "done");
  assert.equal(groupOf(working, "lead")!.members.length, 3);
  const reviewing = { lead: lead({ status: "running" }), ...members(["idle", "idle", "idle"]) };
  const r = groupOf(reviewing, "m0")!;
  assert.equal(groupPhase(r), "reviewing");
  assert.equal(groupSummary(r), "Repartir · 3 agentes · Revisando…");
  assert.equal(r.running, 1);
  // Terminado todo: sin fase ni indicador.
  const done = groupOf({ lead: lead(), ...members(["idle", "idle", "idle"]) }, "m0")!;
  assert.equal(groupPhase(done), null);
  assert.equal(groupSummary(done), "Repartir · 3 agentes");
  assert.equal(done.running, 0);
  // El orquestador no es el Crítico de variantes.
  assert.equal(judgeOf(reviewing, "gabc", ["A0"]), null);
  assert.equal(leadOf(reviewing, "gabc")!.state, "running");
  assert.equal(leadOf(reviewing, "otro"), null);
});

test("orquestador: cuenta como trabajando para el tope y se nombra en Conversaciones", () => {
  assert.equal(runningGroupCount([lead({ status: "running" })]), 1);
  assert.match(threadSubtitle(lead(), NOW), /^Orquestador · /);
  assert.match(threadSubtitle(thread("J", { judge: { groupId: "gabc", origin: "editor" } }), NOW), /^Crítico de variantes · /);
});
