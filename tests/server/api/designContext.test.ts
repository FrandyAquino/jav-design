import { test } from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";

test("contexto: exige destino inequívoco y separa selección, captura y código", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "jav-context-"));
  const store = new DocStore(dir);
  t.after(async () => {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  });
  await store.init();
  await store.activate(await store.create("Prueba", "blank"));
  const view = {
    windowId: "uno",
    generation: 1,
    docId: store.active,
    pageId: store.activePage(),
    selection: [] as string[],
    home: false,
  };
  let windows = [view];
  let change = false;
  const bridge: EditorBridge = {
    connected: () => true,
    views: () => windows,
    request: async (_type, _p, _t, _s, windowId) => {
      assert.equal(windowId, "uno");
      if (change) view.generation++;
      throw Error("plazo de captura agotado");
    },
  };
  const rpc = createRpc(store, bridge, new AttachmentStore(dir), {
    isChatAgent: (a) => a === "Ana",
    editorContextOf: (a) => (a === "Ana" ? view : undefined),
  });
  await rpc.batch!({
    variables: {
      secret: { type: "color", value: "#abcdef" },
      primary: { type: "color", value: "#ff0000" },
      alias: { type: "color", value: "$primary" },
    },
    ops: [
      {
        op: "insert",
        node: {
          type: "frame",
          id: "f",
          name: "Ficha",
          width: 320,
          height: 80,
          fill: "$alias",
          children: [{ id: "txt", type: "text", text: "Hola" }],
        },
      },
      { op: "insert", node: { type: "frame", id: "otro", name: "PRIVADO", width: 400, height: 60 } },
    ],
  });
  const read = async (args: Record<string, unknown> = {}) =>
    (await rpc.getDesignContext!(args)) as {
      status: string;
      contextId: string;
      frameId: string;
      code?: { code: string };
      capture: { status: string };
      candidates?: { id: string }[];
      cursor?: string;
      part?: string;
      sha256?: string;
    };
  assert.equal((await read()).status, "selection_required");
  view.selection = ["txt"];
  assert.equal((await read()).candidates?.[0]?.id, "f");
  view.selection = ["f"];
  windows = [view, { ...view, windowId: "dos", selection: ["otro"] }];
  assert.equal((await read()).status, "ambiguous");
  const group = createRpc(store, bridge, new AttachmentStore(dir), {
    groupDocOf: () => store.active,
    zoneOf: () => ({ zoneId: "f", name: "Ficha" }),
    isChatAgent: () => true,
  });
  const scoped = (await group.getDesignContext!({ capture: false, agent: "Equipo" })) as { frameId: string };
  assert.equal(scoped.frameId, "f");
  await assert.rejects(group.getDesignContext!({ capture: false, id: "otro", agent: "Equipo" }), /fuera de la zona/);
  windows = [view];
  const r = await read();
  assert.equal(r.frameId, "f");
  assert.equal(r.capture.status, "unavailable");
  assert.match(r.code!.code, /Hola/);
  assert.match(JSON.stringify(r), /primary/);
  assert.doesNotMatch(JSON.stringify(r), /PRIVADO|secret|abcdef/);
  assert.equal((await read({ agent: "Ana", format: "react", capture: false })).code, undefined);
  await assert.rejects(read({ contextId: r.contextId, agent: "Ana" }), /contexto/i);
  assert.equal((await read({ contextId: r.contextId, check: true })).status, "current");
  change = true;
  await assert.rejects(read(), /cambi|obsoleto/i);
  await assert.rejects(read({ contextId: r.contextId, check: true }), /cambi|obsoleto/i);
  await assert.rejects(read({ id: "f", page: "otra" }), /página/);
  await assert.rejects(read({ id: "f", dir: "/tmp/privado" }));
  change = false;
  await rpc.batch!({ ops: [{ op: "update", id: "txt", props: { text: "🟡".repeat(20000) } }] });
  const page = await read({ id: "f", capture: false });
  view.generation++;
  assert.equal((await read({ contextId: page.contextId, check: true })).status, "current");
  assert.ok(page.cursor);
  assert.ok(Buffer.byteLength(JSON.stringify(page)) <= 65536);
  let assembled = page.part!;
  let cursor: string | undefined = page.cursor;
  while (cursor) {
    const chunk = await read({ contextId: page.contextId, cursor });
    assert.equal(chunk.sha256, page.sha256);
    assert.ok(Buffer.byteLength(JSON.stringify(chunk)) <= 65536);
    assert.ok(chunk.part && chunk.cursor !== cursor);
    assembled += chunk.part;
    cursor = chunk.cursor;
  }
  assert.equal(createHash("sha256").update(assembled).digest("hex"), page.sha256);
  assert.equal(JSON.parse(assembled).layers.children[0].text, "🟡".repeat(20000));
  await rpc.batch!({ ops: [{ op: "update", id: "txt", props: { text: "Otro" } }] });
  await assert.rejects(read({ contextId: page.contextId, check: true }), /cambi|obsoleto/i);
});

test("getState y getDesignContext comparten la selección visible y omiten ventanas en Inicio", async t => {
  const dir = await mkdtemp(join(tmpdir(),"jav-view-"));
  const store = new DocStore(dir);
  t.after(async () => { await store.flush(); await rm(dir,{recursive:true,force:true}); });
  await store.init();
  const id = store.active;
  const pageId = store.activePage();
  const view = {windowId:"a", docId:id, pageId, selection:["chosen"], generation:1, home:false};
  let windows = [view];
  const rpc = createRpc(store,{ connected:()=>true, views:()=>windows, request:async()=>null },new AttachmentStore(dir));
  await rpc.batch!({ops:[{op:"insert",node:{type:"frame",id:"chosen",width:130,height:100}}]});
  store.selection = ["old"];
  const state = async () => (await rpc.getState!({detail:"concise"}) as {selection:string[]}).selection;
  const context = async () => (await rpc.getDesignContext!({capture:false}) as {status:string}).status;
  assert.deepEqual(await state(), ["chosen"]);
  windows = [{...view,selection:["ya-no-existe"]}];
  assert.deepEqual(await state(), []);
  const home = {...view, home:true};
  windows = [home];
  assert.deepEqual(await state(), []);
  assert.equal(await context(), "selection_required");
  windows = [home, {...view,windowId:"b"}];
  assert.deepEqual(await state(), ["chosen"]);
  assert.equal(await context(), "ok");
  windows = [view, {...view,windowId:"b"}];
  assert.deepEqual(await state(), []);
  assert.equal(await context(), "ambiguous");
  windows = [];
  assert.deepEqual(await state(), []);
});
