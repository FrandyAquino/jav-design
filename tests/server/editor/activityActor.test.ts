import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { WebSocket } from "ws";
import type { AgentRunner } from "../../../src/server/agents/runner.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { SYSTEM_SIGNATURE } from "../../../src/core/agents/signature.ts";
import { EditorHub } from "../../../src/server/editor/hub.ts";
import { asHuman, createActivityActors } from "../../../src/server/editor/activityActor.ts";
import { createEditorMessageHandler, type EditorMessage } from "../../../src/server/editor/messages.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

// B2: el tipo de actor sale del origen del commit, nunca de la firma visible.
test("actividad tipada por origen: persona del editor, agente del RPC, sistema y entradas previas", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-actor-"));
  const store = new DocStore(dir);
  try {
    await store.init();
    const a = await store.create("A", "blank");
    const b = await store.create("B", "blank");
    await store.activate(a);
    // Registrada antes de que nadie clasificara: honesta, `unknown`.
    await store.commit(a, { ...await store.get(a), name: "A0" }, { agent: "Nova", summary: "previo", nodeIds: [] });
    const legacyId = store.activity.at(-1)!.id;
    const hub = new EditorHub(store);
    const bridge: EditorBridge = { connected: () => false, request: async () => { throw new Error("sin editor"); } };
    const rpc = createRpc(store, bridge, new AttachmentStore(dir));
    const handle = createEditorMessageHandler({ hub, rpc, store, agents: {} as AgentRunner,
      launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"] });
    const sent: Record<string, unknown>[] = [];
    const ws = { send: (s: string) => sent.push(JSON.parse(s)) } as unknown as WebSocket;
    const actorOf = () => hub.activityActors.attach(store.activity.at(-1)!).actor;
    const page = (await store.get(a)).pages[0]!.id;

    // Persona local («Tú») creando una capa.
    await handle(ws, { type: "ops", ref: "1", docId: a, page, ops: [{ op: "insert", parent: null, node: { type: "frame", id: "f", width: 10, height: 10 } }] } as unknown as EditorMessage);
    assert.equal(sent.at(-1)?.ok, true, String(sent.at(-1)?.error));
    assert.equal(store.activity.at(-1)!.agent, "Tú");
    assert.equal(actorOf(), "human");

    // Persona remota con un nombre arbitrario que coincide con un agente: sigue siendo persona.
    const remote = Object.create(hub) as EditorHub;
    Object.defineProperty(remote, "humans", { value: { get: () => ({ name: "Claude · Diseñador" }) } });
    const handleRemote = createEditorMessageHandler({ hub: remote, rpc, store, agents: {} as AgentRunner,
      launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"] });
    await handleRemote(ws, { type: "ops", ref: "2", docId: a, page, ops: [{ op: "update", id: "f", props: { name: "Renombrado" } }] } as unknown as EditorMessage);
    assert.equal(sent.at(-1)?.ok, true, String(sent.at(-1)?.error));
    assert.equal(store.activity.at(-1)!.agent, "Persona: Claude · Diseñador");
    assert.equal(actorOf(), "human");

    // Deshacer desde el editor también es de la persona.
    (hub as unknown as { visibleDocument: () => string }).visibleDocument = () => a;
    await handle(ws, { type: "undo", docId: a } as unknown as EditorMessage);
    assert.equal(actorOf(), "human");

    // Un agente por el RPC que firma como persona o como «Tú» no se vuelve persona.
    for (const agent of ["Persona: Ana", "Tú", "Claude"]) {
      await rpc.batch({ docId: a, agent, ops: [{ op: "update", id: "f", props: { name: agent } }] });
      assert.equal(store.activity.at(-1)!.agent, agent);
      assert.equal(actorOf(), "agent", agent);
    }

    // Jav por su cuenta, sin contexto de persona.
    await store.commit(a, { ...await store.get(a), name: "Sistema" }, { agent: SYSTEM_SIGNATURE, summary: "reparar", nodeIds: [] });
    assert.equal(actorOf(), "system");

    // Otro documento: el actor viaja con su entrada.
    await rpc.batch({ docId: b, agent: "Codex", ops: [{ op: "insert", parent: null, node: { type: "rect", id: "r", width: 1, height: 1 } }] });
    const other = store.activity.at(-1)!;
    assert.equal(other.docId, b);
    assert.equal(actorOf(), "agent");

    // Historial de reconexión: cada entrada conserva su actor; la previa, `unknown`.
    const history = store.activity.map(e => hub.activityActors.attach(e));
    assert.equal(history.find(e => e.id === legacyId)?.actor, "unknown");
    assert.deepEqual(history.filter(e => e.docId === a && e.id !== legacyId).map(e => e.actor),
      ["human", "human", "human", "agent", "agent", "agent", "system"]);
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});

test("el contexto de persona no se filtra fuera de su trabajo ni a commits concurrentes", async () => {
  const listeners: ((entry: { id: number; agent: string }) => void)[] = [];
  const actors = createActivityActors({ on: (_e: "activity", l: (entry: { id: number; agent: string }) => void) => listeners.push(l) });
  const emit = (id: number, agent: string) => { for (const l of listeners) l({ id, agent }); };
  let release!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  const human = asHuman(async () => { await gate; emit(1, "Persona: Nova"); });
  emit(2, "Persona: Nova"); // concurrente, fuera del contexto
  release();
  await human;
  emit(3, SYSTEM_SIGNATURE);
  assert.equal(actors.attach({ id: 1, agent: "" }).actor, "human");
  assert.equal(actors.attach({ id: 2, agent: "" }).actor, "agent");
  assert.equal(actors.attach({ id: 3, agent: "" }).actor, "system");
  assert.equal(actors.attach({ id: 99, agent: "" }).actor, "unknown");
});
