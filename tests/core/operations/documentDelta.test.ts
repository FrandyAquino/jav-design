import assert from "node:assert/strict";
import { test } from "node:test";
import { applyDocumentDelta, createDocumentDelta, type DocumentDelta } from "../../../src/core/operations/documentDelta.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { blankDocument, starterDocument } from "../../../src/core/library/starter.ts";
import { cloneDocumentData } from "../../../src/core/model/clone.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";

const wire = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const info = (source: JavDocument, ops: Op[]) => wire(applyOps(source, ops).doc);

test("mover un frame o renombrar la página conserva arreglos de hijos sin omitir validación", () => {
  const before = blankDocument("Identidad de hijos");
  before.pages[0]!.children = [{ id: "frame", type: "frame", x: 0, width: 100, height: 100,
    children: [{ id: "one", type: "rect", width: 10, height: 10 }, { id: "two", type: "rect", width: 20, height: 20 }] }];
  const oldChildren = before.pages[0]!.children[0]!.children;
  for (const ops of [
    [{ op: "update", id: "frame", props: { x: 20 } }],
    [{ op: "renamePage", page: before.pages[0]!.id, name: "Renombrada" }],
  ] satisfies Op[][]) {
    const after = info(before, ops), applied = applyDocumentDelta(before, wire(createDocumentDelta(before, after)));
    assert.deepEqual(applied, after);
    assert.equal(applied.pages[0]!.children[0]!.children, oldChildren);
    if (ops[0]!.op === "renamePage") assert.equal(applied.pages[0]!.children, before.pages[0]!.children);
  }
  const changed = info(before, [{ op: "update", id: "one", props: { x: 5 } }]);
  const edited = applyDocumentDelta(before, wire(createDocumentDelta(before, changed)));
  assert.notEqual(edited.pages[0]!.children[0]!.children, oldChildren);
  assert.equal(edited.pages[0]!.children[0]!.children![1], oldChildren![1]);
  const reordered = cloneDocumentData(before);
  reordered.pages[0]!.children[0]!.children!.reverse();
  const moved = applyDocumentDelta(before, wire(createDocumentDelta(before, reordered)));
  assert.deepEqual(moved, reordered);
  assert.notEqual(moved.pages[0]!.children[0]!.children, oldChildren);
  assert.equal(before.pages[0]!.children[0]!.x, 0);
  assert.equal(oldChildren![0]!.id, "one");
});

test("coordinate/property changes avoid image payloads and preserve untouched renderer subtrees", () => {
  const before = blankDocument("Delta");
  before.pages[0]!.children = [
    { id: "image", type: "image", x: 0, src: `data:image/png;base64,${"A".repeat(100_000)}` },
    { id: "frame", type: "frame", children: [{ id: "text", type: "text", text: "Hello" }] },
  ];
  const after = info(before, [{ op: "update", id: "image", props: { x: 50 } }]);
  const delta = createDocumentDelta(before, after);
  assert.ok(JSON.stringify(delta).length < 400);
  assert.doesNotMatch(JSON.stringify(delta), /data:image/);
  const applied = applyDocumentDelta(before, wire(delta));
  assert.deepEqual(applied, after);
  assert.equal(applied.pages[0]!.children[1], before.pages[0]!.children[1]);
  assert.notEqual(applied.pages[0]!.children[0], before.pages[0]!.children[0]);
  assert.equal(before.pages[0]!.children[0]!.x, 0);
});

test("insert, move, reorder, delete, duplicate, repeat and reverse deltas reproduce exact documents", () => {
  let before = blankDocument("Structure");
  const batches: Op[][] = [
    [{ op: "insert", node: { id: "a", type: "frame", children: [{ id: "image", type: "image", src: "data:image/png;base64,AAAA" }] } },
      { op: "insert", node: { id: "b", type: "frame" } }],
    [{ op: "move", id: "image", parent: "b" }],
    [{ op: "move", id: "b", parent: null, index: 0 }],
    [{ op: "duplicate", id: "image", parent: "a" }],
    [{ op: "repeat", id: "image", parent: "a", items: [{ props: { x: 1 } }, { props: { x: 2 } }] }],
    [{ op: "delete", id: "b" }],
    [{ op: "replace", id: "a", node: { id: "replacement", type: "text", text: "Replaced" } }],
  ];
  for (const ops of batches) {
    const after = info(before, ops);
    assert.deepEqual(applyDocumentDelta(before, wire(createDocumentDelta(before, after))), after);
    assert.deepEqual(applyDocumentDelta(after, wire(createDocumentDelta(after, before))), before);
    before = after;
  }
});

test("nested overrides and variable changes preserve unrelated image values, null/removal semantics and metadata", () => {
  const before = blankDocument("Properties");
  before.variables.image = { type: "string", value: "data:image/png;base64,AAAA" };
  before.variables.tint = { type: "color", value: "#ffffff" };
  before.pages[0]!.children = [{ id: "instance", type: "instance", ref: "component", overrides: { image: { src: "data:image/png;base64,AAAA", x: 0 } } },
    { id: "component", type: "frame", reusable: true, children: [{ id: "image", type: "image" }] }];
  const after = cloneDocumentData(before);
  after.pages[0]!.children[0]!.overrides!.image!.x = 20;
  delete after.variables.tint;
  Object.defineProperty(after.variables, "toString", { value: { type: "string", value: "safe key" }, enumerable: true, configurable: true });
  after.name = "Renamed";
  after.meta.updatedAt = "2026-10-28T00:00:00.000Z";
  const delta = createDocumentDelta(before, after);
  assert.doesNotMatch(JSON.stringify(delta), /data:image/);
  assert.deepEqual(applyDocumentDelta(before, wire(delta)), after);
  assert.deepEqual(applyDocumentDelta(after, wire(createDocumentDelta(after, before))), before);
});

