import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import { locate } from "../../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../../src/core/model/types.ts";
import { applyOps } from "../../../../src/core/operations/ops.ts";
import { acceptsInside, layerDropMoves, slotRowMeta, slotRowSuffix } from "../../../../src/editor/features/layers/slotLayers.ts";

/**
 * «Tarjeta» con dos slots («Cuerpo» y «Acciones»), «Simple» con uno; en «Pantalla», c1 con contenido en los dos
 * slots (r1, r2 en Cuerpo; a1 en Acciones), c2 vacía, s1 con un texto, un rect suelto y un frame «Caja».
 */
function fixture(): JavDocument {
  return applyOps(blankDocument("Slots"), [
    { op: "insert", node: { type: "frame", id: "row", name: "Fila", reusable: true, x: 0, y: 2000, width: 200, height: 32 } },
    {
      op: "insert",
      node: {
        type: "frame",
        id: "card",
        name: "Tarjeta",
        reusable: true,
        x: 0,
        y: 0,
        width: 240,
        height: 300,
        layout: "vertical",
        children: [
          { type: "frame", id: "card-body", name: "Cuerpo", width: 240, height: 120, layout: "vertical", slot: {} },
          { type: "frame", id: "card-actions", name: "Acciones", width: 240, height: 40, slot: {} },
        ],
      },
    },
    {
      op: "insert",
      node: { type: "frame", id: "single", name: "Simple", reusable: true, x: 600, y: 0, width: 100, height: 100, children: [{ type: "frame", id: "single-body", name: "Hueco", width: 100, height: 100, slot: {} }] },
    },
    { op: "insert", node: { type: "frame", id: "plain", name: "Sin slots", reusable: true, x: 800, y: 0, width: 50, height: 50 } },
    {
      op: "insert",
      node: {
        type: "frame",
        id: "screen",
        name: "Pantalla",
        x: 1000,
        y: 0,
        width: 400,
        height: 800,
        children: [
          { type: "instance", id: "c1", ref: "card", x: 0, y: 0 },
          { type: "instance", id: "c2", ref: "card", x: 0, y: 400 },
          { type: "instance", id: "s1", ref: "single", x: 300, y: 0 },
          { type: "instance", id: "p1", ref: "plain", x: 300, y: 200 },
          { type: "rect", id: "loose", x: 300, y: 300, width: 10, height: 10 },
          { type: "frame", id: "box", name: "Caja", x: 300, y: 400, width: 50, height: 50 },
        ],
      },
    },
    { op: "insert", parent: "c1/card-body", node: { type: "instance", id: "r1", ref: "row" } },
    { op: "insert", parent: "c1/card-actions", node: { type: "text", id: "a1", text: "OK" } },
    { op: "insert", parent: "c1/card-body", node: { type: "instance", id: "r2", ref: "row" } },
    { op: "insert", parent: "s1/single-body", node: { type: "text", id: "t1", text: "Hola" } },
  ]).doc;
}

const layerDropMove = (doc: JavDocument, id: string, target: string, pos: "before" | "after" | "inside") => layerDropMoves(doc, [id], target, pos)[0] ?? null;
const node = (doc: JavDocument, id: string): JavNode => locate(doc, id)!.node;
const slotChildren = (doc: JavDocument, inst: string, slot: string) => (node(doc, inst).children ?? []).filter((c) => c.slotOf === slot).map((c) => c.id);
/** Aplica el `move` como lo haría el servidor (prueba de que el destino es válido). */
const apply = (doc: JavDocument, move: ReturnType<typeof layerDropMove>) => {
  assert.ok(move, "se esperaba un move");
  return applyOps(doc, [move]).doc;
};

test("slotRowMeta: chip solo con ≥ 2 slots, sin chip con uno y null fuera de instancias con contenido", () => {
  const doc = fixture();
  const c1 = slotRowMeta(doc, node(doc, "c1"))!;
  assert.deepEqual(c1.get("r1"), { chip: "Cuerpo", orphan: false });
  assert.deepEqual(c1.get("r2"), { chip: "Cuerpo", orphan: false });
  assert.deepEqual(c1.get("a1"), { chip: "Acciones", orphan: false });
  assert.deepEqual(slotRowMeta(doc, node(doc, "s1"))!.get("t1"), { chip: null, orphan: false });
  assert.equal(slotRowMeta(doc, node(doc, "c2")), null);
  assert.equal(slotRowMeta(doc, node(doc, "screen")), null);
  assert.equal(slotRowMeta(null, node(doc, "c1")), null);
});

test("slotRowMeta: el contenido de un slot borrado queda huérfano y sin chip", () => {
  const doc = applyOps(fixture(), [{ op: "delete", id: "card-actions" }]).doc;
  const c1 = slotRowMeta(doc, node(doc, "c1"))!;
  assert.deepEqual(c1.get("a1"), { chip: null, orphan: true });
  // Con un solo slot válido, el resto ya no lleva chip.
  assert.deepEqual(c1.get("r1"), { chip: null, orphan: false });
});

