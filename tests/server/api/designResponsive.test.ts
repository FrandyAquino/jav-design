import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRpc } from "../../../src/server/api/rpc.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { handoffRoot } from "../../../src/editor/services/handoffCapture.ts";
import { walk } from "../../../src/core/model/tree.ts";
import type { JavNode } from "../../../src/core/model/types.ts";

test("el handoff de un frame anidado proyecta el ancho pedido como la captura (#36)", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "jav-design-resp-"));
  const store = new DocStore(dir);
  t.after(async () => {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  });
  await store.init();
  await store.activate(await store.create("Adaptable", "blank"));
  const rpc = createRpc(store, { connected: () => false, request: async () => null }, new AttachmentStore(dir));
  await rpc.batch!({
    ops: [
      {
        op: "insert",
        node: {
          id: "screen",
          type: "frame",
          width: 1280,
          height: 600,
          layout: "vertical",
          responsive: { enabled: true },
          children: [
            {
              id: "section",
              type: "frame",
              layout: "vertical",
              padding: 32,
              breakpoints: { mobile: { padding: 16 } },
              children: [{ id: "bar", type: "frame", width: 100, height: 24, breakpoints: { mobile: { height: 12 } } }],
            },
          ],
        },
      },
      { op: "insert", node: { id: "fixed", type: "frame", width: 320, height: 80, padding: 8 } },
    ],
  });
  const doc = await store.get(store.active);
  const pageId = store.activePage();
  const find = (root: JavNode, id: string) => {
    let hit: JavNode | undefined;
    walk([root], (n) => {
      if (n.id === id) hit = n;
    });
    return hit!;
  };
  type Context = { profile: string; layers: JavNode; code: { code: string } };
  for (const [width, padding, height, profile] of [
    [390, 16, 12, "mobile"],
    [1280, 32, 24, "desktop"],
  ] as const) {
    const projected = handoffRoot(doc, pageId, "section", width);
    assert.equal(find(projected, "section").padding, padding);
    assert.equal(find(projected, "bar").height, height);
    const ctx = (await rpc.getDesignContext!({ id: "section", capture: false, viewportWidth: width })) as Context;
    assert.equal(ctx.profile, profile);
    assert.equal(ctx.layers.padding, padding);
    assert.equal(find(ctx.layers, "bar").height, height);
    assert.match(ctx.code.code, padding === 16 ? /\bp-4\b/ : /\bp-8\b/);
    assert.doesNotMatch(ctx.code.code, padding === 16 ? /\bp-8\b/ : /\bp-4\b/);
  }
  // La raíz adaptable y los frames fijos conservan su comportamiento.
  const root = (await rpc.getDesignContext!({ id: "screen", capture: false, viewportWidth: 390 })) as Context;
  assert.equal(root.profile, "mobile");
  assert.equal(find(root.layers, "section").padding, 32);
  assert.deepEqual(find(root.layers, "section").breakpoints, { mobile: { padding: 16 } });
  const fixed = (await rpc.getDesignContext!({ id: "fixed", capture: false })) as Context;
  assert.equal(fixed.profile, "fixed");
  assert.equal(fixed.layers.padding, 8);
});
