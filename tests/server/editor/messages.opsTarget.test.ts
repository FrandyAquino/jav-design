import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { WebSocket } from "ws";
import type { AgentRunner } from "../../../src/server/agents/runner.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import type { EditorHub } from "../../../src/server/editor/hub.ts";
import { createEditorMessageHandler, type EditorMessage } from "../../../src/server/editor/messages.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

// Revisión de #15: los documentos en blanco comparten el id de página «page-1». Un lote retrasado de la ventana que
// mostraba A, sin documento, se resolvía contra el activo B. El documento es obligatorio y se compara.

test("ops sin documento, o de otro documento, no escriben en el activo", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-ops-target-"));
  const store = new DocStore(dir);
  try {
    await store.init();
    const a = await store.create("A", "blank");
    const b = await store.create("B", "blank");
    await store.activate(b);
    const page = (await store.get(a)).pages[0]!.id;
    assert.equal((await store.get(b)).pages[0]!.id, page);
    const bridge: EditorBridge = { connected: () => false, request: async () => { throw new Error("sin editor"); } };
    const rpc = createRpc(store, bridge, new AttachmentStore(dir));
    const handle = createEditorMessageHandler({ hub: {} as EditorHub, rpc, store, agents: {} as AgentRunner,
      launcher: {} as Parameters<typeof createEditorMessageHandler>[0]["launcher"] });
    const sent: Record<string, unknown>[] = [];
    const ws = { send: (s: string) => sent.push(JSON.parse(s)) } as unknown as WebSocket;
    const add = { op: "insert", parent: null, node: { type: "rect", id: "r", width: 10, height: 10 } };
    for (const extra of [{}, { docId: a }, { docId: 5 }]) {
      await handle(ws, { type: "ops", ref: "o", ops: [add], page, ...extra } as unknown as EditorMessage);
      assert.equal(sent.at(-1)?.ok, false, JSON.stringify(extra));
    }
    assert.equal((await store.get(b)).pages[0]!.children.length, 0);
    await handle(ws, { type: "ops", ref: "o", ops: [add], page, docId: b } as unknown as EditorMessage);
    assert.equal(sent.at(-1)?.ok, true, String(sent.at(-1)?.error));
    assert.equal((await store.get(b)).pages[0]!.children.length, 1);
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});
