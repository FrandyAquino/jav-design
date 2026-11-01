import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import {
  checkSlots,
  containerRefOf,
  flatSlotIndex,
  instancesFilling,
  isSlotFrame,
  layoutParentOf,
  MAX_SLOT_SUGGESTED,
  parseSlotRef,
  slotContent,
  slotHostId,
  slotOwner,
  slotProblem,
  slotsOf,
} from "../../../src/core/model/slots.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";

/**
 * «Tarjeta» (card) con dos slots, «Cuerpo» (vertical, sugiere «Fila») y «Acciones» (libre); «Simple» con un
 * slot; «Pantalla» con dos instancias de la tarjeta (c1 con contenido, c2 vacía) y una de «Simple».
 */
function fixture(): JavDocument {
  return applyOps(blankDocument("Slots"), [
    { op: "insert", node: { type: "frame", id: "row", name: "Fila", reusable: true, x: 0, y: 2000, width: 200, height: 32, children: [{ type: "text", id: "row-label", text: "Fila" }] } },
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
          { type: "text", id: "card-title", text: "Título" },
          { type: "frame", id: "card-body", name: "Cuerpo", width: 240, height: 120, layout: "vertical", slot: { suggested: ["row"] } },
          { type: "frame", id: "card-actions", name: "Acciones", width: 240, height: 40, slot: {} },
          { type: "frame", id: "card-empty", name: "Libre", width: 10, height: 10 },
        ],
      },
    },
    {
      op: "insert",
      node: { type: "frame", id: "single", name: "Simple", reusable: true, x: 600, y: 0, width: 100, height: 100, children: [{ type: "frame", id: "single-body", name: "Hueco", width: 100, height: 100, slot: {} }] },
    },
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
        ],
      },
    },
    { op: "insert", parent: "c1/card-body", node: { type: "instance", id: "r1", ref: "row" } },
    { op: "insert", parent: "c1/card-actions", node: { type: "text", id: "a1", text: "OK", x: 4, y: 4 } },
    { op: "insert", parent: "c1/card-body", node: { type: "instance", id: "r2", ref: "row" } },
  ]).doc;
}

const node = (doc: JavDocument, id: string): JavNode => locate(doc, id)!.node;

test("isSlotFrame solo mira la marca en frames", () => {
  const doc = fixture();
  assert.equal(isSlotFrame(node(doc, "card-body")), true);
  assert.equal(isSlotFrame(node(doc, "card-empty")), false);
  assert.equal(isSlotFrame({ id: "x", type: "rect", slot: {} }), false);
  assert.equal(isSlotFrame(null), false);
});

test("slotsOf: en orden de documento, con sugeridos y sin entrar en componentes anidados", () => {
  const doc = fixture();
  assert.equal(MAX_SLOT_SUGGESTED, 8);
  assert.deepEqual(slotsOf(doc, "card"), [
    { id: "card-body", name: "Cuerpo", suggested: ["row"] },
    { id: "card-actions", name: "Acciones", suggested: [] },
  ]);
  assert.deepEqual(slotsOf(doc, "screen"), []);
  assert.deepEqual(slotsOf(doc, "nada"), []);
  // Un componente anidado tiene los suyos.
  const nested = applyOps(doc, [
    {
      op: "insert",
      node: {
        type: "frame",
        id: "outer",
        reusable: true,
        x: 3000,
        width: 300,
        height: 300,
        children: [
          { type: "frame", id: "inner", reusable: true, width: 100, height: 100, children: [{ type: "frame", id: "inner-slot", width: 50, height: 50, slot: {} }] },
          { type: "frame", id: "outer-slot", width: 50, height: 50, slot: {} },
        ],
      },
    },
  ]).doc;
  assert.deepEqual(slotsOf(nested, "outer").map((s) => s.id), ["outer-slot"]);
  assert.deepEqual(slotsOf(nested, "inner").map((s) => s.id), ["inner-slot"]);
});

