import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { locate } from "../../../src/core/model/tree.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

/** Spec 030 · D11: slots por RPC (getState, batch con `parent: "inst/slot"`, guía). */

const at = (v: unknown, ...path: (string | number)[]): unknown =>
  path.reduce<unknown>((acc, k) => (acc as Record<string | number, unknown>)[k], v);

const bridge: EditorBridge = { connected: () => true, request: async () => ({ ok: true }) };

let dir = "";
let store: DocStore;
let rpc: ReturnType<typeof createRpc>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-rpc-slots-"));
  store = new DocStore(dir);
  await store.init();
  const id = await store.create("Slots", "blank");
  await store.activate(id);
  rpc = createRpc(store, bridge, new AttachmentStore(dir));
});

afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

/** «Tarjeta» con slots «Cuerpo» y «Acciones», «Fila» sin slots y una instancia de la tarjeta. */
async function seed() {
  await rpc.batch({
    ops: [
      {
        op: "insert",
        node: {
          type: "frame",
          id: "card",
          name: "Tarjeta",
          reusable: true,
          x: 0,
          y: 0,
          width: 320,
          height: 240,
          layout: "vertical",
          children: [
            { type: "text", id: "card-title", text: "Título" },
            { type: "frame", id: "card-body", name: "Cuerpo", width: "fill", height: 120, layout: "vertical", slot: { suggested: ["row"] } },
            { type: "frame", id: "card-actions", name: "Acciones", width: "fill", height: 40, layout: "horizontal", slot: {} },
          ],
        },
      },
      { op: "insert", node: { type: "frame", id: "row", name: "Fila", reusable: true, x: 0, y: 400, width: 200, height: 32 } },
      { op: "insert", node: { type: "instance", id: "c1", ref: "card", x: 400, y: 0 } },
    ],
  });
}

test("getState: components[].slots solo en componentes con slots", async () => {
  await seed();
  const comps = at(await rpc.getState({}), "components") as Record<string, unknown>[];
  const card = comps.find((c) => c.id === "card");
  const row = comps.find((c) => c.id === "row");
  assert.deepEqual(card?.slots, [
    { id: "card-body", name: "Cuerpo", suggested: ["row"] },
    { id: "card-actions", name: "Acciones", suggested: [] },
  ]);
  assert.ok(row && !("slots" in row), "un componente sin slots no lleva la clave");
});

test("getState sin slots: ningún componente lleva la clave slots", async () => {
  await rpc.batch({ ops: [{ op: "insert", node: { type: "frame", id: "btn", name: "Botón", reusable: true, width: 80, height: 32 } }] });
  const comps = at(await rpc.getState({}), "components") as Record<string, unknown>[];
  assert.equal(comps.length, 1);
  assert.ok(!("slots" in comps[0]));
});

test("batch con parent \"inst/slot\": el contenido es hijo real de la instancia con slotOf", async () => {
  await seed();
  await rpc.batch({
    ops: [
      { op: "insert", parent: "c1/card-body", node: { type: "instance", id: "fila-1", ref: "row" } },
      { op: "insert", parent: "c1/card-actions", node: { type: "text", id: "ok", text: "Aceptar" } },
      { op: "insert", parent: "c1/card-body", index: 0, node: { type: "text", id: "intro", text: "Intro" } },
    ],
  });
  const doc = await store.get();
  const inst = locate(doc, "c1")!.node;
  assert.deepEqual(
    inst.children?.map((k) => [k.id, k.slotOf]),
    [
      ["intro", "card-body"],
      ["fila-1", "card-body"],
      ["ok", "card-actions"],
    ],
  );
  // Se edita por su id real, como cualquier capa.
  await rpc.batch({ ops: [{ op: "update", id: "ok", props: { text: "Guardar" } }] });
  assert.equal(locate(await store.get(), "ok")?.node.text, "Guardar");
});

test("batch: hijos en el slot del componente se rechazan con el texto de D2", async () => {
  await seed();
  await assert.rejects(
    rpc.batch({ ops: [{ op: "insert", parent: "card-body", node: { type: "text", id: "x", text: "x" } }] }),
    /«Cuerpo» es un slot: déjalo vacío; su contenido lo pone cada instancia \(insert con parent "<idInstancia>\/card-body"\)/,
  );
});

test("getGuidelines(\"components\") explica los slots", async () => {
  const text = String(at(await rpc.guidelines({ topic: "components" }), "text"));
  assert.match(text, /\nSlots\n/);
  assert.match(text, /"parent":"card1\/card-body"/);
});
