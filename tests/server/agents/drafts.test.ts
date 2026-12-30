import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { applyDocumentDelta } from "../../../src/core/operations/documentDelta.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { createDraftPublisher, type DraftMessage } from "../../../src/server/agents/drafts.ts";

const doc = (): JavDocument => {
  const blank = blankDocument("Prueba");
  blank.pages[0]!.children.push({ id: "zona", type: "frame", width: 400, height: 300, children: [] });
  return blank;
};

function setup(fail = false) {
  const sent: DraftMessage[] = [];
  const before = doc();
  const drafts = createDraftPublisher({
    activeDoc: () => "d1", document: async () => before, connected: () => true, broadcast: (m) => sent.push(m),
    prepare: (d, batch) => { if (fail) throw new Error("fuera de zona"); return applyOps(d, batch.ops, { page: d.pages[0]!.id }).doc; },
  });
  return { sent, before, drafts };
}
const JSON_OPEN = '{"ops":[{"op":"insert","parent":"zona","node":{"type":"text","text":"Hola';

test("drafts: publica lo escrito como delta sobre el documento y lo retira al confirmar", async () => {
  const { sent, before, drafts } = setup();
  drafts.update("t1", "Nova · Diseñador", "toolu_1", JSON_OPEN);
  await wait(260);
  assert.equal(sent.length, 1);
  const shown = applyDocumentDelta(before, sent[0]!.delta!);
  assert.equal(shown.pages[0]!.children[0]!.children![0]!.text, "Hola");
  assert.equal(before.pages[0]!.children[0]!.children!.length, 0);
  drafts.committed("Otra · Diseñador", "d1");
  assert.equal(sent.length, 1);
  drafts.committed("Nova · Diseñador", "d1");
  assert.deepEqual(sent[1], { type: "agent:draft", threadId: "t1", docId: "d1", delta: null, settled: true });
  drafts.end("t1");
  assert.equal(sent.length, 2);
});

test("drafts: agrupa trozos seguidos y un lote que no vale no publica nada", async () => {
  const good = setup();
  for (let i = 0; i < 20; i++) good.drafts.update("t1", "Nova", "a", JSON_OPEN + "a".repeat(i));
  await wait(260);
  assert.equal(good.sent.length, 1);
  good.drafts.clear();
  const bad = setup(true);
  bad.drafts.update("t1", "Nova", "a", JSON_OPEN);
  await wait(260);
  bad.drafts.end("t1");
  assert.deepEqual(bad.sent, []);
});

test("drafts: el borrador es del documento donde empezó; al abrir otro se retira y no reaparece allí", async () => {
  const sent: DraftMessage[] = [];
  let active = "d1";
  const read: string[] = [];
  const drafts = createDraftPublisher({
    activeDoc: () => active, document: async (id) => { read.push(id); return doc(); }, connected: () => true, broadcast: (m) => sent.push(m),
    prepare: (d, batch) => applyOps(d, batch.ops, { page: d.pages[0]!.id }).doc,
  });
  drafts.update("t1", "Nova", "a", JSON_OPEN);
  await wait(260);
  active = "d2";
  drafts.update("t1", "Nova", "a", JSON_OPEN + " a todos");
  await wait(400);
  assert.deepEqual(sent.map((m) => [m.docId, m.delta === null]), [["d1", false], ["d1", true]]);
  assert.deepEqual(new Set(read), new Set(["d1"]));
  drafts.clear();
});

test("drafts: con el encargo hecho en otro documento, no aparece en el que se abrió después", async () => {
  const { sent, drafts } = setup();
  drafts.update("t1", "Nova", "a", JSON_OPEN, { docId: "otro" });
  await wait(260);
  drafts.end("t1");
  assert.deepEqual(sent, []);
});

test("drafts: si resulta ser para otro documento, retira lo ya enseñado", async () => {
  const { sent, drafts } = setup();
  drafts.update("t1", "Nova", "a", JSON_OPEN);
  await wait(260);
  assert.ok(sent[0]!.delta);
  drafts.update("t1", "Nova", "a", JSON_OPEN + '"}}],"docId":"d2"}');
  await wait(260);
  assert.deepEqual(sent.slice(1), [{ type: "agent:draft", threadId: "t1", docId: "d1", delta: null }]);
});

test("drafts: dos hilos con la misma referencia de llamada no comparten ids", async () => {
  const { sent, before, drafts } = setup();
  drafts.update("hilo1", "Nova", "api0~0", JSON_OPEN);
  drafts.update("hilo2", "Lía", "api0~0", JSON_OPEN);
  await wait(300);
  const ids = sent.map((m) => applyDocumentDelta(before, m.delta!).pages[0]!.children[0]!.children![0]!.id);
  assert.equal(new Set(ids).size, 2);
  drafts.clear();
});

test("drafts: duplicar una imagen no lleva su recurso al borrador", async () => {
  const { sent, before, drafts } = setup();
  before.pages[0]!.children.push({ id: "foto", type: "image", src: "attachment:x.png", width: 10, height: 10 }, { id: "caja", type: "frame", width: 10, height: 10, children: [{ id: "f2", type: "rect", width: 5, height: 5, fill: { type: "image", src: "attachment:y.png" } as never }] });
  drafts.update("t1", "Nova", "a", '{"ops":[{"op":"duplicate","id":"foto"},{"op":"duplicate","id":"caja"}]}');
  await wait(260);
  assert.equal(sent.length, 1);
  assert.ok(!JSON.stringify(sent[0]).includes("attachment:"), JSON.stringify(sent[0]));
  assert.equal(applyDocumentDelta(before, sent[0]!.delta!).pages[0]!.children.length, 5);
  drafts.clear();
});

test("drafts: al pasarse de tamaño retira lo enseñado, y una instancia con imagen remota espera al lote", async () => {
  const big = setup();
  big.drafts.update("t1", "Nova", "a", JSON_OPEN);
  await wait(260);
  big.drafts.update("t1", "Nova", "a", JSON_OPEN + "a".repeat(600_001));
  assert.equal(big.sent.at(-1)!.delta, null);
  const { sent, before, drafts } = setup();
  const card = (id: string, src: string) => ({ id, type: "frame" as const, reusable: true, width: 10, height: 10, children: [{ id: `${id}-img`, type: "image" as const, src, width: 5, height: 5 }] });
  before.pages[0]!.children.push(card("remota", "https://example.com/a.png"), card("local", "attachment:a.png"));
  drafts.update("t1", "Nova", "a", '{"ops":[{"op":"insert","node":{"type":"instance","ref":"remota"}}]}');
  await wait(260);
  assert.equal(sent.length, 0);
  drafts.update("t2", "Nova", "b", '{"ops":[{"op":"insert","node":{"type":"instance","ref":"local"}}]}');
  await wait(260);
  assert.equal(sent.length, 1);
  drafts.clear();
});
