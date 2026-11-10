import assert from "node:assert/strict";
import { test } from "node:test";
import { createGuards, READ_ONLY_MESSAGE } from "../../../src/server/api/guards.ts";

const store = { get: async (id: string) => ({ name: id === "grupo" ? "Grupo" : id }) } as unknown as Parameters<typeof createGuards>[0];

test("sin fuentes, ninguna firma tiene zona, documento de grupo ni solo lectura", async () => {
  const g = createGuards(store);
  assert.equal(g.zoneFor("Nova · Diseñador", "doc"), null);
  assert.equal(g.groupDocFor("Nova · Diseñador"), null);
  g.refuseReadOnly({ agent: "Iris · Crítico" });
  await g.assertGroupDoc("Nova · Diseñador", "otro");
  g.refuseDocuments("Nova · Diseñador");
  g.refuseHistory("Nova · Diseñador", "doc");
});

test("una variante Unicode de la firma no esquiva solo lectura, grupo ni zona", async () => {
  const g = createGuards(store, {
    readOnlyOf: (a) => a === "Iris · Crítico",
    groupDocOf: (a) => (a === "Nova · Diseñador" ? "grupo" : null),
    zoneOf: (a, doc) => (a === "Nova · Diseñador" && doc === "grupo" ? { zoneId: "z1", name: "Nova · Cabecera" } : null),
  });
  assert.throws(() => g.refuseReadOnly({ agent: "Ir\u200Bis · Crítico" }), { message: READ_ONLY_MESSAGE });
  await assert.rejects(g.assertGroupDoc("No\u200Bva · Diseñador", "otro"), /solo puede trabajar en «Grupo»/);
  await g.assertGroupDoc("No\u200Bva · Diseñador", "grupo");
  assert.deepEqual(g.zoneFor("No\u0000va · Diseñador", "grupo"), { zoneId: "z1", name: "Nova · Cabecera" });
  assert.throws(() => g.refuseDocuments("No\u200Bva · Diseñador"), /no puede abrir, crear ni importar/);
  assert.throws(() => g.refuseHistory("No\u200Bva · Diseñador", "grupo"));
  g.refuseReadOnly({ agent: "Lumen · Diseñador" });
});
