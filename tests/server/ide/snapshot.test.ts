import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createDocLocks } from "../../../src/server/api/docLocks.ts";
import { createIdeBridge } from "../../../src/server/ide/bridge.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

test("snapshot IPC mantiene coherentes los bytes y revisión frente a commitIf fuera del candado", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-ide-snapshot-"));
  const store = new DocStore(dir);
  class Channel extends EventEmitter {
    send(message: unknown) { this.emit("sent", message); }
  }
  const channel = new Channel();
  let bridge: ReturnType<typeof createIdeBridge> | undefined;
  try {
    await store.init();
    const id = await store.create("Original", "blank");
    const original = await store.get(id);
    const revision = store.headRevision(id);
    bridge = createIdeBridge({ store, docId: id, exclusive: createDocLocks(), editors: () => 0, channel, shutdown: () => {} });
    const reply = new Promise<{ text: string; revision: string }>((resolve) => {
      channel.on("sent", (m: { t?: string; rid?: number; result: { text: string; revision: string } }) => {
        if (m.t === "reply" && m.rid === 1) resolve(m.result);
      });
    });
    channel.emit("message", { t: "snapshot", rid: 1 });
    await store.commitIf(id, original, { ...original, name: "CHECKPOINT-UNSAVED" }, { agent: "Tú", summary: "Deshacer encargo", nodeIds: [] });
    const snapshot = await reply;
    const name = JSON.parse(snapshot.text).name;
    if (snapshot.revision === revision) assert.equal(name, "Original");
    else {
      assert.equal(snapshot.revision, store.headRevision(id));
      assert.equal(name, "CHECKPOINT-UNSAVED");
    }
  } finally {
    bridge?.dispose();
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});