test("slotOwner: ancestro reusable más cercano y estricto", () => {
  const doc = fixture();
  assert.equal(slotOwner(doc, "card-body")?.id, "card");
  assert.equal(slotOwner(doc, "row-label")?.id, "row");
  assert.equal(slotOwner(doc, "card"), null);
  assert.equal(slotOwner(doc, "screen"), null);
  assert.equal(slotOwner(doc, "nada"), null);
});

test("slotProblem: cada motivo y null si se puede", () => {
  const doc = fixture();
  assert.equal(slotProblem(doc, "card-empty"), null);
  assert.equal(slotProblem(doc, "card-title"), "Solo un frame puede ser slot");
  assert.equal(slotProblem(doc, "card"), "El componente entero no puede ser slot: elige un frame de dentro");
  assert.equal(slotProblem(doc, "screen"), "Solo un frame dentro de un componente puede ser slot");
  assert.equal(slotProblem(doc, "c1/card-empty"), "Está dentro de una instancia: hazlo en el componente principal");
  assert.equal(slotProblem(doc, "row"), "El componente entero no puede ser slot: elige un frame de dentro");
  const withKids = applyOps(doc, [{ op: "insert", parent: "card", node: { type: "frame", id: "kids", width: 10, height: 10, children: [{ type: "rect", id: "k1" }] } }]).doc;
  assert.equal(slotProblem(withKids, "kids"), "Vacía el frame: el contenido del slot lo pone cada instancia");
  // Contenido real de un slot: está dentro de una instancia.
  const framed = applyOps(doc, [{ op: "insert", parent: "c1/card-actions", node: { type: "frame", id: "inside", width: 10, height: 10 } }]).doc;
  assert.equal(slotProblem(framed, "inside"), "Está dentro de una instancia: hazlo en el componente principal");
  // Documento manipulado: un frame dentro de un slot (que no debería tener hijos).
  const broken = fixture();
  node(broken, "card-actions").children = [{ id: "deep", type: "frame", width: 5, height: 5 }];
  assert.equal(slotProblem(broken, "deep"), "Ya está dentro del slot «Acciones»");
});

test("parseSlotRef: válido, de otro componente, anidado y claves reservadas", () => {
  const doc = fixture();
  const hit = parseSlotRef(doc, "c1/card-body");
  assert.equal(hit?.inst.id, "c1");
  assert.equal(hit?.slot.id, "card-body");
  assert.equal(parseSlotRef(doc, "c1/single-body"), null);
  assert.equal(parseSlotRef(doc, "c1/card-empty"), null);
  assert.equal(parseSlotRef(doc, "c1/card-body/x"), null);
  assert.equal(parseSlotRef(doc, "c1/__proto__"), null);
  assert.equal(parseSlotRef(doc, "__proto__/card-body"), null);
  assert.equal(parseSlotRef(doc, "screen/card-body"), null);
  assert.equal(parseSlotRef(doc, "c1"), null);
  assert.equal(parseSlotRef(doc, "/card-body"), null);
});

test("slotContent: por slot en el orden de los slots y huérfanos aparte", () => {
  const doc = fixture();
  node(doc, "c1").children!.push({ id: "orph", type: "text", text: "x", slotOf: "gone" }, { id: "loose", type: "text", text: "y" });
  const { bySlot, orphans } = slotContent(doc, node(doc, "c1"));
  assert.deepEqual([...bySlot.keys()], ["card-body", "card-actions"]);
  assert.deepEqual(bySlot.get("card-body")!.map((n) => n.id), ["r1", "r2"]);
  assert.deepEqual(bySlot.get("card-actions")!.map((n) => n.id), ["a1"]);
  assert.deepEqual(orphans.map((n) => n.id), ["orph", "loose"]);
  const empty = slotContent(doc, node(doc, "c2"));
  assert.equal(empty.bySlot.size, 0);
  assert.equal(empty.orphans.length, 0);
});

