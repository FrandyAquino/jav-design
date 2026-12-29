import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { WebSocket } from "ws";
import type { AgentRunner } from "../../../src/server/agents/runner.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { createDocLocks } from "../../../src/server/api/docLocks.ts";
import { createVersionsRpc } from "../../../src/server/api/versionsRpc.ts";
import { SYSTEM_SIGNATURE } from "../../../src/core/agents/signature.ts";
import { EditorHub } from "../../../src/server/editor/hub.ts";
import { asEditor, createActivityActors } from "../../../src/server/editor/activityActor.ts";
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
    const versions = createVersionsRpc({ store, exclusive: createDocLocks() });
    const handle = createEditorMessageHandler({ hub, rpc, store, versions, agents: {} as AgentRunner,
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

    // Restaurar una versión del historial desde el editor (otra vía de commit de la persona).
    await handle(ws, { type: "history:request", ref: "v", action: "create", id: a, name: "Punto" } as unknown as EditorMessage);
    const created = sent.at(-1) as { ok: boolean; version: { id: string }; view: { revision: string } };
    assert.equal(created.ok, true, JSON.stringify(created));
    const beforeRestore = store.activity.at(-1)!.id;
    await handle(ws, { type: "history:request", ref: "r", action: "restore", id: a, versionId: created.version.id, revision: created.view.revision } as unknown as EditorMessage);
    assert.equal((sent.at(-1) as { ok: boolean }).ok, true, JSON.stringify(sent.at(-1)));
    assert.ok(store.activity.at(-1)!.id > beforeRestore, "restaurar registra actividad");
    assert.equal(actorOf(), "human");

    // Por el RPC: firmar «Persona: …» no hace persona; «Tú» no se puede comprobar fuera del editor.
    for (const [agent, kind] of [["Persona: Ana", "agent"], ["Claude", "agent"], ["Tú", "unknown"]] as const) {
      await rpc.batch({ docId: a, agent, ops: [{ op: "update", id: "f", props: { name: agent } }] });
      assert.equal(store.activity.at(-1)!.agent, agent);
      assert.equal(actorOf(), kind, agent);
    }

    // Jav por su cuenta, sin contexto de persona.
    await store.commit(a, { ...await store.get(a), name: "Sistema" }, { agent: SYSTEM_SIGNATURE, summary: "reparar", nodeIds: [] });
    assert.equal(actorOf(), "system");

    // Otro documento: el actor viaja con su entrada.
    await rpc.batch({ docId: b, agent: "Codex", ops: [{ op: "insert", parent: null, node: { type: "rect", id: "r", width: 1, height: 1 } }] });
    const other = store.activity.at(-1)!;
    assert.equal(other.docId, b);
    assert.equal(actorOf(), "agent");

    // Línea de tiempo «Actividad de agentes» del documento activo: solo los commits de agentes, no los de personas.
    const journal = (hub as unknown as { journal: { snapshot(): { events: { kind: string; agent: string }[] } } }).journal.snapshot();
    assert.deepEqual(journal.events.filter(e => e.kind === "commit").map(e => e.agent), ["Agente", "Claude"]); // el diario no deja que un agente se presente como persona

    // Historial de reconexión: cada entrada conserva su actor; la previa, `unknown`.
    const history = store.activity.map(e => hub.activityActors.attach(e));
    assert.equal(history.find(e => e.id === legacyId)?.actor, "unknown");
    assert.deepEqual(history.filter(e => e.docId === a && e.id !== legacyId).map(e => e.actor),
      ["human", "human", "human", "human", "agent", "agent", "unknown", "system"]);
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});

test("el contexto del editor solo acredita sus propias firmas y no se filtra a trabajo concurrente", async () => {
  const listeners: ((entry: { id: number; agent: string }) => void)[] = [];
  const actors = createActivityActors({ on: (_e: "activity", l: (entry: { id: number; agent: string }) => void) => listeners.push(l) });
  const emit = (id: number, agent: string) => { for (const l of listeners) l({ id, agent }); };
  let release!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  let peer: string | undefined = "Nova";
  const editor = asEditor(() => peer, async () => {
    await gate;
    emit(1, "Persona: Nova");
    // Un agente lanzado desde un mensaje del editor hereda el contexto, pero firma con su nombre.
    emit(2, "Nova · Diseñador");
    emit(3, "Persona: Otra");
    emit(4, "Tú");
    peer = undefined;
    emit(5, "Persona: Nova");
  });
  emit(6, "Persona: Nova"); // concurrente, fuera del contexto
  release();
  await editor;
  emit(7, SYSTEM_SIGNATURE);
  emit(8, "Tú");
  const kinds = [1, 2, 3, 4, 5, 6, 7, 8, 99].map(id => actors.attach({ id, agent: "" }).actor);
  assert.deepEqual(kinds, ["human", "agent", "agent", "human", "agent", "agent", "system", "unknown", "unknown"]);
});
