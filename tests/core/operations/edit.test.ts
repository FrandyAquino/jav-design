import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CLIPBOARD_MARK,
  type ClipboardPayload,
  alignBlocker,
  alignOps,
  arrangeOps,
  detachOps,
  distributeOps,
  groupOps,
  pasteOps,
  reorderIndex,
  ungroupOps,
} from "../../../src/core/operations/edit.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";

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

function alignDoc(): JavDocument {
  return applyOps(starterDocument(), [
    { op: "insert", node: { id: "a", type: "rect", x: 0, y: 0, width: 20, height: 10 } },
    { op: "insert", node: { id: "b", type: "rect", x: 50, y: 30, width: 40, height: 30 } },
    { op: "insert", node: { id: "c", type: "rect", x: 200, y: 100, width: 10, height: 20 } },
  ]).doc;
}
const alignBounds = {
  a: { x: 0, y: 0, w: 20, h: 10 },
  b: { x: 50, y: 30, w: 40, h: 30 },
  c: { x: 200, y: 100, w: 10, h: 20 },
};
const props = (ops: ReturnType<typeof alignOps>) =>
  Object.fromEntries(ops.map((o) => (o.op === "update" ? [o.id, o.props] : ["?", null])));

test("alinear cada modo al rectángulo envolvente", () => {
  const doc = alignDoc();
  const ids = ["a", "b", "c"];
  // Envolvente: x 0–210, y 0–120. "a" ya está a la izquierda/arriba: no se emite.
  assert.deepEqual(props(alignOps(doc, ids, alignBounds, "left")), { b: { x: 0 }, c: { x: 0 } });
  assert.deepEqual(props(alignOps(doc, ids, alignBounds, "right")), { a: { x: 190 }, b: { x: 170 } });
  assert.deepEqual(props(alignOps(doc, ids, alignBounds, "hcenter")), { a: { x: 95 }, b: { x: 85 }, c: { x: 100 } });
  assert.deepEqual(props(alignOps(doc, ids, alignBounds, "top")), { b: { y: 0 }, c: { y: 0 } });
  assert.deepEqual(props(alignOps(doc, ids, alignBounds, "bottom")), { a: { y: 110 }, b: { y: 90 } });
  assert.deepEqual(props(alignOps(doc, ids, alignBounds, "vcenter")), { a: { y: 55 }, b: { y: 45 }, c: { y: 50 } });
  // Se aplica sin errores y queda alineado.
  const next = applyOps(doc, alignOps(doc, ids, alignBounds, "left")).doc;
  assert.deepEqual(ids.map((id) => locate(next, id)!.node.x), [0, 0, 0]);
});

test("alinear usa x/y del nodo si no hay medida y redondea", () => {
  const doc = alignDoc();
  const ops = alignOps(doc, ["a", "b"], { a: { x: 0, y: 0, w: 21, h: 10 }, b: alignBounds.b }, "hcenter");
  // Envolvente 0–90, centro 45: a → 45 − 10.5 = 34.5 → 35.
  assert.deepEqual(props(ops), { a: { x: 35 }, b: { x: 25 } });
  assert.deepEqual(props(alignOps(doc, ["a", "c"], {}, "left")), { c: { x: 0 } });
});

test("alinear y distribuir no adivinan medidas no numéricas sin bounds", () => {
  const doc = applyOps(alignDoc(), [{ op: "update", id: "b", props: { width: "fill" } }]).doc;
  // "b" mide "fill" y no hay medida: todo o nada, no se alinea con ancho 0.
  assert.deepEqual(alignOps(doc, ["a", "b", "c"], {}, "right"), []);
  assert.deepEqual(distributeOps(doc, ["a", "b", "c"], {}, "h"), []);
  // Con la medida real sí se alinea.
  assert.deepEqual(props(alignOps(doc, ["a", "b", "c"], alignBounds, "left")), { b: { x: 0 }, c: { x: 0 } });
});

test("distribuir reparte el espacio entre bordes y fija los extremos", () => {
  const doc = alignDoc();
  // Tramo x 0–210, tamaños 70 → hueco (210 − 70) / 2 = 70: b en 90.
  assert.deepEqual(props(distributeOps(doc, ["c", "a", "b"], alignBounds, "h")), { b: { x: 90 } });
  // Tramo y 0–120, tamaños 60 → hueco 30: b en 40.
  assert.deepEqual(props(distributeOps(doc, ["a", "b", "c"], alignBounds, "v")), { b: { y: 40 } });
  assert.deepEqual(distributeOps(doc, ["a", "b"], alignBounds, "h"), []);
});

