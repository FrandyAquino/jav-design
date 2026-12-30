import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import { applyOps, type Op } from "../../../../src/core/operations/ops.ts";
import { hugFromHandle } from "../../../../src/editor/features/canvas/hugHandle.ts";

const doc = applyOps(blankDocument("Ajustar"), [
  { op: "insert", parent: null, node: { id: "t", type: "text", text: "Hola", width: 200, height: 80 } },
  { op: "insert", parent: null, node: { id: "f", type: "frame", layout: "vertical", width: 300, height: 300, children: [{ id: "r", type: "rect", width: "fill", height: 40 }] } },
  { op: "insert", parent: null, node: { id: "libre", type: "frame", width: 300, height: 300 } },
  { op: "insert", parent: null, node: { id: "vacio", type: "frame", layout: "vertical", width: 300, height: 300 } },
  { op: "insert", parent: null, node: { id: "fijo", type: "text", text: "Hola", width: 200, locked: true } },
] as Op[]).doc;

test("doble clic en un tirador ajusta al contenido los ejes de ese tirador", () => {
  assert.deepEqual(hugFromHandle(doc, "t", "e"), { width: "hug", height: "hug" });
  assert.deepEqual(hugFromHandle(doc, "t", "s"), { height: "hug" });
  assert.deepEqual(hugFromHandle(doc, "f", "s"), { height: "hug" });
  // Con una hija que llena el ancho, el alto es lo único que se puede ajustar.
  assert.deepEqual(hugFromHandle(doc, "f", "se"), { height: "hug" });
});

test("sin contenido en el flujo, sin auto layout, bloqueada o al girar no cambia nada", () => {
  for (const [id, handle] of [["libre", "se"], ["vacio", "se"], ["fijo", "e"], ["r", "e"], ["t", "rotate-se"], ["f", "e"]] as const) assert.equal(hugFromHandle(doc, id, handle), null, `${id} ${handle}`);
});

test("una instancia que hereda «llenar» también impide ajustar ese eje", () => {
  const nested = applyOps(doc, [
    { op: "insert", parent: null, node: { id: "comp", type: "frame", reusable: true, width: "fill", height: 40 } },
    { op: "insert", parent: null, node: { id: "fila", type: "frame", layout: "horizontal", width: 300, height: 90, children: [{ id: "inst", type: "instance", ref: "comp" }] } },
  ] as Op[]).doc;
  assert.equal(hugFromHandle(nested, "fila", "e"), null);
  assert.deepEqual(hugFromHandle(nested, "fila", "s"), { height: "hug" });
});
