import { componentUses } from "../../../src/core/model/componentProps.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { bindProps } from "../../../src/core/render/bindings.ts";
import { expandInstance, findResolved } from "../../../src/core/render/resolve.ts";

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
const find = (root: JavNode, id: string): JavNode | undefined => {
  if (root.id === id) return root;
  for (const c of root.children ?? []) {
    const hit = find(c, id);
    if (hit) return hit;
  }
  return undefined;
};
const expanded = (doc: JavDocument, id = "b1") => expandInstance(doc, node(doc, id))!;
function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

test("bindProps · default sin valores; visible, texto y ref con valores", () => {
  const doc = fixture();
  const base = expanded(doc);
  assert.equal(find(base, "b1/sm-label")?.text, "Comprar");
  assert.notEqual(find(base, "b1/sm-icon")?.visible, false);
  assert.ok(find(base, "b1/sm-icon/ico-arrow-r"), "pinta la flecha por defecto");

  const set = applyOps(doc, [{ op: "setInstance", id: "b1", props: { label: "Pagar", showIcon: false, icon: "ico-heart" } }]).doc;
  const exp = expanded(set);
  assert.equal(find(exp, "b1/sm-label")?.text, "Pagar");
  assert.equal(find(exp, "b1/sm-icon")?.visible, false);
  assert.ok(find(exp, "b1/sm-icon/ico-heart-e"), "intercambiado por el corazón");
  assert.equal(find(exp, "b1/sm-icon/ico-arrow-r"), undefined);
  assert.equal(findResolved(set, "b1/sm-label")?.text, "Pagar");
});

test("bindProps · el override gana a la prop y la prop al default (D7)", () => {
  const doc = fixture();
  const raw = structuredClone(doc);
  const b1 = node(raw, "b1");
  b1.propValues = { label: "Prop" };
  b1.overrides = { "sm-label": { text: "Override" } };
  assert.equal(find(expanded(raw), "b1/sm-label")?.text, "Override");
  delete b1.overrides;
  assert.equal(find(expanded(raw), "b1/sm-label")?.text, "Prop");
  delete b1.propValues;
  assert.equal(find(expanded(raw), "b1/sm-label")?.text, "Comprar");
  // El componente principal pinta el valor de su capa, no el default.
  const changed = applyOps(doc, [{ op: "update", id: "sm-label", props: { text: "Capa" } }]).doc;
  assert.equal(node(changed, "sm-label").text, "Capa");
  assert.equal(find(expanded(changed), "b1/sm-label")?.text, "Comprar");
});

test("bindProps · anidadas aplican sus propias propiedades y no las de fuera", () => {
  const doc = applyOps(fixture(), [
    {
      op: "insert",
      node: {
        type: "frame", id: "chip", name: "Chip", reusable: true, x: 3000, width: 40, height: 20,
        componentProps: [{ id: "label", name: "Etiqueta", type: "text", default: "Chip" }],
        children: [{ type: "text", id: "chip-t", text: "Chip", bind: { text: "label" } }],
      },
    },
    { op: "insert", parent: "sm", node: { type: "instance", id: "sm-chip", name: "Chip", ref: "chip", propValues: { label: "Interno" } } },
    { op: "setInstance", id: "b1", props: { label: "Fuera" } },
  ]).doc;
  const exp = expanded(doc);
  assert.equal(find(exp, "b1/sm-label")?.text, "Fuera");
  assert.equal(find(exp, "b1/sm-chip/chip-t")?.text, "Interno");
});

test("bindProps · ref que no es componente o en ciclo → la capa o inerte", () => {
  const raw = structuredClone(fixture());
  node(raw, "b1").propValues = { icon: "nope" };
  assert.ok(find(expanded(raw), "b1/sm-icon/ico-arrow-r"), "valor inválido: el default");
  node(raw, "b1").propValues = { icon: "sm" };
  const icon = find(expanded(raw), "b1/sm-icon")!;
  assert.equal(icon.type, "frame");
  assert.equal(icon.ref, undefined);
  assert.equal(icon.children, undefined);
  // Default roto: se queda el ref de la capa.
  const broken = structuredClone(fixture());
  const defs = node(broken, "set").componentProps!;
  (defs[2] as { default: string }).default = "nope";
  assert.ok(find(expanded(broken), "b1/sm-icon/ico-arrow-r"));
});

test("bindProps · no muta el documento (congelado)", () => {
  const doc = applyOps(fixture(), [
    { op: "setInstance", id: "b1", props: { label: "Pagar", showIcon: false, icon: "ico-heart" } },
    { op: "update", id: "b1/sm-bg", props: { fill: "#00ff00" } },
  ]).doc;
  const before = structuredClone(doc);
  deepFreeze(doc);
  const exp = expanded(doc);
  assert.equal(find(exp, "b1/sm-label")?.text, "Pagar");
  assert.deepEqual(doc, before);
  // Llamada directa: solo escribe en el clon.
  const clone = structuredClone(exp);
  bindProps(doc, node(doc, "b1"), node(doc, "sm"), clone);
  assert.deepEqual(doc, before);
});

test("bindProps · documento sin vínculos: mismo árbol (los propValues sin vínculos no pintan nada)", () => {
  const doc = applyOps(blankDocument("Sin vínculos"), [
    { op: "insert", node: { type: "frame", id: "card", name: "Tarjeta", reusable: true, width: 100, height: 50, componentProps: [{ id: "label", name: "Etiqueta", type: "text", default: "A" }], children: [{ type: "text", id: "card-t", text: "Hola" }] } },
    { op: "insert", node: { type: "instance", id: "c1", ref: "card", x: 200 } },
    { op: "insert", node: { type: "instance", id: "c2", ref: "card", x: 200, propValues: { label: "B" } } },
  ]).doc;
  const plain = expandInstance(doc, node(doc, "c1"))!;
  assert.deepEqual(plain, {
    id: "c1", type: "frame", name: "Tarjeta", width: 100, height: 50, x: 200,
    componentProps: [{ id: "label", name: "Etiqueta", type: "text", default: "A" }],
    children: [{ id: "c1/card-t", type: "text", text: "Hola" }],
  });
  const withValues = expandInstance(doc, node(doc, "c2"))!;
  assert.deepEqual({ ...withValues, id: "c1", children: withValues.children!.map((c) => ({ ...c, id: c.id.replace("c2/", "c1/") })) }, plain);
});

test("un componente elegido en una propiedad de intercambio, o por defecto en ella, cuenta como usado", () => {
  const doc = applyOps(fixture(), [{ op: "setInstance", id: "b1", props: { icon: "ico-heart" } } as never]).doc;
  assert.equal(componentUses(doc, "ico-heart"), 1);
  assert.throws(() => applyOps(doc, [{ op: "update", id: "ico-heart", props: { reusable: null }, expectedUnused: true }]), /Alguien acaba de usar/);
  assert.equal(componentUses(fixture(), "ico-heart"), 0);
});