test("alinear y distribuir excluyen selecciones no alineables", () => {
  const doc = applyOps(alignDoc(), [
    { op: "insert", node: { id: "f", type: "frame", x: 400, y: 0, width: 200, height: 200, children: [
      { id: "f1", type: "rect", x: 10, y: 10, width: 10, height: 10 },
      { id: "f2", type: "rect", x: 50, y: 60, width: 10, height: 10 },
    ] } },
  ]).doc;
  // Padres distintos.
  assert.match(alignBlocker(doc, ["a", "f1"])!, /mismo padre/);
  assert.deepEqual(alignOps(doc, ["a", "f1"], {}, "left"), []);
  // Hermanos dentro de un frame libre: sí, en coordenadas locales.
  assert.equal(alignBlocker(doc, ["f1", "f2"]), null);
  assert.deepEqual(props(alignOps(doc, ["f1", "f2"], {}, "left")), { f2: { x: 10 } });
  // Auto-layout: x/y no cuentan.
  const kids = locate(doc, "stats")!.node.children!.map((c) => c.id);
  assert.match(alignBlocker(doc, kids)!, /auto layout/);
  assert.deepEqual(alignOps(doc, kids, {}, "left"), []);
  assert.deepEqual(distributeOps(doc, kids, {}, "h"), []);
  // Ids de instancias se descartan: con uno solo propio no hay nada que alinear.
  assert.ok(alignBlocker(doc, ["a", "inst/btn-label"]));
  assert.deepEqual(alignOps(doc, ["a", "inst/btn-label"], {}, "left"), []);
  assert.deepEqual(props(alignOps(doc, ["a", "b", "inst/x"], alignBounds, "top")), { b: { y: 0 } });
});

test("reorderIndex compensa al mover hacia abajo", () => {
  const sibs = [{ id: "x" }, { id: "y" }, { id: "z" }] as never;
  assert.equal(reorderIndex(sibs, "x", 3), 2);
  assert.equal(reorderIndex(sibs, "z", 0), 0);
});

test("orden de apilado: al frente, al fondo y un paso, por grupo de hermanos", () => {
  const base = applyOps(freeDoc(), [
    { op: "insert", node: { id: "c", type: "rect", x: 0, y: 0, width: 10, height: 10 } },
    { op: "insert", node: { id: "d", type: "rect", x: 0, y: 0, width: 10, height: 10 } },
  ]).doc;
  const order = (doc: JavDocument) => doc.pages[0]!.children.map((n) => n.id).filter((id) => ["a", "b", "c", "d"].includes(id));
  const run = (ids: string[], mode: Parameters<typeof arrangeOps>[2]) => order(applyOps(base, arrangeOps(base, ids, mode)).doc);
  assert.deepEqual(order(base), ["a", "b", "c", "d"]);
  assert.deepEqual(run(["a", "c"], "front"), ["b", "d", "a", "c"]);
  assert.deepEqual(run(["b", "d"], "back"), ["b", "d", "a", "c"]);
  assert.deepEqual(run(["a"], "forward"), ["b", "a", "c", "d"]);
  assert.deepEqual(arrangeOps(base, ["c", "d"], "forward"), [], "ya están encima: nada que mover");
  assert.deepEqual(run(["b", "c"], "backward"), ["b", "c", "a", "d"]);
  assert.deepEqual(arrangeOps(base, ["d"], "front"), []);
});

test("desvincular una instancia la convierte en frame con sus cambios e ids nuevos", () => {
  const doc = starterDocument();
  const { doc: next } = applyOps(doc, detachOps(doc, "cta"));
  const node = locate(next, "cta")!.node;
  assert.equal(node.type, "frame");
  assert.equal(node.reusable, undefined);
  assert.equal(node.ref, undefined);
  const label = node.children!.find((c) => c.type === "text")!;
  assert.equal(label.text, "Nuevo diseño");
  assert.ok(!label.id.includes("/"));
  assert.notEqual(label.id, "btn-label");
  assert.throws(() => detachOps(doc, "jav-button"), /instancia/);
});

test("locked se valida como booleano y pasa a la instancia", () => {
  const doc = applyOps(starterDocument(), [{ op: "update", id: "cta", props: { locked: true } }]).doc;
  assert.equal(locate(doc, "cta")!.node.locked, true);
  assert.throws(() => applyOps(doc, [{ op: "update", id: "cta", props: { locked: "sí" } }]));
});
