import assert from "node:assert/strict";
import { test } from "node:test";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { locate } from "../../../src/core/model/tree.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { expandInstance } from "../../../src/core/render/resolve.ts";
import { rotateOps } from "../../../src/core/operations/rotate.ts";

const doc = applyOps(starterDocument(), [
  { op: "insert", node: { id: "a", type: "rect", x: 0, y: 0, width: 100, height: 100 } },
  { op: "insert", node: { id: "b", type: "rect", x: 200, y: 0, width: 100, height: 100 } },
]).doc;

test("una capa gira en su sitio y cuatro giros la dejan como estaba", () => {
  assert.deepEqual(rotateOps(doc, ["a"], {}, 90), [{ op: "update", id: "a", props: { rotation: 90 } }]);
  assert.deepEqual(rotateOps(doc, ["a"], {}, -90), [{ op: "update", id: "a", props: { rotation: -90 } }]);
  let next = doc;
  for (let i = 0; i < 4; i++) next = applyOps(next, rotateOps(next, ["a"], {}, 90)).doc;
  assert.equal(locate(next, "a")!.node.rotation, undefined);
});

test("dos hermanas libres giran juntas alrededor de su centro común", () => {
  // Caja común 0…300 × 0…100, centro (150, 50): la de la izquierda pasa arriba y la de la derecha, abajo.
  assert.deepEqual(rotateOps(doc, ["a", "b"], {}, 90), [
    { op: "update", id: "a", props: { rotation: 90, x: 100, y: -100 } },
    { op: "update", id: "b", props: { rotation: 90, x: 100, y: 100 } },
  ]);
});

test("las bloqueadas se saltan", () => {
  const locked = applyOps(doc, [{ op: "update", id: "a", props: { locked: true } }]).doc;
  assert.deepEqual(rotateOps(locked, ["a"], {}, 90), []);
});

test("cuatro cuartos de vuelta de un grupo con medios píxeles no lo mueven", () => {
  let next = applyOps(starterDocument(), [
    { op: "insert", node: { id: "a", type: "rect", x: 0, y: 0, width: 10, height: 10 } },
    { op: "insert", node: { id: "b", type: "rect", x: 101, y: 0, width: 10, height: 10 } },
  ]).doc;
  for (let i = 0; i < 4; i++) next = applyOps(next, rotateOps(next, ["a", "b"], {}, 90)).doc;
  assert.deepEqual(["a", "b"].map((id) => { const n = locate(next, id)!.node; return [n.x, n.y, n.rotation]; }), [[0, 0, undefined], [101, 0, undefined]]);
});

test("dentro de un padre girado manda la caja del modelo, no la medida en pantalla", () => {
  const parent = applyOps(starterDocument(), [{ op: "insert", node: { id: "p", type: "frame", x: 0, y: 0, width: 100, height: 100, rotation: 90, layout: "none", children: [
    { id: "a", type: "rect", x: 0, y: 0, width: 10, height: 10 },
    { id: "b", type: "rect", x: 50, y: 0, width: 10, height: 10 },
  ] } }]).doc;
  const screen = { a: { x: 90, y: 0, w: 10, h: 10 }, b: { x: 90, y: 50, w: 10, h: 10 } };
  assert.deepEqual(rotateOps(parent, ["a", "b"], screen, 90).map((o) => (o as { props: object }).props), [{ rotation: 90, x: 25, y: -25 }, { rotation: 90, x: 25, y: 25 }]);
});

test("una instancia que hereda el giro parte de lo que se ve, y volver a 0 lo escribe", () => {
  const withInstance = applyOps(starterDocument(), [
    { op: "insert", node: { id: "comp", type: "frame", reusable: true, x: 0, y: 0, width: 40, height: 40, rotation: 90, children: [] } },
    { op: "insert", node: { id: "inst", type: "instance", ref: "comp", x: 200, y: 0 } },
  ]).doc;
  assert.deepEqual(rotateOps(withInstance, ["inst"], {}, 90), [{ op: "update", id: "inst", props: { rotation: 180 } }]);
  const zero = applyOps(withInstance, rotateOps(withInstance, ["inst"], {}, -90)).doc;
  assert.equal(expandInstance(zero, locate(zero, "inst")!.node)!.rotation ?? 0, 0);
});

test("en un perfil responsive parte del ángulo de ese perfil", () => {
  const seen = rotateOps(doc, ["a"], {}, 90, (_, node) => ({ ...node, rotation: 90 }));
  assert.deepEqual(seen, [{ op: "update", id: "a", props: { rotation: 180 } }]);
});

test("los límites de tamaño cuentan en el pivote común", () => {
  const limited = applyOps(starterDocument(), [
    { op: "insert", node: { id: "a", type: "rect", x: 0, y: 0, width: 100, height: 50, maxWidth: 50 } },
    { op: "insert", node: { id: "b", type: "rect", x: 100, y: 0, width: 50, height: 50 } },
  ]).doc;
  // Se ven dos cuadrados de 50 separados 50: centro común (75, 25).
  assert.deepEqual(rotateOps(limited, ["a", "b"], {}, 90), [
    { op: "update", id: "a", props: { rotation: 90, x: 50, y: -50 } },
    { op: "update", id: "b", props: { rotation: 90, x: 50, y: 50 } },
  ]);
});

test("una instancia hereda medidas y límites de su componente en el pivote común", () => {
  const inherited = applyOps(starterDocument(), [
    { op: "insert", node: { id: "comp", type: "frame", reusable: true, x: 0, y: 500, width: 100, height: 50, maxWidth: 50, children: [] } },
    { op: "insert", node: { id: "i", type: "instance", ref: "comp", x: 0, y: 0 } },
    { op: "insert", node: { id: "b", type: "rect", x: 100, y: 0, width: 50, height: 50 } },
  ]).doc;
  assert.deepEqual(rotateOps(inherited, ["i", "b"], {}, 90), [
    { op: "update", id: "i", props: { rotation: 90, x: 50, y: -50 } },
    { op: "update", id: "b", props: { rotation: 90, x: 50, y: 50 } },
  ]);
});
