import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { locate, walk } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import {
  alignBlocker,
  alignOps,
  arrangeOps,
  CLIPBOARD_MARK,
  detachOps,
  groupOps,
  pasteOps,
  ungroupOps,
  type Bounds,
  type ClipboardPayload,
} from "../../../src/core/operations/edit.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { opsFromPlan, scalePatches } from "../../../src/core/operations/scale.ts";

/** «Tarjeta» con «Cuerpo» (vertical) y «Acciones» (libre); c1 con tres capas en Acciones y dos en Cuerpo. */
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
        width: 240,
        height: 300,
        layout: "vertical",
        children: [
          { type: "text", id: "card-title", text: "Título" },
          { type: "frame", id: "card-body", name: "Cuerpo", width: 240, height: 120, layout: "vertical", slot: { suggested: ["row"] } },
          { type: "frame", id: "card-actions", name: "Acciones", width: 240, height: 40, slot: {} },
        ],
      },
    },
    { op: "insert", node: { type: "frame", id: "screen", name: "Pantalla", x: 1000, width: 400, height: 800, children: [{ type: "instance", id: "c1", ref: "card", x: 0, y: 0 }] } },
    { op: "insert", parent: "c1/card-body", node: { type: "frame", id: "b1", width: 50, height: 20 } },
    { op: "insert", parent: "c1/card-actions", node: { type: "rect", id: "a1", x: 0, y: 0, width: 10, height: 10 } },
    { op: "insert", parent: "c1/card-actions", node: { type: "rect", id: "a2", x: 30, y: 5, width: 10, height: 10 } },
    { op: "insert", parent: "c1/card-body", node: { type: "frame", id: "b2", width: 50, height: 20, children: [{ type: "text", id: "b2-t", text: "x", fontSize: 10 }] } },
    { op: "insert", parent: "c1/card-actions", node: { type: "rect", id: "a3", x: 60, y: 10, width: 10, height: 10 } },
  ]).doc;
}

const node = (doc: JavDocument, id: string): JavNode | undefined => locate(doc, id)?.node;
const kids = (doc: JavDocument, id: string) => node(doc, id)?.children?.map((c) => `${c.id}:${c.slotOf ?? "-"}`);
const box = (x: number, y: number, w = 10, h = 10): Bounds => ({ x, y, w, h });

test("detachOps conserva los ids del contenido y quita slot y slotOf", () => {
  const doc = fixture();
  const withOrphan = applyOps(doc, [{ op: "update", id: "screen", props: { name: "Inicio" } }]).doc;
  node(withOrphan, "c1")!.children!.push({ id: "orph", type: "text", text: "x", slotOf: "gone" });
  const ops = detachOps(withOrphan, "c1");
  const after = applyOps(withOrphan, ops).doc;
  const c1 = node(after, "c1")!;
  assert.equal(c1.type, "frame");
  const ids: string[] = [];
  let slotKeys = 0;
  walk([c1], (n) => {
    ids.push(n.id);
    if (n.slot !== undefined || n.slotOf !== undefined) slotKeys++;
  });
  for (const id of ["b1", "b2", "b2-t", "a1", "a2", "a3"]) assert.ok(ids.includes(id), `${id} sigue en la copia`);
  assert.ok(!ids.includes("orph"));
  assert.equal(slotKeys, 0);
  // El contenido queda dentro del frame que era el slot, en su orden.
  const body = c1.children!.find((c) => c.name === "Cuerpo")!;
  assert.deepEqual(body.children?.map((c) => c.id), ["b1", "b2"]);
});

test("groupOps y ungroupOps en un slot usan inst/slot", () => {
  const doc = fixture();
  const bounds = { a1: box(0, 0), a2: box(30, 5) };
  const ops = groupOps(doc, ["a1", "a2"], bounds, "group");
  assert.equal(ops[0].op, "insert");
  assert.equal((ops[0] as { parent?: string }).parent, "c1/card-actions");
  assert.equal((ops[0] as { index?: number }).index, 0);
  const grouped = applyOps(doc, ops);
  const groupId = grouped.bindings.group;
  assert.deepEqual(kids(grouped.doc, "c1"), ["b1:card-body", "b2:card-body", `${groupId}:card-actions`, "a3:card-actions"]);

  const unOps = ungroupOps(grouped.doc, groupId, { a1: box(0, 0), a2: box(30, 5) });
  assert.ok(unOps.filter((o) => o.op === "move").every((o) => (o as { parent?: string }).parent === "c1/card-actions"));
  const ungrouped = applyOps(grouped.doc, unOps).doc;
  assert.deepEqual(kids(ungrouped, "c1"), ["b1:card-body", "b2:card-body", "a1:card-actions", "a2:card-actions", "a3:card-actions"]);

  // Envolver en auto layout dentro del slot vertical.
  const wrapOps = groupOps(doc, ["b1", "b2"], { b1: box(0, 0, 50, 20), b2: box(0, 20, 50, 20) }, "autoLayout");
  assert.equal((wrapOps[0] as { parent?: string }).parent, "c1/card-body");
});

test("capas de slots distintos: «Elige capas del mismo slot»", () => {
  const doc = fixture();
  assert.throws(() => groupOps(doc, ["a1", "b1"], {}, "group"), /^Error: Elige capas del mismo slot$/);
  assert.equal(alignBlocker(doc, ["a1", "b1"]), "Elige capas del mismo slot");
});

