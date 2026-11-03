import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { boundEditOps, translateInstance } from "../../../src/core/operations/instanceOps.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";

const variant = (p: string, size: string, state: string, x: number, withSlot = true): Record<string, unknown> => ({
  type: "frame", id: `${p}`, name: `Botón ${size} ${state}`, reusable: true, x, width: 120, height: 40, fill: state === "hover" ? "#222222" : "#111111",
  variant: { size, state }, layout: "horizontal",
  children: [
    { type: "frame", id: `${p}-content`, name: "Contenido", layout: "horizontal", children: [
      { type: "text", id: `${p}-label`, name: "Etiqueta", text: "Comprar", bind: { text: "label" } },
      { type: "instance", id: `${p}-icon`, name: "Icono", ref: "ico-arrow", bind: { visible: "showIcon", ref: "icon" } },
    ] },
    { type: "rect", id: `${p}-bg`, name: "Fondo", width: 10, height: 10 },
    ...(withSlot ? [{ type: "frame", id: `${p}-actions`, name: "Acciones", width: 40, height: 20, slot: {} }] : []),
  ],
});

/** Conjunto «Botón» (size sm/md/lg · state normal/hover; lg sin slot), iconos y una pantalla con «b1». */
function fixture(): JavDocument {
  return applyOps(blankDocument("Variantes"), [
    { op: "insert", node: { type: "frame", id: "ico-arrow", name: "Flecha", reusable: true, x: 0, y: 3000, width: 16, height: 16, children: [{ type: "rect", id: "ico-arrow-r", width: 16, height: 16 }] } },
    { op: "insert", node: { type: "frame", id: "ico-heart", name: "Corazón", reusable: true, x: 40, y: 3000, width: 16, height: 16, children: [{ type: "ellipse", id: "ico-heart-e", width: 16, height: 16 }] } },
    {
      op: "insert",
      node: {
        type: "frame", id: "set", name: "Botón", x: 0, y: 2000, width: 800, height: 100,
        variantSet: { axes: [{ id: "size", name: "Tamaño", values: ["sm", "md", "lg"] }, { id: "state", name: "Estado", values: ["normal", "hover"] }] },
        componentProps: [
          { id: "label", name: "Etiqueta", type: "text", default: "Comprar" },
          { id: "showIcon", name: "Mostrar icono", type: "boolean", default: true },
          { id: "icon", name: "Icono", type: "swap", default: "ico-arrow", preferred: ["ico-heart"] },
        ],
        children: [variant("sm", "sm", "normal", 0), variant("md", "md", "normal", 150), variant("mdh", "md", "hover", 300), variant("lg", "lg", "normal", 450, false)],
      },
    },
    { op: "insert", node: { type: "frame", id: "screen", name: "Pantalla", x: 1000, width: 400, height: 400, children: [{ type: "instance", id: "b1", ref: "sm", x: 0, y: 0 }] } },
  ]).doc;
}

const node = (doc: JavDocument, id: string): JavNode => locate(doc, id)!.node;

test("translateInstance · overrides por camino, clave anidada/hijo y descartados", () => {
  const doc = fixture();
  const inst: JavNode = {
    id: "b1", type: "instance", ref: "sm",
    overrides: { "sm-label": { text: "Hola" }, "sm-icon/ico-arrow-r": { fill: "#ff0000" }, "sm-actions": { fill: "#000000" }, fantasma: { fill: "#111111" } },
  };
  const frozen = structuredClone(inst);
  const toMd = translateInstance(inst, node(doc, "sm"), node(doc, "md"));
  assert.deepEqual(toMd.overrides, { "md-label": { text: "Hola" }, "md-icon/ico-arrow-r": { fill: "#ff0000" }, "md-actions": { fill: "#000000" } });
  assert.deepEqual(toMd.dropped, ["fantasma"]);
  const toLg = translateInstance(inst, node(doc, "sm"), node(doc, "lg"));
  assert.deepEqual(toLg.dropped.sort(), ["fantasma", "sm-actions"]);
  // No muta la instancia ni comparte parches con ella.
  assert.deepEqual(inst, frozen);
  (toMd.overrides!["md-label"] as Record<string, unknown>).text = "otro";
  assert.equal(inst.overrides!["sm-label"].text, "Hola");
});

