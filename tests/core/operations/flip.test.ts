import assert from "node:assert/strict";
import { test } from "node:test";
import { flipOps } from "../../../src/core/operations/flip.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";

function freeDoc(): JavDocument {
  return applyOps(starterDocument(), [
    { op: "insert", node: { id: "a", type: "rect", x: 100, y: 100, width: 50, height: 50, rotation: 30 } },
    { op: "insert", node: { id: "b", type: "rect", x: 300, y: 120, width: 100, height: 40 } },
  ]).doc;
}

const bounds = { a: { x: 100, y: 100, w: 50, h: 50 }, b: { x: 300, y: 120, w: 100, h: 40 } };

test("una capa: alterna el volteo y cambia el signo de la rotación, sin moverse", () => {
  const doc = freeDoc();
  assert.deepEqual(flipOps(doc, ["a"], bounds, "x"), [{ op: "update", id: "a", props: { rotation: -30, flipX: true } }]);
  const once = applyOps(doc, flipOps(doc, ["a"], bounds, "x")).doc;
  const twice = applyOps(once, flipOps(once, ["a"], bounds, "x")).doc;
  assert.deepEqual([locate(twice, "a")!.node.rotation, locate(twice, "a")!.node.flipX], [30, undefined]);
  // Sin rotación solo se alterna el booleano (no se manda `rotation: null`).
  assert.deepEqual(flipOps(doc, ["b"], bounds, "y"), [{ op: "update", id: "b", props: { flipY: true } }]);
});

test("dos hermanas libres se reflejan respecto al centro común", () => {
  const doc = freeDoc();
  const ops = flipOps(doc, ["a", "b"], bounds, "x");
  // Caja común 100…400: a (100…150) pasa a 350…400 y b (300…400) a 100…200.
  assert.deepEqual(ops, [
    { op: "update", id: "a", props: { rotation: -30, flipX: true, x: 350 } },
    { op: "update", id: "b", props: { flipX: true, x: 100 } },
  ]);
  const vertical = flipOps(doc, ["a", "b"], bounds, "y");
  // Caja común 100…160: a (100…150) → 110…160; b (120…160) → 100…140.
  assert.deepEqual(vertical.map((o) => (o as { props: { y?: number } }).props.y), [110, 100]);
});

test("sin medida usa x/y/width/height numéricos (AABB de la caja girada)", () => {
  const doc = applyOps(starterDocument(), [
    { op: "insert", node: { id: "p", type: "rect", x: 0, y: 0, width: 100, height: 50, rotation: 90 } },
    { op: "insert", node: { id: "q", type: "rect", x: 200, y: 0, width: 50, height: 50 } },
  ]).doc;
  // p visual: 25…75 en x; q: 200…250. Común 25…250 → p a 200…250 (x = 0 + 175), q a 25…75.
  const ops = flipOps(doc, ["p", "q"], {}, "x");
  assert.deepEqual(ops.map((o) => (o as { props: { x?: number } }).props.x), [175, 25]);
});

test("auto layout + libre: la de auto layout se voltea en su sitio", () => {
  const doc = freeDoc();
  const ops = flipOps(doc, ["a", "stat-1"], bounds, "x");
  assert.deepEqual(ops, [
    { op: "update", id: "a", props: { rotation: -30, flipX: true } },
    { op: "update", id: "stat-1", props: { flipX: true } },
  ]);
});

test("hijo de instancia: update del override; con el componente volteado escribe el neutro", () => {
  const doc = starterDocument();
  const ops = flipOps(doc, ["cta/btn-label"], {}, "x");
  assert.deepEqual(ops, [{ op: "update", id: "cta/btn-label", props: { flipX: true } }]);
  const next = applyOps(doc, ops).doc;
  assert.equal(locate(next, "cta")!.node.overrides!["btn-label"]!.flipX, true);

  const flippedComp = applyOps(doc, [{ op: "update", id: "btn-label", props: { flipX: true, rotation: 20 } }]).doc;
  assert.deepEqual(flipOps(flippedComp, ["cta/btn-label"], {}, "x"), [
    { op: "update", id: "cta/btn-label", props: { rotation: -20, flipX: false } },
  ]);
});

test("bloqueadas fuera; nada que voltear → []", () => {
  const doc = applyOps(freeDoc(), [{ op: "update", id: "a", props: { locked: true } }]).doc;
  assert.deepEqual(flipOps(doc, ["a"], bounds, "x"), []);
  assert.deepEqual(flipOps(doc, ["a", "b"], bounds, "x"), [{ op: "update", id: "b", props: { flipX: true } }]);
  assert.deepEqual(flipOps(doc, [], bounds, "x"), []);
  assert.deepEqual(flipOps(doc, ["nope"], bounds, "x"), []);
  const lockedInst = applyOps(starterDocument(), [{ op: "update", id: "cta", props: { locked: true } }]).doc;
  assert.deepEqual(flipOps(lockedInst, ["cta/btn-label"], {}, "x"), []);
});

test("hermanas absolutas de un auto layout se reflejan como en un frame libre; las del flujo, en su sitio (spec 015)", () => {
  const doc = applyOps(starterDocument(), [
    { op: "insert", node: { id: "row", type: "frame", layout: "horizontal", width: 400, height: 100, children: [
      { id: "f", type: "rect", width: 40, height: 40 },
      { id: "p", type: "rect", absolute: true, x: 100, y: 10, width: 50, height: 50 },
      { id: "q", type: "rect", absolute: true, x: 300, y: 10, width: 100, height: 40 },
    ] } },
  ]).doc;
  const b = { p: { x: 100, y: 10, w: 50, h: 50 }, q: { x: 300, y: 10, w: 100, h: 40 }, f: { x: 0, y: 0, w: 40, h: 40 } };
  assert.deepEqual(flipOps(doc, ["p", "q"], b, "x"), [
    { op: "update", id: "p", props: { flipX: true, x: 350 } },
    { op: "update", id: "q", props: { flipX: true, x: 100 } },
  ]);
  // Una en flujo con una absoluta: no comparten grupo libre, cada una se voltea en su sitio.
  assert.deepEqual(flipOps(doc, ["f", "p"], b, "x"), [
    { op: "update", id: "f", props: { flipX: true } },
    { op: "update", id: "p", props: { flipX: true } },
  ]);
});
