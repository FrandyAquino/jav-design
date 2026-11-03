import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { locate, walk } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { detachOps } from "../../../src/core/operations/edit.ts";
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
const MODEL_KEYS = ["variantSet", "variant", "componentProps", "bind", "propValues"] as const;

test("detachOps quita las cinco claves de todo el subárbol y conserva lo pintado", () => {
  const doc = applyOps(fixture(), [
    { op: "setInstance", id: "b1", props: { label: "Pagar", showIcon: false, icon: "ico-heart" } },
    { op: "update", id: "b1/sm-bg", props: { fill: "#00ff00" } },
  ]).doc;
  const ops = detachOps(doc, "b1");
  const after = applyOps(doc, ops).doc;
  const copy = node(after, "b1");
  assert.equal(copy.type, "frame");
  const found: string[] = [];
  walk([copy], (n) => {
    for (const k of MODEL_KEYS) if (n[k] !== undefined) found.push(`${n.id}.${k}`);
  });
  assert.deepEqual(found, []);
  const all: JavNode[] = [];
  walk([copy], (n) => {
    all.push(n);
  });
  assert.ok(all.some((n) => n.type === "text" && n.text === "Pagar"));
  assert.ok(all.some((n) => n.name === "Icono" && n.visible === false));
  assert.ok(all.some((n) => n.type === "ellipse"), "el icono intercambiado se pinta");
  assert.ok(all.some((n) => n.name === "Fondo" && n.fill === "#00ff00"));
});

test("detachOps conserva propValues de una instancia real en un slot", () => {
  const doc = applyOps(fixture(), [{ op: "insert", parent: "b1/sm-actions", node: { type: "instance", id: "inner", ref: "md", propValues: { label: "Dentro" } } }]).doc;
  const after = applyOps(doc, detachOps(doc, "b1")).doc;
  assert.deepEqual(node(after, "inner").propValues, { label: "Dentro" });
  assert.equal(node(after, "inner").type, "instance");
});
