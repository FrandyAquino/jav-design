import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { createRpc } from "../../../src/server/api/rpc.ts";
import { toolsFor } from "../../../src/core/agents/settings.ts";
import { PPTX_ABORT } from "../../../src/server/api/pptxRpc.ts";
const motion = {
  durationMs: 1000,
  fps: 10,
  tracks: [
    {
      nodeId: "child",
      property: "x",
      keyframes: [
        { timeMs: 0, value: 0, easing: "linear" },
        { timeMs: 1000, value: 100, easing: "linear" },
      ],
    },
  ],
};
test("Motion RPC: set/get, atomic CAS, read-only/zones/group, one undo and roundtrip", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-motion-"));
  const store = new DocStore(dir);
  await store.init();
  await store.activate(await store.create("Motion", "blank"));
  try {
    const rpc = createRpc(
      store,
      {
        connected: () => false,
        request: async () => {
          throw Error("no editor");
        },
      },
      new AttachmentStore(dir),
      {
        readOnlyOf: (a) => a.startsWith("Critic"),
        zoneOf: (a) =>
          a.startsWith("Zone") ? { zoneId: "other", name: "Other" } : null,
        groupDocOf: (a) => (a.startsWith("Group") ? "missing" : null),
      },
    );
    await rpc.batch!({
      ops: [
        {
          op: "insert",
          node: {
            id: "root",
            type: "frame",
            width: 320,
            height: 200,
            children: [{ id: "child", type: "rect", width: 20, height: 20 }],
          },
        },
        { op: "insert", node: { id: "other", type: "frame" } },
      ],
    });
    for (const agent of ["Critic", "Zone", "Group"])
      await assert.rejects(rpc.setMotion!({ id: "root", motion, agent }));
    const before = store.activity.length;
    await rpc.setMotion!({
      id: "root",
      motion,
      expected: "null",
      agent: "Nova",
    });
    assert.equal(store.activity.length, before + 1);
    assert.equal(store.activity.at(-1)!.agent, "Nova");
    assert.deepEqual(
      (
        (await rpc.getMotion!({ id: "root", agent: "Critic" })) as {
          motion: unknown;
        }
      ).motion,
      motion,
    );
    await assert.rejects(
      rpc.setMotion!({ id: "root", motion: null, expected: "null" }),
      /cambiaron/,
    );
    assert.ok(store.undo(store.active, "Tú"));
    assert.equal(
      ((await rpc.getMotion!({ id: "root" })) as { motion: unknown }).motion,
      null,
    );
    assert.ok(store.redo(store.active, "Tú"));
    await store.flush();
    const second = new DocStore(dir);
    await second.init();
    assert.deepEqual(
      (await second.get(store.active)).pages,
      (await store.get(store.active)).pages,
    );
    await second.flush();
    await assert.rejects(
      rpc.exportMotion!({ id: "root", format: "gif", agent: "Critic" }),
      /solo puede mirar/,
    );
    for (const agent of ["Zone", "Group"])
      await assert.rejects(
        rpc.exportMotion!({ id: "root", format: "gif", agent }),
      );
    await assert.rejects(
      rpc.exportMotion!({ id: "root", format: "gif" }),
      /no editor/,
    );
    assert.ok(
      toolsFor(
        { level: "read", export: false, remoteImages: false },
        "critic",
        false,
      ).includes("jav_get_motion"),
    );
    assert.ok(
      !toolsFor(
        { level: "design", export: false, remoteImages: false },
        "designer",
        false,
      ).includes("jav_export_motion"),
    );
    assert.ok(
      toolsFor(
        { level: "design", export: true, remoteImages: false },
        "designer",
        false,
      ).includes("jav_export_motion"),
    );
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});
test("Motion bridge: real RPC cancels revision/caller and next export works; rejects false container", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-motion-export-")),
    store = new DocStore(dir);
  await store.init();
  await store.activate(await store.create("Motion", "blank"));
  let requests = 0,
    pending: (() => void) | undefined;
  const bridge = {
    connected: () => true,
    request: async (
      _type: string,
      _p: Record<string, unknown>,
      _timeout?: number,
      signal?: AbortSignal,
    ) => {
      requests++;
      if (requests < 3)
        return new Promise((_, reject) => {
          pending = () => reject(signal?.reason);
          signal?.addEventListener("abort", pending, { once: true });
        });
      return {
        format: "gif",
        mimeType: "image/gif",
        width: 320,
        height: 200,
        durationMs: 1000,
        frames: 10,
        fps: 10,
        data: Buffer.from(requests === 3 ? "GIF89a" : "wrong").toString(
          "base64",
        ),
        warnings: [],
      };
    },
  };
  const rpc = createRpc(store, bridge, new AttachmentStore(dir));
  try {
    await rpc.batch!({
      ops: [
        {
          op: "insert",
          node: {
            id: "root",
            type: "frame",
            width: 320,
            height: 200,
            motion,
            children: [{ id: "child", type: "rect", width: 20, height: 20 }],
          },
        },
      ],
    });
    const first = rpc.exportMotion!({ id: "root", format: "gif" });
    while (!pending) await new Promise((r) => setImmediate(r));
    await rpc.batch!({ ops: [{ op: "update", id: "child", props: { x: 2 } }] });
    await assert.rejects(first, /cambiado/);
    pending = undefined;
    const c = new AbortController();
    const second = rpc.exportMotion!({
      id: "root",
      format: "gif",
      [PPTX_ABORT]: c.signal,
    });
    while (!pending) await new Promise((r) => setImmediate(r));
    c.abort();
    await assert.rejects(second, /cancelado/);
    assert.equal(
      (
        (await rpc.exportMotion!({ id: "root", format: "gif" })) as {
          format: string;
        }
      ).format,
      "gif",
    );
    await assert.rejects(
      rpc.exportMotion!({ id: "root", format: "gif" }),
      /contenedor/,
    );
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});
