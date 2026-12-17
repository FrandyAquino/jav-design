import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRpc } from "../../../src/server/api/rpc.ts";
import { DESIGN_CLI } from "../../../src/server/api/designContext.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";

test("adaptar desde el cliente local aplica solo las conexiones temporales de la selección", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "jav-adapt-"));
  const store = new DocStore(dir);
  t.after(async () => {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  });
  await store.init();
  await store.activate(await store.create("Componentes", "blank"));
  const rpc = createRpc(store, { connected: () => false, request: async () => null }, new AttachmentStore(dir));
  await rpc.batch!({
    ops: [
      {
        op: "insert",
        node: {
          id: "button",
          name: "Button",
          type: "frame",
          reusable: true,
          width: 100,
          height: 36,
          children: [{ id: "label", type: "text", text: "Guardar" }],
        },
      },
      {
        op: "insert",
        node: { id: "screen", type: "frame", width: 320, height: 80, children: [{ id: "save", type: "instance", ref: "button" }] },
      },
    ],
  });
  const get = rpc.getDesignContext!;
  const before = await store.get(store.active);
  const { contextId } = (await get({ id: "screen", capture: false })) as { contextId: string };
  const adapt = { contextId, bindings: [{ id: "button", mapping: { module: "./Button", export: "Button" } }] };
  await assert.rejects(get(adapt));
  const call = (bindings: unknown) => get({ contextId, bindings, [DESIGN_CLI]: true });
  await assert.rejects(call([{ id: "button", mapping: { module: "https://example.org", export: "Button" } }]));
  await assert.rejects(call([{ id: "not-in-scope", mapping: adapt.bindings[0]!.mapping }]));
  const generated = (await call(adapt.bindings)) as { code: { code: string } };
  assert.match(generated.code.code, /from "\.\/Button"/);
  assert.doesNotMatch(JSON.stringify(await get({ contextId, capture: false })), /RepoButton/);
  assert.equal(await store.get(store.active), before);
});
