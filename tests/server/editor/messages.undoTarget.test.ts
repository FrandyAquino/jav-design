import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { WebSocket } from "ws";
import type { AgentRunner } from "../../../src/server/agents/runner.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { EditorHub } from "../../../src/server/editor/hub.ts";
import { createEditorMessageHandler, type EditorMessage } from "../../../src/server/editor/messages.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

// Issue #23: Deshacer/Rehacer van al documento que ve ese socket, nunca al activo global de otra ventana.

function socket() {
  const sent: Record<string, unknown>[] = [];
  const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, send: (s: string) => sent.push(JSON.parse(s)) } as unknown as WebSocket;
  return { ws, sent };
}

test("un deshacer retrasado de la ventana que veía A no toca el historial de B", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-undo-target-"));
  const store = new DocStore(dir);
  try {
    await store.init();
    const a = await store.create("A", "blank");
    const b = await store.create("B", "blank");
    await store.activate(b);
    await store.commit(b, { ...await store.get(b), name: "B editado" }, { agent: "Tú", summary: "Renombrar", nodeIds: [] });
    await store.activate(a);
    const bridge: EditorBridge = { connected: () => false, request: async () => { throw new Error("sin editor"); } };
    const rpc = createRpc(store, bridge, new AttachmentStore(dir));
    const hub = new EditorHub(store, async () => []);
    const handle = createEditorMessageHandler({ hub, rpc, store, agents: {} as AgentRunner,
      launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"] });
    const first = socket(), second = socket();
    hub.add(first.ws); hub.add(second.ws);
    await hub.sendDoc(first.ws);
    assert.equal(first.sent.at(-1)?.id, a);

    // La segunda ventana abre B; la primera aún no recibió el snapshot de B.
    await handle(second.ws, { type: "open", id: b });
    assert.equal(store.active, b);
    await assert.rejects(handle(first.ws, { type: "undo", docId: a } as EditorMessage), /Cambió el documento/);
    await assert.rejects(handle(first.ws, { type: "undo" } as EditorMessage), /Cambió el documento/);
    assert.equal((await store.get(b)).name, "B editado");
    await assert.rejects(handle(first.ws, { type: "redo", docId: a } as EditorMessage), /Cambió el documento/);

    // En cuanto recibe B, deshacer y rehacer siguen funcionando.
    await hub.sendDoc(first.ws);
    assert.equal(first.sent.at(-1)?.id, b);
    assert.deepEqual(await handle(first.ws, { type: "undo", docId: b } as EditorMessage), { undone: true });
    assert.equal((await store.get(b)).name, "B");
    assert.deepEqual(await handle(first.ws, { type: "redo", docId: b } as EditorMessage), { redone: true });
    assert.equal((await store.get(b)).name, "B editado");
    // Un docId que no es el visible también se rechaza.
    await assert.rejects(handle(first.ws, { type: "undo", docId: a } as EditorMessage), /Cambió el documento/);
    assert.equal((await store.get(b)).name, "B editado");
    hub.remove(first.ws); hub.remove(second.ws);
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});
