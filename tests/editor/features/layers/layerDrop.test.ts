import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import { locate } from "../../../../src/core/model/tree.ts";
import { applyOps } from "../../../../src/core/operations/ops.ts";
import { draggedLayers, layerRange, selectionAfterClick } from "../../../../src/editor/features/layers/layerTreeState.ts";
import { layerDropMoves } from "../../../../src/editor/features/layers/slotLayers.ts";
import { useEditor } from "../../../../src/editor/state/store.ts";
import { topLayers } from "../../../../src/editor/lib/doc.ts";

const sample = () => {
  const doc = blankDocument("Capas");
  doc.pages[0]!.children = [
    { id: "f", type: "frame", children: [{ id: "a", type: "rect" }, { id: "b", type: "rect" }, { id: "c", type: "rect" }] },
    { id: "g", type: "frame", children: [{ id: "d", type: "rect" }] },
  ];
  return doc;
};
const kids = (doc: ReturnType<typeof sample>, id: string) => locate(doc, id)!.node.children!.map((n) => n.id);

test("lo que va dentro de otra capa elegida no se mueve ni se duplica aparte", () => {
  assert.deepEqual(topLayers(sample(), ["f", "b", "d", "f/x"]), ["f", "d"]);
});

test("arrastrar una fila elegida lleva toda la selección, en el orden del documento", () => {
  const doc = sample();
  assert.deepEqual(draggedLayers(doc, "c", ["c", "a"]), ["a", "c"]);
  assert.deepEqual(draggedLayers(doc, "b", ["c", "a"]), ["b"]);
});

test("varias capas soltadas quedan juntas y en orden, dentro o entre hermanas", () => {
  const doc = sample();
  const after = applyOps(doc, layerDropMoves(doc, ["a", "c"], "d", "before")).doc;
  assert.deepEqual(kids(after, "g"), ["a", "c", "d"]);
  const inside = applyOps(doc, layerDropMoves(doc, ["a", "c"], "g", "inside")).doc;
  assert.deepEqual(kids(inside, "g"), ["d", "a", "c"]);
  const same = applyOps(doc, layerDropMoves(doc, ["a", "b"], "c", "after")).doc;
  assert.deepEqual(kids(same, "f"), ["c", "a", "b"]);
});

test("soltar un bloque junto a una de sus propias capas lo reúne sin alterar el orden", () => {
  const doc = sample();
  const run = (ids: string[], target: string, pos: "before" | "after") => { const moves = layerDropMoves(doc, ids, target, pos); return kids(moves.length ? applyOps(doc, moves).doc : doc, "f"); };
  assert.deepEqual(run(["a", "b"], "b", "after"), ["a", "b", "c"]);
  assert.deepEqual(run(["a", "c"], "c", "after"), ["b", "a", "c"]);
  assert.deepEqual(run(["a", "c"], "a", "before"), ["a", "c", "b"]);
  assert.deepEqual(layerDropMoves(doc, ["a", "b", "c"], "b", "after"), []);
});

test("clic, ⌘clic y Mayús+clic en Capas", () => {
  layerRange.visible = ["f", "a", "b", "c", "g"];
  let selection: string[] = [];
  const click = (id: string, how: "only" | "toggle" | "range") => (selection = selectionAfterClick(id, selection, how));
  assert.deepEqual(click("a", "only"), ["a"]);
  assert.deepEqual(click("c", "range"), ["a", "b", "c"]);
  assert.deepEqual(click("f", "range"), ["f", "a"], "el rango sale siempre de la misma fila");
  selection = ["b"];
  assert.deepEqual(click("g", "range"), ["b", "c", "g"], "si se eligió otra cosa en el lienzo, parte de ahí");
  click("a", "only");
  assert.deepEqual(click("g", "toggle"), ["a", "g"]);
  assert.deepEqual(click("a", "toggle"), ["g"]);
  click("g", "toggle");
  selection = [];
  assert.deepEqual(click("c", "range"), ["c"], "vaciar en el lienzo olvida la fila anterior aunque la selección sea igual");
});

test("un rango en Capas no mezcla una capa con lo que lleva dentro", () => {
  const doc = blankDocument("Rango");
  doc.pages[0]!.children = ["a", "b", "c"].map((id) => ({ id, type: "frame" as const, children: [{ id: `${id}1`, type: "rect" as const }, { id: `${id}2`, type: "rect" as const }] }));
  const before = useEditor.getState();
  useEditor.setState({ doc });
  try {
    layerRange.visible = ["a", "a1", "a2", "b", "b1", "b2", "c", "c1", "c2"];
    const range = (from: string, to: string) => selectionAfterClick(to, selectionAfterClick(from, [], "only"), "range");
    assert.deepEqual(range("a", "c"), ["a", "b", "c"]);
    assert.deepEqual(range("a1", "a2"), ["a1", "a2"]);
    assert.deepEqual(range("a", "a2"), ["a1", "a2"], "la fila pulsada siempre queda elegida");
    assert.deepEqual(range("a2", "b"), ["a2", "b"]);
  } finally { useEditor.setState(before, true); layerRange.anchor = null; }
});

test("arrastrar desde una hija de otra capa elegida lleva al padre, no a la hija suelta", () => {
  assert.deepEqual(draggedLayers(sample(), "a", ["f", "a", "g"]), ["f", "g"]);
});

test("un destino que no vale no mueve ninguna capa del bloque", () => {
  const doc = sample();
  doc.pages[0]!.children.push(
    { id: "comp", type: "frame", reusable: true, children: [{ id: "s1", type: "frame", slot: {}, children: [] }] },
    { id: "inst", type: "instance", ref: "comp", children: [{ id: "lost", type: "rect", slotOf: "ya-no-existe" }] },
  );
  assert.deepEqual(layerDropMoves(doc, ["a", "d"], "lost", "before"), []);
  assert.deepEqual(layerDropMoves(doc, ["f", "d"], "a", "before"), [], "ni dentro de una de las que se mueven");
});
