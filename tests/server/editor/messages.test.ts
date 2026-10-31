import assert from "node:assert/strict";
import { test } from "node:test";
import type { WebSocket } from "ws";
import { GROUP_NOT_FOUND, type LaunchOrigin, type LaunchResult } from "../../../src/server/agents/launcher.ts";
import type { AgentRunner, SendInput } from "../../../src/server/agents/runner.ts";
import type { Rpc } from "../../../src/server/api/rpc.ts";
import type { EditorHub } from "../../../src/server/editor/hub.ts";
import { createEditorMessageHandler, type EditorMessage } from "../../../src/server/editor/messages.ts";
import type { DocStore } from "../../../src/server/storage/documents.ts";

// Mensajes WS de agentes (spec 017 · D12): `agent:launch`, `agent:stopGroup` y `agent:send` sin `...msg`.

function make(launch: (raw: unknown, origin: LaunchOrigin) => Promise<LaunchResult>) {
  const sent: Record<string, unknown>[] = [];
  const sends: SendInput[] = [];
  const launches: { raw: unknown; origin: LaunchOrigin; extra: number }[] = [];
  const stops: unknown[][] = [];
  const ws = { send: (s: string) => sent.push(JSON.parse(s) as Record<string, unknown>) } as unknown as WebSocket;
  const agents = {
    async send(input: SendInput) {
      sends.push(input);
      return { id: "t1" };
    },
  } as unknown as AgentRunner;
  const handle = createEditorMessageHandler({
    hub: {} as EditorHub,
    rpc: {} as Rpc,
    store: {} as DocStore,
    agents,
    launcher: {
      launch(raw, origin, ...rest) {
        launches.push({ raw, origin, extra: rest.length });
        return launch(raw, origin);
      },
      stopGroup(...args) {
        stops.push(args);
        if (args[0] === "gempty") throw new Error(GROUP_NOT_FOUND);
        if (args[0] === "gboom") throw new Error("otra cosa");
        return [];
      },
    },
  });
  return { handle: (msg: unknown) => handle(ws, msg as EditorMessage), sent, sends, launches, stops };
}

const ok = async (): Promise<LaunchResult> => ({
  groupId: "gabc",
  origin: "editor",
  docId: "d1",
  agents: [
    { threadId: "t1", name: "Nova", provider: "claude", model: "m", color: 0, zoneId: "z1", zoneName: "Nova · Cabecera" },
    { threadId: "t2", name: "Lía", provider: "claude", model: "m", color: 1, zoneId: "z2", zoneName: "Lía · Precios" },
  ],
});

test("agent:launch lanza como editor y responde agent:launched solo con ref, groupId y threadIds", async () => {
  const h = make(ok);
  const spec = { mode: "split", task: "Landing", agents: [] };
  await h.handle({ type: "agent:launch", ref: "r1", spec });
  assert.deepEqual(h.launches, [{ raw: spec, origin: "editor", extra: 0 }]);
  assert.deepEqual(h.sent, [{ type: "agent:launched", ref: "r1", groupId: "gabc", threadIds: ["t1", "t2"] }]);
});

test("agent:launch con error responde agent:error con su ref y mantiene el aviso", async () => {
  const h = make(async () => {
    throw new Error("Ya hay 4 agentes trabajando en paralelo; puedes lanzar 2 más o detener alguno.");
  });
  await assert.rejects(h.handle({ type: "agent:launch", ref: "x".repeat(100), spec: {} }), /Ya hay 4 agentes/);
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0]!.type, "agent:error");
  assert.equal(h.sent[0]!.ref, "x".repeat(64));
  assert.match(String(h.sent[0]!.message), /puedes lanzar 2 más/);
});

test("agent:stopGroup detiene el grupo sin restringir el origen (la persona puede parar los del MCP)", async () => {
  const h = make(ok);
  await h.handle({ type: "agent:stopGroup", groupId: "gabc" });
  await h.handle({ type: "agent:stopGroup", groupId: 42 });
  assert.deepEqual(h.stops, [["gabc"], ["42"]]);
});

test("agent:stopGroup de un grupo sin hilos no es un error (sin toast); otros errores sí se propagan", async () => {
  const h = make(ok);
  await h.handle({ type: "agent:stopGroup", groupId: "gempty" });
  await assert.rejects(h.handle({ type: "agent:stopGroup", groupId: "gboom" }), /otra cosa/);
  assert.deepEqual(h.sent, []);
});

test("agent:send construye SendInput campo a campo: group, agentName y claves extra no llegan al runner", async () => {
  const h = make(ok);
  await h.handle({
    type: "agent:send",
    ref: "r2",
    provider: "claude",
    prompt: "Hola",
    review: 1,
    withSelection: false,
    agentNames: ["Nova"],
    group: { id: "gx", zoneId: "z9" },
    agentName: "Nova",
    chat: true,
  });
  assert.deepEqual(h.sends, [{ provider: "claude", prompt: "Hola", review: 1, withSelection: false, agentNames: ["Nova"] }]);
  assert.deepEqual(h.sent, [{ type: "agent:started", ref: "r2", threadId: "t1" }]);
});