test("empty and real starter documents round-trip without normalized wire data leaking into the model", () => {
  for (const doc of [blankDocument("Empty"), wire(starterDocument())]) {
    const applied = applyDocumentDelta(doc, wire(createDocumentDelta(doc, doc)));
    assert.deepEqual(applied, doc);
    doc.pages[0]!.children.forEach((node, i) => assert.equal(applied.pages[0]!.children[i], node));
  }
});

test("malformed deltas cannot mutate source state or pollute prototypes", () => {
  const source = blankDocument("Invalid");
  source.pages[0]!.children = [{ id: "a", type: "frame", children: [{ id: "b", type: "rect" }] }];
  const saved = wire(source);
  const page = { id: source.pages[0]!.id, name: source.pages[0]!.name };
  const deltas: DocumentDelta[] = [
    { root: [{ path: ["__proto__", "polluted"], value: true }], nodes: [], removed: [] },
    { root: [{ path: ["pages"], value: [{ ...page, children: ["missing"] }] }], nodes: [], removed: [] },
    { root: [{ path: ["pages"], value: [{ ...page, children: ["a", "a"] }] }], nodes: [], removed: [] },
    { root: [{ path: ["pages"], value: [] }], nodes: [], removed: [] },
    { root: [], nodes: [{ id: "b", changes: [{ path: ["children"], value: ["a"] }] }], removed: [] },
    { root: [], nodes: [], removed: ["missing"] },
    { root: [], nodes: [{ id: "a", changes: [{ path: ["id"], value: "different" }] }], removed: [] },
    { root: [], nodes: [], removed: ["b"] },
    { root: [{ path: ["variables"], remove: true }], nodes: [], removed: [] },
    { root: [], nodes: [{ id: "a", changes: [{ path: ["type"], value: "invalid" }] }], removed: [] },
  ];
  for (const delta of deltas) {
    assert.throws(() => applyDocumentDelta(source, wire(delta)));
    assert.deepEqual(source, saved);
  }
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test("el fondo de una página viaja en el delta aunque nombre e hijos no cambien", () => {
  const before = blankDocument("Fondo");
  const after = info(before, [{ op: "updatePage", page: before.pages[0]!.id, props: { background: "#F4F3EF" } }]);
  const applied = applyDocumentDelta(before, wire(createDocumentDelta(before, after)));
  assert.equal(applied.pages[0]!.background, "#F4F3EF");
});

test("los ejes de tema viajan en la raíz del delta, ida y vuelta", () => {
  const before = blankDocument("Temas");
  delete before.themes;
  const after = wire({
    ...before,
    themes: [{ id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] }],
    variables: { ...before.variables, bg: { type: "color" as const, value: "#fff", axis: "modo", values: { oscuro: "#000" } } },
  });
  const forward = createDocumentDelta(before, after);
  assert.deepEqual(applyDocumentDelta(before, wire(forward)), after);
  const back = createDocumentDelta(after, before);
  const restored = applyDocumentDelta(after, wire(back));
  assert.deepEqual(restored, before);
  assert.ok(!("themes" in restored));
  const bad: DocumentDelta = { root: [{ path: ["themes"], value: { modo: 1 } }], nodes: [], removed: [] };
  assert.throws(() => applyDocumentDelta(before, bad), /documento incremental inválido/);
});

test("fuentes propias: el delta de raíz solo lleva la fuente que cambia, ida y vuelta", () => {
  const face = (weight: number, data: string) => ({ family: "Acme Sans", weight, style: "normal" as const, format: "woff2" as const, data });
  const base = blankDocument("Fuentes");
  const one = { ...base, fonts: { "f-000000000001": face(400, `d09GMg${"A".repeat(50_000)}`) } };
  const two = { ...one, fonts: { ...one.fonts, "f-000000000002": face(700, "d09GMgBB") } };
  const delta = createDocumentDelta(one, two);
  assert.deepEqual(delta.root, [{ path: ["fonts", "f-000000000002"], value: face(700, "d09GMgBB") }]);
  assert.ok(JSON.stringify(delta).length < 400, "no reenvía las demás fuentes");
  assert.deepEqual(applyDocumentDelta(one, wire(delta)), two);
  assert.deepEqual(applyDocumentDelta(two, wire(createDocumentDelta(two, one))), one);
  // Sin fuentes ↔ con fuentes.
  assert.deepEqual(applyDocumentDelta(base, wire(createDocumentDelta(base, one))), one);
  const back = applyDocumentDelta(one, wire(createDocumentDelta(one, base)));
  assert.deepEqual(back, base);
  assert.ok(!("fonts" in back));
});

test("una raíz con fonts que no es objeto se rechaza", () => {
  const base = blankDocument("Fuentes");
  for (const value of [[], "x", 1, null]) {
    const delta: DocumentDelta = { root: [{ path: ["fonts"], value }], nodes: [], removed: [] };
    assert.throws(() => applyDocumentDelta(base, delta), /documento incremental inválido/);
  }
});
