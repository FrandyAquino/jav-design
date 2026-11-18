import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { WebSocket } from "ws";
import { createDocLocks } from "../../../src/server/api/docLocks.ts";
import { createVersionsRpc } from "../../../src/server/api/versionsRpc.ts";
import { createEditorMessageHandler, type EditorMessage } from "../../../src/server/editor/messages.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

test("historial por WS conserva la firma y rechaza restauraciones obsoletas", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-history-ws-"));
  const store = new DocStore(dir);
  try {
    await store.init();
    const id = await store.create("Antes", "blank");
    const versions = createVersionsRpc({ store, exclusive: createDocLocks() });
    type Deps = Parameters<typeof createEditorMessageHandler>[0];
    const handle = createEditorMessageHandler({ store, versions, hub: {} as Deps["hub"], rpc: {} as Deps["rpc"], agents: {} as Deps["agents"], launcher: {} as Deps["launcher"] });
    const replies: Record<string, unknown>[] = [];
    const ws = { send: (text: string) => replies.push(JSON.parse(text) as Record<string, unknown>) } as unknown as WebSocket;
    await handle(ws, { type: "history:request", ref: "create", action: "create", id, name: "Primera", agent: "Impostor", docId: "otro" } as unknown as EditorMessage);
    assert.equal(replies[0].type, "history:result");
    assert.equal(replies[0].ref, "create");
    assert.equal(replies[0].ok, true);
    const version = replies[0].version as { id: string; agent: string };
    assert.equal(version.agent, "Tú");
    const revision = (replies[0].view as { revision: string }).revision;
    await store.commit(id, { ...await store.get(id), name: "Después" }, { agent: "Tú", summary: "Cambiar", nodeIds: [] });
    await handle(ws, { type: "history:request", ref: "restore", action: "restore", id, versionId: version.id, revision });
    assert.equal(replies[1].ok, false);
    assert.equal((await store.get(id)).name, "Después");
    assert.equal((await store.historyView(id)).versions.length, 1);
    await handle(ws, { type: "history:request", ref: "snapshot", action: "snapshot", id, versionId: version.id });
    assert.equal(replies[2].ok, true);
    assert.equal((replies[2].snapshot as { doc: { name: string } }).doc.name, "Antes");
    assert.equal((await store.get(id)).name, "Después");
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});