test("slotHostId, containerRefOf y layoutParentOf", () => {
  const doc = fixture();
  node(doc, "c1").children!.push({ id: "orph", type: "text", text: "x", slotOf: "gone" });
  assert.equal(slotHostId(doc, "r1"), "c1/card-body");
  assert.equal(slotHostId(doc, "a1"), "c1/card-actions");
  assert.equal(slotHostId(doc, "orph"), null);
  assert.equal(slotHostId(doc, "card-title"), null);
  assert.equal(slotHostId(doc, "nada"), null);

  assert.equal(containerRefOf(doc, "r1"), "c1/card-body");
  assert.equal(containerRefOf(doc, "c1"), "screen");
  assert.equal(containerRefOf(doc, "orph"), "c1");
  assert.equal(containerRefOf(doc, "screen"), null);

  const host = layoutParentOf(doc, "r1");
  assert.equal(host?.id, "c1/card-body");
  assert.equal(host?.layout, "vertical");
  assert.equal(layoutParentOf(doc, "a1")?.id, "c1/card-actions");
  assert.equal(layoutParentOf(doc, "orph")?.id, "c1");
  assert.equal(layoutParentOf(doc, "c1")?.id, "screen");
  assert.equal(layoutParentOf(doc, "screen"), null);
  assert.equal(layoutParentOf(doc, "c1/card-title")?.id, "c1");
  assert.equal(layoutParentOf(doc, "nada"), null);
});

test("flatSlotIndex: inicio, medio, fuera de rango y slot sin contenido", () => {
  const kids: JavNode[] = [
    { id: "a", type: "rect", slotOf: "s1" },
    { id: "b", type: "rect", slotOf: "s2" },
    { id: "c", type: "rect", slotOf: "s1" },
    { id: "d", type: "rect", slotOf: "s2" },
  ];
  assert.equal(flatSlotIndex(kids, "s1", 0), 0);
  assert.equal(flatSlotIndex(kids, "s1", 1), 2);
  assert.equal(flatSlotIndex(kids, "s2", 1), 3);
  assert.equal(flatSlotIndex(kids, "s1"), 3);
  assert.equal(flatSlotIndex(kids, "s1", 9), 3);
  assert.equal(flatSlotIndex(kids, "s1", -1), 3);
  assert.equal(flatSlotIndex(kids, "s2", 5), 4);
  assert.equal(flatSlotIndex(kids, "s3", 0), 4);
  assert.equal(flatSlotIndex([], "s1", 0), 0);
});

test("instancesFilling cuenta instancias con contenido en ese slot", () => {
  const doc = fixture();
  assert.equal(instancesFilling(doc, "card", "card-body"), 1);
  assert.equal(instancesFilling(doc, "card", "card-actions"), 1);
  assert.equal(instancesFilling(doc, "single", "single-body"), 0);
  const more = applyOps(doc, [{ op: "insert", parent: "c2/card-body", node: { type: "text", text: "z" } }]).doc;
  assert.equal(instancesFilling(more, "card", "card-body"), 2);
});

test("checkSlots: un documento válido sin tocar nada no da errores ni avisos", () => {
  const doc = fixture();
  assert.deepEqual(checkSlots(doc, new Map()), { errors: [], warnings: [] });
});

test("checkSlots en 10 000 nodos tarda menos de 50 ms", () => {
  const doc = fixture();
  const screen = node(doc, "screen");
  for (let i = 0; i < 2000; i++) {
    screen.children!.push({
      id: `big-${i}`,
      type: "frame",
      width: 10,
      height: 10,
      children: [
        { id: `big-${i}-a`, type: "rect" },
        { id: `big-${i}-b`, type: "text", text: "t" },
        { id: `big-${i}-c`, type: "instance", ref: "card" },
        { id: `big-${i}-d`, type: "ellipse" },
      ],
    });
  }
  const touched = new Map([["r1", 0], ["card-body", 0], ["big-10", 0]]);
  checkSlots(doc, touched);
  const t0 = performance.now();
  const result = checkSlots(doc, touched);
  const ms = performance.now() - t0;
  assert.equal(result.errors.length, 0);
  assert.ok(ms < 50, `checkSlots tardó ${ms.toFixed(1)} ms`);
});
