import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";

type View = { windowId: string; generation: number; docId: string; pageId: string; selection: string[]; home: boolean };

/** #39: `jav_screenshot` sin argumentos captura la misma página que anuncia `jav_get_state`. */
test("captura implícita: misma página que getState con una, dos o varias ventanas", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "jav-implicit-page-"));
  const store = new DocStore(dir);
  t.after(async () => { await store.flush(); await rm(dir, { recursive: true, force: true }); });
  await store.init();
  await store.activate(await store.create("Prueba", "blank"));
  let windows: View[] = [];
  const requested: string[] = [];
  const bridge: EditorBridge = {
    connected: () => true,
    views: () => windows,
    request: async (_type, payload) => {
      requested.push((payload as { page: string }).page);
      return { data: "", width: 1, height: 1 };
    },
  };
  const rpc = createRpc(store, bridge, new AttachmentStore(dir));
  const docId = store.active;
  await rpc.batch!({ ops: [{ op: "addPage", name: "B" }] });
  const [a, b] = (await store.get(docId)).pages;
  await rpc.batch!({ ops: [
    { op: "insert", page: a!.id, node: { type: "frame", id: "fa", width: 10, height: 10 } },
    { op: "insert", page: b!.id, node: { type: "frame", id: "fb", width: 10, height: 10 } },
  ] });
  await store.setActivePage(docId, b!.id);
  const view = (windowId: string, pageId: string, selection: string[]): View => ({ windowId, generation: 1, docId, pageId, selection, home: false });
  const announced = async () => ((await rpc.getState!({ detail: "concise" })) as { activePage: { id: string } }).activePage.id;
  const shot = async (p: Record<string, unknown> = {}) => ((await rpc.screenshot!(p)) as { page: { id: string } }).page.id;

  // A con selección y B como última página navegada: getState anuncia A y la captura implícita también.
  windows = [view("uno", a!.id, ["fa"]), view("dos", b!.id, [])];
  assert.equal(await announced(), a!.id);
  assert.equal(await shot(), a!.id);
  assert.equal(requested.at(-1), a!.id);

  // `page` explícita e `id` conservan su comportamiento.
  assert.equal(await shot({ page: b!.id }), b!.id);
  assert.equal(await shot({ id: "fb" }), b!.id);

  // Una sola ventana sin selección: la página activa del almacén, igual que antes.
  windows = [view("uno", b!.id, [])];
  assert.equal(await announced(), b!.id);
  assert.equal(await shot(), b!.id);

  // Dos selecciones en la misma página no son ambiguas: la captura sigue a lo que anuncia getState.
  windows = [view("uno", a!.id, ["fa"]), view("dos", a!.id, ["fa"])];
  assert.equal(await shot(), await announced());

  // Selecciones en páginas distintas: se pide `page` en lugar de elegir una y no se pide nada al puente.
  windows = [view("uno", a!.id, ["fa"]), view("dos", b!.id, ["fb"])];
  const before = requested.length;
  await assert.rejects(shot(), /indica `page`/);
  assert.equal(requested.length, before);
  assert.equal(await shot({ page: a!.id }), a!.id);
});
