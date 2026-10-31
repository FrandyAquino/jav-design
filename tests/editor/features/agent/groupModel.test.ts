import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatItem, ChatThread } from "../../../../src/core/agents/chat.ts";
import type { ThreadGroup } from "../../../../src/core/agents/group.ts";
import {
  canStopAll,
  groupColorVar,
  groupOf,
  groupSummary,
  memberAccessibleName,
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
