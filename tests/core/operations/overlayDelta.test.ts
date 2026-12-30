import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { applyDocumentDelta, createDocumentDelta } from "../../../src/core/operations/documentDelta.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { mergeChildren, overlayDelta } from "../../../src/core/operations/overlayDelta.ts";

const base = (): JavDocument => {
  const doc = blankDocument("Prueba");
  doc.pages[0]!.children.push({ id: "caja", type: "frame", width: 400, height: 300, children: [{ id: "a", type: "text", text: "a" }] });
  return doc;
};
const page = (d: JavDocument) => d.pages[0]!.id;
const edit = (d: JavDocument, ops: Op[]) => applyOps(d, ops, { page: page(d) }).doc;
const delta = (d: JavDocument, ops: Op[]) => createDocumentDelta(d, edit(d, ops));
const insert = (id: string, parent?: string): Op => ({ op: "insert", ...(parent ? { parent } : {}), node: { id, type: "text", text: id } }) as Op;
const idsIn = (d: JavDocument) => d.pages[0]!.children.find((n) => n.id === "caja")!.children!.map((n) => n.id);

test("mergeChildren: suma lo de los dos, respeta el orden y lo que cada uno quita", () => {
  assert.deepEqual(mergeChildren(["a", "b"], ["a", "x", "b"], ["a", "b", "y"]), ["a", "x", "b", "y"]);
  assert.deepEqual(mergeChildren(["a", "b"], ["b"], ["a", "b", "y"]), ["b", "y"]);
  assert.deepEqual(mergeChildren([], ["x", "y"], ["y"]), ["x", "y"]);
  assert.deepEqual(mergeChildren(["a", "b"], ["b", "a"], ["a", "b", "c"]), ["b", "a", "c"]);
});

test("overlayDelta: dos borradores hermanos se ven a la vez, en un contenedor y en la página", () => {
  const doc = base();
  for (const parent of ["caja", undefined]) {
    const one = delta(doc, [insert("uno", parent)]);
    const two = delta(doc, [insert("dos", parent)]);
    const shown = applyDocumentDelta(doc, overlayDelta(doc, one, doc));
    const both = applyDocumentDelta(shown, overlayDelta(doc, two, shown));
    const ids = parent ? idsIn(both) : both.pages[0]!.children.map((n) => n.id);
    assert.ok(ids.includes("uno") && ids.includes("dos"), ids.join());
  }
});

test("overlayDelta: un borrador sigue valiendo cuando otro confirma en el mismo contenedor", () => {
  const doc = base();
  const draft = delta(doc, [insert("nuevo", "caja"), { op: "update", id: "a", props: { text: "A" } } as Op]);
  const later = edit(doc, [insert("ajeno", "caja")]);
  const shown = applyDocumentDelta(later, overlayDelta(doc, draft, later));
  assert.deepEqual(new Set(idsIn(shown)), new Set(["a", "nuevo", "ajeno"]));
  assert.equal(shown.pages[0]!.children.find((n) => n.id === "caja")!.children![0]!.text, "A");
});

test("overlayDelta: si su destino ya no existe, no se aplica", () => {
  const doc = base();
  const draft = delta(doc, [insert("nuevo", "caja")]);
  const without = edit(doc, [{ op: "delete", id: "caja" } as Op]);
  assert.throws(() => applyDocumentDelta(without, overlayDelta(doc, draft, without)));
});
