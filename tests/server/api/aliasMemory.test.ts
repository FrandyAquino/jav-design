import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAliasMemory } from "../../../src/server/api/aliasMemory.ts";
import { createRpc } from "../../../src/server/api/rpc.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

test("un agente del chat puede usar en un lote el alias de otro anterior", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "jav-alias-"));
  const store = new DocStore(dir);
  await store.init();
  const docId = await store.create("Alias", "blank");
  await store.activate(docId);
  t.after(async () => { await store.flush(); await rm(dir, { recursive: true, force: true }); });
  const attachments = new AttachmentStore(dir);
  await attachments.init();
  const owners: Record<string, string> = { Milo: "hilo-1", "Lía": "hilo-2" };
  const rpc = createRpc(store, { connected: () => false, request: async () => null }, attachments, { chatOwnerOf: (a) => owners[a] ?? null });
  const batch = (agent: string, ops: object[], chat = true) => rpc.batch!({ docId, agent, ops, ...(chat ? { chat } : {}) }) as Promise<{ bindings: Record<string, string> }>;
  const frame = (as: string, extra = {}) => ({ op: "insert", as, node: { type: "frame", width: 100, height: 100 }, ...extra });

  const { bindings } = await batch("Milo", [frame("hero")]);
  await batch("Milo", [{ op: "insert", parent: "@hero", node: { type: "text", text: "Dentro" } }]);
  const hero = (await store.get(docId)).pages[0]!.children.find((n) => n.id === bindings.hero)!;
  assert.equal(hero.children?.[0]?.text, "Dentro");

  // De otro agente, de un cliente externo o de una capa que ya no existe: sigue fallando.
  await assert.rejects(batch("Lía", [{ op: "update", id: "@hero", props: { x: 1 } }]), /no definido/);
  await batch("Externo", [frame("card")]);
  await assert.rejects(batch("Externo", [{ op: "update", id: "@card", props: { x: 1 } }]), /no definido/);
  // Usar antes de tiempo un alias propio del lote no cae en la capa antigua del mismo nombre.
  await assert.rejects(batch("Milo", [{ op: "update", id: "@hero", props: { x: 9 } }, frame("hero")]), /no definido/);
  // Un cliente externo con la misma firma, u otra conversación con el mismo nombre, tampoco lo heredan.
  await assert.rejects(batch("Milo", [{ op: "update", id: "@hero", props: { x: 1 } }], false), /no definido/);
  owners.Milo = "hilo-3";
  await assert.rejects(batch("Milo", [{ op: "update", id: "@hero", props: { x: 1 } }]), /no definido/);
  owners.Milo = "hilo-1";

  // Una página creada en un lote anterior también vale como destino.
  await batch("Milo", [{ op: "addPage", name: "Landing", as: "landing" }]);
  await batch("Milo", [frame("portada", { page: "@landing" })]);
  assert.equal((await store.get(docId)).pages.find((p) => p.name === "Landing")!.children.length, 1);
  await assert.rejects(batch("Lía", [frame("otra", { page: "@landing" })]), /no existe/);

  // `duplicate` vuelve a definir los alias de los hijos: usarlos antes de tiempo no edita la copia anterior.
  await batch("Milo", [{ op: "insert", as: "base", node: { type: "frame", width: 10, height: 10, children: [{ type: "text", name: "heading", text: "Uno" }] } }]);
  const copy = { op: "duplicate", id: "@base", as: "card", overrides: { heading: { text: "Dos" } } };
  await batch("Milo", [copy]);
  await batch("Milo", [{ op: "update", id: "@card.heading", props: { text: "Tres" } }]);
  await assert.rejects(batch("Milo", [{ op: "update", id: "@card.heading", props: { text: "Mal" } }, copy]), /no definido/);

  // Redefinir `card` sin ese hijo olvida `card.heading`: ya no hay copia nueva a la que apunte.
  await batch("Milo", [frame("card")]);
  await assert.rejects(batch("Milo", [{ op: "update", id: "@card.heading", props: { text: "Mal" } }]), /no definido/);
  // La página del lote también admite el alias.
  await rpc.batch!({ docId, agent: "Milo", chat: true, page: "@landing", ops: [frame("cabecera")] });
  assert.equal((await store.get(docId)).pages.find((p) => p.name === "Landing")!.children.length, 2);

  // Si el lote vuelve a definir ese alias, la cabecera no cae en la página antigua.
  await assert.rejects(rpc.batch!({ docId, agent: "Milo", chat: true, page: "@landing", ops: [{ op: "addPage", name: "Nueva", as: "landing" }, frame("x")] }), /no existe/);
  // Duplicar y redefinir en el mismo lote tampoco deja los hijos de la primera copia.
  await batch("Milo", [{ ...copy, as: "ficha" }, frame("ficha")]);
  await assert.rejects(batch("Milo", [{ op: "update", id: "@ficha.heading", props: { text: "Mal" } }]), /no definido/);

  // Ni un hijo definido a mano en este lote sobrevive a que se redefina el padre que venía de otro.
  await batch("Milo", [{ ...copy, as: "tarjeta" }]);
  await assert.rejects(batch("Milo", [frame("tarjeta.heading"), frame("tarjeta"), { op: "update", id: "@tarjeta.heading", props: { x: 9 } }]), /no definido/);

  await batch("Milo", [{ op: "delete", id: "@hero" }]);
  await assert.rejects(batch("Milo", [{ op: "update", id: "@hero", props: { x: 1 } }]), /no definido/);
});

test("la memoria de alias está acotada y conserva los últimos", () => {
  const memory = createAliasMemory();
  memory.remember("d", "a", Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`a${i}`, `id${i}`])));
  const { earlier } = memory.of("d", "a");
  assert.equal(Object.keys(earlier!).length, 400);
  assert.equal(earlier!.a499, "id499");
  for (let i = 0; i < 70; i++) memory.remember("d", `x${i}`, { z: "1" });
  assert.deepEqual(memory.of("d", "a"), {});
  assert.deepEqual(memory.of("otro", "x69"), {});
});
