import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { duplicateOps } from "../../../src/editor/lib/smartDuplicate.ts";

const doc = applyOps(blankDocument("Duplicar"), [
  { op: "insert", parent: null, node: { id: "s1", type: "frame", x: 0, y: 0, width: 400, height: 300, children: [{ id: "a", type: "rect", x: 10, y: 10 }, { id: "b", type: "rect", x: 60, y: 10 }] } },
  { op: "insert", parent: null, node: { id: "s2", type: "frame", x: 480, y: 0, width: 400, height: 300, layout: "vertical", children: [{ id: "q", type: "rect" }, { id: "p", type: "rect" }] } },
] as Op[]).doc;
const boxes = () => new Map([["s1", { x: 0, y: 0, w: 400, h: 300 }], ["s2", { x: 480, y: 0, w: 400, h: 300 }]]);
const none = null;
const last = (copy: string, source: string, at = { x: -1, y: -1 }, repeat: { dx: number; dy: number } | null = null) => ({ pairs: new Map([[copy, source]]), at: new Map([[copy, at]]), repeat });

test("una pantalla se copia al hueco libre de su derecha", () => {
  assert.deepEqual(duplicateOps(doc, ["s1"], none, boxes).ops, [{ op: "duplicate", id: "s1", props: { x: 960, y: 0 } }]);
  assert.deepEqual(duplicateOps(doc, ["s1", "s2"], none, boxes).ops.map((op) => (op as { props: { x: number } }).props.x), [960, 1440]);
});

test("pantallas seguidas quedan juntas; si la copia se movió, se repite ese paso", () => {
  const at = (x: number) => applyOps(doc, [{ op: "insert", parent: null, node: { id: "s3", type: "frame", x, y: 0, width: 400, height: 300 } }]).doc;
  const next = (x: number) => (duplicateOps(at(x), ["s3"], last("s3", "s1", { x: 960, y: 0 }), () => new Map([...boxes(), ["s3", { x, y: 0, w: 400, h: 300 }]])).ops[0] as { props: { x: number } }).props.x;
  assert.equal(next(960), 1440);
  assert.equal(next(1000), 2000);
});

test("⌘D otra vez repite lo que se movió la copia; sin mover, en el flujo o con otra selección, en su sitio", () => {
  assert.deepEqual(duplicateOps(doc, ["b"], last("b", "a"), boxes).ops, [{ op: "duplicate", id: "b", props: { x: 110, y: 10 } }]);
  assert.deepEqual(duplicateOps(doc, ["a"], last("b", "a"), boxes).ops, [{ op: "duplicate", id: "a" }]);
  assert.deepEqual(duplicateOps(doc, ["p"], last("p", "q"), boxes).ops, [{ op: "duplicate", id: "p" }]);
  assert.deepEqual(duplicateOps(doc, ["a"], none, boxes).ops, [{ op: "duplicate", id: "a" }]);
});

test("un vecino que se va no cuenta como movimiento y unas coordenadas enormes no cuelgan la búsqueda", () => {
  const moved = applyOps(doc, [{ op: "delete", id: "s2" }, { op: "insert", parent: null, node: { id: "s3", type: "frame", x: 960, y: 0, width: 400, height: 300 } }] as Op[]).doc;
  const free = () => new Map([["s1", { x: 0, y: 0, w: 400, h: 300 }], ["s3", { x: 960, y: 0, w: 400, h: 300 }]]);
  assert.deepEqual(duplicateOps(moved, ["s3"], last("s3", "s1", { x: 960, y: 0 }), free), { ops: [{ op: "duplicate", id: "s3", props: { x: 1440, y: 0 } }], repeat: null });
  const huge = () => new Map([["s1", { x: 0, y: 0, w: 1.5e308, h: 300 }], ["s2", { x: 1e308, y: 0, w: 1e308, h: 300 }]]);
  assert.deepEqual(duplicateOps(doc, ["s1"], none, huge), { ops: [{ op: "duplicate", id: "s1" }], repeat: null });
});

test("mover solo el original no cuenta como paso, y una serie ya empezada continúa", () => {
  const at = { x: 60, y: 10 };
  assert.deepEqual(duplicateOps(doc, ["b"], last("b", "a", at), boxes), { ops: [{ op: "duplicate", id: "b" }], repeat: null });
  assert.deepEqual(duplicateOps(doc, ["b"], last("b", "a", at, { dx: 5, dy: 6 }), boxes), { ops: [{ op: "duplicate", id: "b", props: { x: 65, y: 16 } }], repeat: { dx: 5, dy: 6 } });
});