test("slotRowSuffix: nombre accesible de la fila", () => {
  assert.equal(slotRowSuffix({ chip: "Cuerpo", orphan: false }), ", en el slot Cuerpo");
  assert.equal(slotRowSuffix({ chip: null, orphan: true }), ", fuera de slot");
  assert.equal(slotRowSuffix({ chip: null, orphan: false }), "");
  assert.equal(slotRowSuffix(undefined), "");
});

test("acceptsInside: frames y grupos; instancias solo con un slot", () => {
  const doc = fixture();
  assert.equal(acceptsInside(doc, node(doc, "box")), true);
  assert.equal(acceptsInside(doc, node(doc, "s1")), true);
  assert.equal(acceptsInside(doc, node(doc, "c1")), false, "dos slots");
  assert.equal(acceptsInside(doc, node(doc, "p1")), false, "sin slots");
  assert.equal(acceptsInside(doc, node(doc, "loose")), false);
  assert.equal(acceptsInside(null, node(doc, "s1")), false);
});

test("un frame slot no acepta «dentro» (solo antes/después)", () => {
  const doc = fixture();
  assert.equal(acceptsInside(doc, node(doc, "card-body")), false);
  assert.equal(layerDropMove(doc, "loose", "card-body", "inside"), null);
  assert.ok(layerDropMove(doc, "loose", "card-body", "before"));
});

test("layerDropMove «dentro»: instancia de un slot → inst/slot; con varios o ninguno, nada", () => {
  const doc = fixture();
  const move = layerDropMove(doc, "loose", "s1", "inside");
  assert.deepEqual(move, { op: "move", id: "loose", parent: "s1/single-body", index: 1 });
  const after = apply(doc, move);
  assert.equal(node(after, "loose").slotOf, "single-body");
  assert.deepEqual(slotChildren(after, "s1", "single-body"), ["t1", "loose"]);
  assert.equal(layerDropMove(doc, "loose", "c1", "inside"), null);
  assert.equal(layerDropMove(doc, "loose", "p1", "inside"), null);
  assert.deepEqual(layerDropMove(doc, "loose", "box", "inside"), { op: "move", id: "loose", parent: "box", index: node(doc, "box").children?.length ?? 0 });
});

test("layerDropMove antes/después de contenido: inst/<slotOf> con índice dentro del slot", () => {
  const doc = fixture();
  // Desde fuera, antes de r2 (2.º de Cuerpo) → índice 1 del slot.
  const m1 = layerDropMove(doc, "loose", "r2", "before");
  assert.deepEqual(m1, { op: "move", id: "loose", parent: "c1/card-body", index: 1 });
  assert.deepEqual(slotChildren(apply(doc, m1), "c1", "card-body"), ["r1", "loose", "r2"]);
  // Dentro del mismo slot: r1 después de r2.
  const m2 = layerDropMove(doc, "r1", "r2", "after");
  assert.deepEqual(m2, { op: "move", id: "r1", parent: "c1/card-body", index: 1 });
  assert.deepEqual(slotChildren(apply(doc, m2), "c1", "card-body"), ["r2", "r1"]);
  // Entre slots: a1 antes de r1 pasa a Cuerpo.
  const m3 = layerDropMove(doc, "a1", "r1", "before");
  assert.deepEqual(m3, { op: "move", id: "a1", parent: "c1/card-body", index: 0 });
  const after = apply(doc, m3);
  assert.equal(node(after, "a1").slotOf, "card-body");
  assert.deepEqual(slotChildren(after, "c1", "card-body"), ["a1", "r1", "r2"]);
  assert.deepEqual(slotChildren(after, "c1", "card-actions"), []);
  // Y de vuelta: r2 después de a1 en Acciones.
  const m4 = layerDropMove(doc, "r2", "a1", "after");
  assert.deepEqual(m4, { op: "move", id: "r2", parent: "c1/card-actions", index: 1 });
  assert.deepEqual(slotChildren(apply(doc, m4), "c1", "card-actions"), ["a1", "r2"]);
});

test("layerDropMove: misma posición no mueve; junto a un huérfano no hay destino", () => {
  const doc = fixture();
  assert.equal(layerDropMove(doc, "r1", "r2", "before"), null);
  assert.equal(layerDropMove(doc, "r2", "r1", "after"), null);
  assert.equal(layerDropMove(doc, "r1", "r1", "after"), null);
  const orphaned = applyOps(doc, [{ op: "delete", id: "card-actions" }]).doc;
  assert.equal(layerDropMove(orphaned, "loose", "a1", "before"), null);
});

test("layerDropMove: sacar contenido a un frame normal es un move de siempre (el servidor borra slotOf)", () => {
  const doc = fixture();
  const move = layerDropMove(doc, "r1", "loose", "after");
  assert.deepEqual(move, { op: "move", id: "r1", parent: "screen", index: 5 });
  const after = apply(doc, move);
  assert.equal(locate(after, "r1")!.parent!.id, "screen");
  assert.equal(node(after, "r1").slotOf, undefined);
  // Fuera de slots, igual que antes: misma posición no mueve.
  assert.equal(layerDropMove(doc, "loose", "box", "before"), null);
});
