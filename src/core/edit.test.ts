import assert from "node:assert/strict";
import { test } from "node:test";
import { CLIPBOARD_MARK, type ClipboardPayload, groupOps, pasteOps, reorderIndex, ungroupOps } from "./edit.ts";
import { applyOps } from "./ops.ts";
import { starterDocument } from "./starter.ts";
import { locate } from "./tree.ts";
import type { JavDocument } from "./types.ts";

function freeDoc(): JavDocument {
  return applyOps(starterDocument(), [
    { op: "insert", node: { id: "a", type: "rect", x: 100, y: 100, width: 50, height: 50 } },
    { op: "insert", node: { id: "b", type: "rect", x: 200, y: 100, width: 50, height: 50 } },
  ]).doc;
}

test("pegar en la raíz desplaza y regenera ids", () => {
  const doc = freeDoc();
  const payload = { kind: CLIPBOARD_MARK, nodes: [locate(doc, "a")!.node], bounds: {} } satisfies ClipboardPayload;
  const { doc: next, changed } = applyOps(doc, pasteOps(doc, payload, null));
  const copy = locate(next, changed[0])!.node;
  assert.notEqual(copy.id, "a");
  assert.equal(copy.x, 124);
});

test("pegar en auto-layout quita x/y", () => {
  const doc = freeDoc();
  const payload = { kind: CLIPBOARD_MARK, nodes: [locate(doc, "a")!.node], bounds: {} } satisfies ClipboardPayload;
  const { doc: next } = applyOps(doc, pasteOps(doc, payload, "stats"));
  const last = locate(next, "stats")!.node.children!.at(-1)!;
  assert.equal(last.x, undefined);
});

test("agrupar libre conserva posiciones visuales y desagrupar las restaura", () => {
  const doc = freeDoc();
  const bounds = { a: { x: 100, y: 100, w: 50, h: 50 }, b: { x: 200, y: 100, w: 50, h: 50 } };
  const grouped = applyOps(doc, groupOps(doc, ["a", "b"], bounds, false));
  const g = locate(grouped.doc, grouped.bindings.group)!.node;
  assert.deepEqual([g.x, g.y, g.width, g.height], [100, 100, 150, 50]);
  assert.deepEqual([locate(grouped.doc, "b")!.node.x, locate(grouped.doc, "b")!.node.y], [100, 0]);

  const back = applyOps(grouped.doc, ungroupOps(grouped.doc, g.id, {})).doc;
  assert.equal(locate(back, g.id), null);
  assert.deepEqual([locate(back, "b")!.node.x, locate(back, "b")!.node.y], [200, 100]);
});

test("auto-layout deduce dirección y gap", () => {
  const doc = freeDoc();
  const bounds = { a: { x: 100, y: 100, w: 50, h: 50 }, b: { x: 200, y: 100, w: 50, h: 50 } };
  const r = applyOps(doc, groupOps(doc, ["b", "a"], bounds, true));
  const g = locate(r.doc, r.bindings.group)!.node;
  assert.equal(g.layout, "horizontal");
  assert.equal(g.gap, 50);
  assert.deepEqual(g.children!.map((c) => c.id), ["a", "b"]);
  assert.equal(g.children![0].x, undefined);
});

test("agrupar exige el mismo padre", () => {
  const doc = freeDoc();
  assert.throws(() => groupOps(doc, ["a", "stats"], {}, false), /mismo padre/);
});

test("reorderIndex compensa al mover hacia abajo", () => {
  const sibs = [{ id: "x" }, { id: "y" }, { id: "z" }] as never;
  assert.equal(reorderIndex(sibs, "x", 3), 2);
  assert.equal(reorderIndex(sibs, "z", 0), 0);
});
