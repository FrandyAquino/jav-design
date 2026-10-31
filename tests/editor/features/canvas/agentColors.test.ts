import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatThread } from "../../../../src/core/agents/chat.ts";
import type { ThreadGroup } from "../../../../src/core/agents/group.ts";
import { AGENT_COLOR_VARS, agentColor, groupColorVar, groupZones, threadOfAgent } from "../../../../src/editor/features/canvas/agentColors.ts";

const group = (over: Partial<ThreadGroup> = {}): ThreadGroup => ({
  id: "gabc", mode: "split", index: 0, size: 3, color: 0, zoneId: "z1", docId: "doc-a", origin: "editor", ...over,
});

const thread = (id: string, over: Partial<ChatThread> = {}): ChatThread => ({
  id, provider: "claude", model: "default", title: id, status: "idle", items: [], sessions: {},
  createdAt: "2026-10-30T10:00:00.000Z", updatedAt: "2026-10-30T10:00:00.000Z", ...over,
});

const byId = (...ts: ChatThread[]) => Object.fromEntries(ts.map((t) => [t.id, t]));

test("hilo de grupo: su color para todos sus roles", () => {
  const threads = byId(thread("t1", { agentName: "Nova", status: "running", group: group({ color: 2 }) }));
  assert.equal(agentColor("Nova · Diseñador", threads), "var(--color-agent-3)");
  assert.equal(agentColor("Nova · Crítico", threads), "var(--color-agent-3)");
});

test("hilo suelto: color por rol de siempre", () => {
  const threads = byId(thread("t1", { agentName: "Lía" }));
  assert.equal(agentColor("Lía · Diseñador", threads), "var(--color-role-ui)");
  assert.equal(agentColor("Lía · Crítico", threads), "var(--color-role-critic)");
  assert.equal(agentColor("Lía · Diseñador UX", threads), "var(--color-role-ux)");
  // Sin hilo con ese nombre, también por rol.
  assert.equal(agentColor("Otro · Diseñador", threads), "var(--color-role-ui)");
});

test("agente externo: naranja de agente aunque un hilo se llame igual", () => {
  const threads = byId(thread("t1", { agentName: "Claude Code", group: group() }));
  assert.equal(agentColor("Claude Code", threads), "var(--color-agent)");
  assert.equal(agentColor("Codex", {}), "var(--color-agent)");
});

test("varios hilos con el mismo nombre: manda el que trabaja; si no, el más reciente", () => {
  const old = thread("t1", { agentName: "Nova", group: group({ color: 4 }), updatedAt: "2026-10-30T09:00:00.000Z" });
  const loose = thread("t2", { agentName: "Nova", status: "running", updatedAt: "2026-10-30T08:00:00.000Z" });
  assert.equal(threadOfAgent("Nova · Diseñador", byId(old, loose))?.id, "t2");
  assert.equal(agentColor("Nova · Diseñador", byId(old, loose)), "var(--color-role-ui)");
  const newer = thread("t3", { agentName: "Nova", updatedAt: "2026-10-30T11:00:00.000Z" });
  assert.equal(threadOfAgent("Nova · Diseñador", byId(old, newer))?.id, "t3");
});

test("groupColorVar: seis tokens y ciclo fuera de rango", () => {
  assert.equal(AGENT_COLOR_VARS.length, 6);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(groupColorVar), AGENT_COLOR_VARS);
  assert.equal(groupColorVar(6), "var(--color-agent-1)");
  assert.equal(groupColorVar(-1), "var(--color-agent-6)");
});

test("groupZones: solo hilos de grupo que trabajan en el documento abierto", () => {
  const threads = byId(
    thread("a", { agentName: "Nova", status: "running", group: group({ color: 1, zoneId: "z2" }) }),
    thread("b", { agentName: "Lía", status: "running", group: group({ color: 0, zoneId: "z1", index: 1 }) }),
    thread("c", { agentName: "Iris", status: "idle", group: group({ color: 2, zoneId: "z3" }) }),
    thread("d", { agentName: "Teo", status: "running", group: group({ color: 3, zoneId: "z4", docId: "doc-b" }) }),
    thread("e", { agentName: "Ada", status: "running" }),
  );
  assert.deepEqual(groupZones(threads, "doc-a"), [
    { zoneId: "z1", threadId: "b", agent: "Lía", color: "var(--color-agent-1)" },
    { zoneId: "z2", threadId: "a", agent: "Nova", color: "var(--color-agent-2)" },
  ]);
  assert.deepEqual(groupZones(threads, "doc-b").map((z) => z.zoneId), ["z4"]);
  assert.deepEqual(groupZones({}, "doc-a"), []);
});