test("arrangeOps ordena dentro del slot", () => {
  const doc = fixture();
  const front = arrangeOps(doc, ["a1"], "front");
  assert.deepEqual(front, [
    { op: "move", id: "a2", parent: "c1/card-actions", index: 0 },
    { op: "move", id: "a3", parent: "c1/card-actions", index: 1 },
  ]);
  const after = applyOps(doc, front).doc;
  assert.deepEqual(kids(after, "c1"), ["b1:card-body", "b2:card-body", "a2:card-actions", "a3:card-actions", "a1:card-actions"]);
  const back = applyOps(doc, arrangeOps(doc, ["b2"], "back")).doc;
  assert.deepEqual(kids(back, "c1")?.filter((k) => k.endsWith("card-body")), ["b2:card-body", "b1:card-body"]);
});

test("alignBlocker y alignOps: slot libre sí, slot en auto layout no", () => {
  const doc = fixture();
  assert.equal(alignBlocker(doc, ["a1", "a2"]), null);
  assert.equal(alignBlocker(doc, ["b1", "b2"]), "Están en un auto layout: su posición la decide el layout");
  const ops = alignOps(doc, ["a1", "a2", "a3"], { a1: box(0, 0), a2: box(30, 5), a3: box(60, 10) }, "top");
  assert.deepEqual(ops, [
    { op: "update", id: "a2", props: { y: 0 } },
    { op: "update", id: "a3", props: { y: 0 } },
  ]);
});

test("pasteOps en inst/slot: libre con x/y y en flujo sin ellos", () => {
  const doc = fixture();
  const payload: ClipboardPayload = {
    kind: CLIPBOARD_MARK,
    nodes: [{ id: "p", type: "rect", x: 5, y: 5, width: 4, height: 4, slotOf: "card-actions" }],
    bounds: {},
  };
  const free = pasteOps(doc, payload, "c1/card-actions");
  assert.equal((free[0] as { parent?: string }).parent, "c1/card-actions");
  assert.equal(((free[0] as { node: { x?: number } }).node).x, 29);
  const flow = pasteOps(doc, payload, "c1/card-body");
  assert.equal(((flow[0] as { node: { x?: number } }).node).x, undefined);
  const pasted = applyOps(doc, flow).doc;
  // Sin índice: tras el último del slot (b2), no al final de la lista plana.
  const added = node(pasted, "c1")!.children![2]!;
  assert.ok(!["b1", "b2", "a1", "a2", "a3"].includes(added.id));
  assert.equal(added.slotOf, "card-body");
  // Copiado de un slot y pegado fuera: sin slotOf ni aviso.
  const outside = applyOps(doc, pasteOps(doc, payload, "screen"));
  assert.deepEqual(outside.warnings, []);
  assert.equal(node(outside.doc, "screen")!.children!.at(-1)?.slotOf, undefined);
});

test("Escala de una instancia escala también su contenido", () => {
  const doc = fixture();
  const plan = scalePatches(doc, ["c1"], { c1: box(0, 0, 240, 300) }, { x: 0, y: 0 }, 2, (_id, d) => d);
  assert.equal(plan.patches.b1?.width, 100);
  assert.equal(plan.patches.b1?.height, 40);
  assert.equal(plan.patches["b2-t"]?.fontSize, 20);
  assert.equal(plan.patches.a2?.x, 60);
  assert.equal(plan.patches.a2?.y, 10);
  // Nada del contenido se escribe como override de la instancia.
  const overrideKeys = Object.keys(plan.patches.c1?.overrides ?? {});
  assert.ok(!overrideKeys.some((k) => ["b1", "b2", "b2-t", "a1", "a2", "a3"].includes(k)));
  const scaled = applyOps(doc, opsFromPlan(doc, plan)).doc;
  assert.equal(node(scaled, "b1")?.width, 100);
  assert.equal(node(scaled, "b1")?.slotOf, "card-body");
});

test("Escala de contenido de un slot libre: se coloca respecto al frame slot", () => {
  const doc = fixture();
  // Desde la esquina del frame slot (0, 0 en sus coordenadas): la posición se dobla.
  const plan = scalePatches(doc, ["a2"], { a2: box(30, 5) }, { x: 0, y: 0 }, 2, (_id, d) => d);
  assert.equal(plan.patches.a2?.width, 20);
  assert.equal(plan.patches.a2?.x, 60);
  assert.equal(plan.patches.a2?.y, 10);
  const inFlow = scalePatches(doc, ["b1"], { b1: box(0, 0, 50, 20) }, { x: 0, y: 0 }, 2, (_id, d) => d);
  assert.equal(inFlow.patches.b1?.x, undefined);
});

test("pegar un componente con slots: queda como frame normal sin slots (#22)", () => {
  const doc = fixture();
  const card = locate(doc, "card")!.node;
  const payload: ClipboardPayload = { kind: CLIPBOARD_MARK, nodes: [card], bounds: {} } as ClipboardPayload;
  const { doc: after } = applyOps(doc, pasteOps(doc, payload, null, 24));
  const pasted = after.pages[0].children.at(-1)!;
  assert.equal(pasted.reusable, undefined);
  walk([pasted], (n) => assert.equal(n.slot, undefined, n.id));
  assert.deepEqual(pasted.children!.map((n) => n.name), card.children!.map((n) => n.name));
});

test("pegar un slot: fuera de un componente es un frame normal; dentro de su componente sigue siendo slot", () => {
  const doc = fixture();
  const hole = locate(doc, "card-actions")!.node;
  const payload = { kind: CLIPBOARD_MARK, nodes: [hole], bounds: {} } as ClipboardPayload;
  const outside = applyOps(doc, pasteOps(doc, payload, null, 24)).doc;
  assert.equal(outside.pages[0].children.at(-1)!.slot, undefined);
  const inside = applyOps(doc, pasteOps(doc, payload, "card", 0)).doc;
  assert.deepEqual(locate(inside, "card")!.node.children!.at(-1)!.slot, {});
});
