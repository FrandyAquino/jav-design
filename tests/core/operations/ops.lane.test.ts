import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { MAX_CREATED_IMPORT_LANE, MAX_CREATED_PER_BATCH } from "../../../src/core/operations/limits.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { walk } from "../../../src/core/model/tree.ts";

// Spec 066 · F3-T3: `ApplyOptions.maxCreated` (carril de importación). Sin él, el tope de siempre; con él, hasta 10 000
// nodos en un lote; nunca más.

/** Un `insert` de un frame con `total - 1` rectángulos dentro (`total` nodos creados). */
function bigInsert(total: number): Op {
  const children = Array.from({ length: total - 1 }, (_, i) => ({ type: "rect", x: i % 100, y: Math.floor(i / 100), width: 1, height: 1 }));
  return { op: "insert", node: { type: "frame", name: "Importación", width: 100, height: 100, children } };
}

const count = (doc: ReturnType<typeof blankDocument>) => {
  let n = 0;
  walk(doc.pages[0]!.children, () => void n++);
  return n;
};

test("constantes: el carril sube el tope a 10 000 y el de siempre sigue en 2000", () => {
  assert.equal(MAX_CREATED_PER_BATCH, 2000);
  assert.equal(MAX_CREATED_IMPORT_LANE, 10_000);
});

test("sin maxCreated, 2001 nodos dan el error de siempre", () => {
  const doc = blankDocument("Prueba");
  assert.throws(() => applyOps(doc, [bigInsert(MAX_CREATED_PER_BATCH + 1)]), { message: "el lote crea más de 2000 nodos; divídelo en varios" });
  // Justo en el límite sigue entrando.
  assert.equal(count(applyOps(doc, [bigInsert(MAX_CREATED_PER_BATCH)]).doc), MAX_CREATED_PER_BATCH);
});

test("con maxCreated 10 000, un lote de 10 000 nodos entra de una vez", () => {
  const doc = blankDocument("Prueba");
  const result = applyOps(doc, [bigInsert(MAX_CREATED_IMPORT_LANE)], { maxCreated: MAX_CREATED_IMPORT_LANE });
  assert.equal(count(result.doc), MAX_CREATED_IMPORT_LANE);
  // Ids únicos en todo el documento.
  const ids = new Set<string>();
  walk(result.doc.pages[0]!.children, (n) => void ids.add(n.id));
  assert.equal(ids.size, MAX_CREATED_IMPORT_LANE);
  // El documento de origen no se toca.
  assert.equal(count(doc), 0);
});

test("con maxCreated 10 000, 10 001 nodos fallan con el tope del carril", () => {
  assert.throws(
    () => applyOps(blankDocument("Prueba"), [bigInsert(MAX_CREATED_IMPORT_LANE + 1)], { maxCreated: MAX_CREATED_IMPORT_LANE }),
    { message: "el lote crea más de 10000 nodos; divídelo en varios" },
  );
});

test("maxCreated por encima del carril, no entero o no positivo es un error (nunca un tope mayor)", () => {
  for (const bad of [MAX_CREATED_IMPORT_LANE + 1, 1e9, Infinity, Number.NaN, 0, -1, 2000.5]) {
    assert.throws(() => applyOps(blankDocument("Prueba"), [bigInsert(2)], { maxCreated: bad }), /maxCreated debe ser un entero entre 1 y 10000/, String(bad));
  }
});

test("maxCreated menor que el de siempre también se respeta", () => {
  assert.throws(() => applyOps(blankDocument("Prueba"), [bigInsert(11)], { maxCreated: 10 }), { message: "el lote crea más de 10 nodos; divídelo en varios" });
});