test("translateInstance · tipo distinto no casa", () => {
  const doc = applyOps(fixture(), [{ op: "replace", id: "md-bg", node: { type: "ellipse", id: "md-bg", name: "Fondo", width: 10, height: 10 } }]).doc;
  const inst: JavNode = { id: "b1", type: "instance", ref: "sm", overrides: { "sm-bg": { fill: "#00ff00" } } };
  assert.deepEqual(translateInstance(inst, node(doc, "sm"), node(doc, "md")).dropped, ["sm-bg"]);
});

test("translateInstance · slotOf traducido y huérfano", () => {
  const doc = fixture();
  const inst: JavNode = {
    id: "b1", type: "instance", ref: "sm",
    children: [{ id: "ok", type: "text", text: "OK", slotOf: "sm-actions" }, { id: "old", type: "text", text: "x", slotOf: "perdido" }],
  };
  const md = translateInstance(inst, node(doc, "sm"), node(doc, "md"));
  assert.equal(md.slotOf.get("ok"), "md-actions");
  assert.ok(md.slotOf.has("old"));
  assert.equal(md.slotOf.get("old"), undefined);
  const lg = translateInstance(inst, node(doc, "sm"), node(doc, "lg"));
  assert.equal(lg.slotOf.get("ok"), undefined);
  assert.equal(inst.children![0].slotOf, "sm-actions");
});

test("boundEditOps · texto y visibilidad vinculados → setInstance", () => {
  const doc = fixture();
  assert.deepEqual(boundEditOps(doc, "b1/sm-label", { text: "Pagar ya" }), [{ op: "setInstance", id: "b1", props: { label: "Pagar ya" } }]);
  assert.deepEqual(boundEditOps(doc, "b1/sm-icon", { visible: false }), [{ op: "setInstance", id: "b1", props: { showIcon: false } }]);
  // Lo no vinculado de la misma edición sigue como override.
  assert.deepEqual(boundEditOps(doc, "b1/sm-label", { text: "A", color: "#ff0000" }), [
    { op: "setInstance", id: "b1", props: { label: "A" } },
    { op: "update", id: "b1/sm-label", props: { color: "#ff0000" } },
  ]);
  // El lote resultante lo acepta applyOps.
  const ops = boundEditOps(doc, "b1/sm-label", { text: "Pagar ya" })!;
  assert.deepEqual(node(applyOps(doc, ops).doc, "b1").propValues, { label: "Pagar ya" });
});

test("boundEditOps · no vinculado, interno profundo, de otra variante u otra instancia → null", () => {
  const doc = applyOps(fixture(), [
    { op: "insert", node: { type: "frame", id: "card", name: "Tarjeta", reusable: true, x: 3000, width: 10, height: 10, children: [{ type: "text", id: "card-t", text: "x" }] } },
    { op: "insert", parent: "screen", node: { type: "instance", id: "c1", ref: "card" } },
  ]).doc;
  assert.equal(boundEditOps(doc, "b1/sm-bg", { fill: "#000000" }), null);
  assert.equal(boundEditOps(doc, "b1/sm-label", { color: "#000000" }), null);
  assert.equal(boundEditOps(doc, "b1/sm-icon/ico-arrow-r", { visible: false }), null);
  assert.equal(boundEditOps(doc, "b1/md-label", { text: "x" }), null);
  assert.equal(boundEditOps(doc, "c1/card-t", { text: "x" }), null);
  assert.equal(boundEditOps(doc, "c1/sm-label", { text: "x" }), null);
  assert.equal(boundEditOps(doc, "sm-label", { text: "x" }), null);
  assert.equal(boundEditOps(doc, "b1/sm-label", { text: 3 }), null);
});
