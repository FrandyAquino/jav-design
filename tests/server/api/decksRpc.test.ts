import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { createRpc } from "../../../src/server/api/rpc.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { READ_ONLY_MESSAGE } from "../../../src/server/api/guards.ts";

let dir: string, store: DocStore;
const bridge = { connected: () => true, request: async () => ({ ok: true }) };
const deck = { style: "noir", slides: [
  { template: "portada", title: "Decidir" }, { template: "seccion", title: "Contexto" },
  { template: "contenido", title: "Propuesta", bullets: ["Por confirmar"] }, { template: "cierre", title: "Siguiente paso" },
] };
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-decks-"));
  store = new DocStore(dir); await store.init(); await store.activate(await store.create("Deck", "blank"));
});
afterEach(async () => { await store.flush(); await rm(dir, { recursive: true, force: true }); });
test("RPC: destino explícito, ids únicos, firma, un commit y un undo para el deck completo", async () => {
  const rpc = createRpc(store, bridge, new AttachmentStore(dir));
  const docId = store.active, original = await store.get(docId), page = original.pages[0]!.id;
  const other = await store.create("Otro", "blank"); await store.activate(other);
  const activity = store.activity.length;
  const result = await rpc.createDeck!({ docId, page, x: 80, y: 20, deck, agent: "Nova · Diseñador" }) as { bindings: Record<string, string> };
  assert.equal(Object.keys(result.bindings).length, 4);
  assert.equal(new Set(Object.values(result.bindings)).size, 4);
  assert.equal(store.activity.length, activity + 1);
  assert.equal(store.activity.at(-1)!.agent, "Nova · Diseñador");
  assert.equal((await store.get(docId)).pages[0]!.children.length, original.pages[0]!.children.length + 4);
  assert.equal((await store.get(other)).pages[0]!.children.length, 0);
  assert.equal(store.undo(docId, "Tú"), true);
  assert.deepEqual((await store.get(docId)).pages, original.pages);
});
test("RPC: solo lectura, zona y documento del grupo se rechazan por batch sin efectos", async () => {
  const docId = store.active, page = (await store.get()).pages[0]!.id;
  const rpc = createRpc(store, bridge, new AttachmentStore(dir), {
    readOnlyOf: (agent) => agent.startsWith("Iris"),
    zoneOf: (agent) => agent.startsWith("Nova") ? { zoneId: "zona", name: "Zona reservada" } : null,
    groupDocOf: (agent) => agent.startsWith("Otro") ? "documento-distinto" : null,
  });
  const before = await store.get(), activity = store.activity.length;
  await assert.rejects(rpc.createDeck!({ docId, page, x: 0, y: 0, deck, agent: "Iris · Crítico" }), { message: READ_ONLY_MESSAGE });
  await assert.rejects(rpc.createDeck!({ docId, page, x: 0, y: 0, deck, agent: "Nova · Diseñador" }), /solo puede|zona|Zona/);
  await assert.rejects(rpc.createDeck!({ docId, page, x: 0, y: 0, deck, agent: "Otro" }), /documento/);
  assert.equal(await store.get(), before); assert.equal(store.activity.length, activity);
});
test("RPC: página equivocada o parámetros incompletos nunca producen commits parciales", async () => {
  const rpc = createRpc(store, bridge, new AttachmentStore(dir));
  const docId = store.active, page = (await store.get()).pages[0]!.id;
  const activity = store.activity.length;
  for (const input of [
    { page, x: 0, y: 0, deck }, { docId, x: 0, y: 0, deck }, { docId, page, deck },
    { docId, page: "inexistente", x: 0, y: 0, deck },
    { docId, page, x: 0, y: 0, deck: { ...deck, slides: [...deck.slides, { template: "otro", title: "No" }] } },
  ]) await assert.rejects(rpc.createDeck!(input));
  assert.equal(store.activity.length, activity);
});
