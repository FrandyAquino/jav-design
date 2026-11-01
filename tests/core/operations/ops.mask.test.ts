import assert from "node:assert/strict";
import { test } from "node:test";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { ungroupOps } from "../../../src/core/operations/edit.ts";
import { MASK_OVERRIDE_WARNING } from "../../../src/core/model/mask.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

const IMG = "data:image/png;base64,iVBORw0KGgo=";
const LOST = (name: string) => `La máscara «${name}» dejó de serlo: ya no es la capa de abajo de un grupo`;

/** Grupo de máscara `mg` (estrella `mm` abajo, rect `mc` e imagen `mi`), componente `comp` e instancia `inst`. */
function doc(): JavDocument {
  return applyOps(starterDocument(), [
    {
      op: "insert",
      node: {
        type: "group", id: "mg", name: "Grupo de máscara", x: 100, y: 100,
        children: [
          { type: "star", id: "mm", name: "Forma", x: 0, y: 0, width: 50, height: 50, mask: true },
          { type: "rect", id: "mc", x: 0, y: 0, width: 80, height: 80 },
          { type: "image", id: "mi", src: IMG, x: 10, y: 10, width: 20, height: 20 },
        ],
      },
    },
    {
      op: "insert",
      node: {
        type: "frame", id: "comp", reusable: true, x: 0, y: 1000, width: 100, height: 100,
        children: [{ type: "rect", id: "comp-r", width: 10, height: 10 }],
      },
    },
    { op: "insert", node: { type: "instance", id: "inst", ref: "comp", x: 300, y: 1000 } },
  ]).doc;
}

const node = (d: JavDocument, id: string): JavNode | undefined => locate(d, id)?.node;
const hasMask = (d: JavDocument, id: string) => Object.hasOwn(node(d, id)!, "mask");

test("insert: la máscara del primer hijo de un grupo se conserva sin avisos", () => {
  const d = doc();
  assert.equal(node(d, "mm")!.mask, true);
});

test("update: mask y crop por tipo; null los borra", () => {
  const d = doc();
  const ok = applyOps(d, [
    { op: "update", id: "mi", props: { crop: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } } },
    { op: "update", id: "mm", props: { mask: null } },
  ]).doc;
  assert.deepEqual(node(ok, "mi")!.crop, { x: 0.1, y: 0.1, w: 0.5, h: 0.5 });
  assert.equal(hasMask(ok, "mm"), false);
  const cleared = applyOps(ok, [{ op: "update", id: "mi", props: { crop: null } }]).doc;
  assert.equal(Object.hasOwn(node(cleared, "mi")!, "crop"), false);

  assert.throws(() => applyOps(d, [{ op: "update", id: "mc", props: { crop: { x: 0, y: 0, w: 1, h: 1 } } }]), /props: "crop" solo vale en nodos image/);
  assert.throws(() => applyOps(d, [{ op: "update", id: "mg", props: { mask: true } }]), /props: "mask" solo vale en rect, ellipse, path, polygon, star e image/);
  assert.throws(() => applyOps(d, [{ op: "update", id: "comp", props: { mask: true } }]), /"mask" solo vale/);
  assert.throws(() => applyOps(d, [{ op: "update", id: "mi", props: { crop: { x: 0.9, y: 0, w: 0.5, h: 1 } } }]), /props\.crop: x, y, w y h van de 0 a 1/);
});

test("update en un path, polygon y star: mask no choca con las claves de vector", () => {
  const d = applyOps(doc(), [
    { op: "insert", node: { type: "group", id: "pg", children: [
      { type: "path", id: "p", paths: "M0 0 L10 0 L10 10 Z" },
      { type: "rect", id: "pr", width: 5, height: 5 },
    ] } },
    { op: "update", id: "p", props: { mask: true } },
  ]);
  assert.equal(node(d.doc, "p")!.mask, true);
  assert.deepEqual(d.warnings, []);
  // Las demás claves de vector se siguen comprobando.
  assert.throws(() => applyOps(d.doc, [{ op: "update", id: "p", props: { mask: true, text: "x" } }]), /un path no admite "text"/);
});

test("reordenar la máscara fuera del índice 0 la quita con aviso", () => {
  const { doc: after, warnings, changed } = applyOps(doc(), [{ op: "move", id: "mm", parent: "mg", index: 2 }]);
  assert.equal(hasMask(after, "mm"), false);
  assert.deepEqual(warnings, [LOST("Forma")]);
  assert.ok(changed.includes("mm"));
});

test("subir otra capa al índice 0 también la quita", () => {
  const { doc: after, warnings } = applyOps(doc(), [{ op: "move", id: "mi", parent: "mg", index: 0 }]);
  assert.equal(hasMask(after, "mm"), false);
  assert.deepEqual(warnings, [LOST("Forma")]);
});

test("sacar la máscara del grupo la quita", () => {
  const { doc: after, warnings } = applyOps(doc(), [{ op: "move", id: "mm", parent: null }]);
  assert.equal(hasMask(after, "mm"), false);
  assert.deepEqual(warnings, [LOST("Forma")]);
});

test("desagrupar quita la máscara; deshacer (el documento anterior) la conserva", () => {
  const before = doc();
  const snapshot = structuredClone(before);
  const { doc: after, warnings } = applyOps(before, ungroupOps(before, "mg", {}));
  assert.equal(node(after, "mg"), undefined);
  assert.equal(hasMask(after, "mm"), false);
  assert.deepEqual(warnings, [LOST("Forma")]);
  assert.deepEqual(before, snapshot);
  assert.equal(node(before, "mm")!.mask, true);
});

test("insert de una máscara fuera de un grupo: se inserta sin mask y con aviso", () => {
  const { doc: after, warnings } = applyOps(doc(), [{ op: "insert", node: { type: "ellipse", id: "e", mask: true } }]);
  assert.equal(hasMask(after, "e"), false);
  assert.deepEqual(warnings, [LOST("Elipse")]);
});

test("duplicate: el grupo entero conserva la máscara; la máscara sola, no", () => {
  const whole = applyOps(doc(), [{ op: "duplicate", id: "mg", as: "copy" }]);
  const copy = node(whole.doc, whole.bindings.copy)!;
  assert.equal(copy.children![0].mask, true);
  assert.deepEqual(whole.warnings, []);
  const alone = applyOps(doc(), [{ op: "duplicate", id: "mm", parent: null, as: "solo" }]);
  assert.equal(hasMask(alone.doc, alone.bindings.solo), false);
  assert.deepEqual(alone.warnings, [LOST("Forma")]);
});

test("overrides: mask se quita con aviso; crop se valida por tipo", () => {
  const { doc: after, warnings } = applyOps(doc(), [{ op: "update", id: "inst/comp-r", props: { mask: true, fill: "#ff0000" } }]);
  assert.deepEqual(node(after, "inst")!.overrides, { "comp-r": { fill: "#ff0000" } });
  assert.deepEqual(warnings, [MASK_OVERRIDE_WARNING]);
  const only = applyOps(doc(), [{ op: "update", id: "inst/comp-r", props: { mask: true } }]).doc;
  assert.equal(Object.hasOwn(node(only, "inst")!, "overrides"), false);
  assert.throws(
    () => applyOps(doc(), [{ op: "update", id: "inst/comp-r", props: { crop: { x: 0, y: 0, w: 1, h: 1 } } }]),
    /"crop" solo vale en nodos image/,
  );
  // Un parche guardado a mano (sin pasar por update) lo rechaza la comprobación final de overrides.
  assert.throws(
    () => applyOps(doc(), [{ op: "update", id: "inst", props: { overrides: { "comp-r": { crop: { x: 0, y: 0, w: 1, h: 1 } } } } }]),
    /overrides\.comp-r: "crop" solo vale en nodos image/,
  );
});

test("un documento sin crop ni mask no cambia por la normalización", () => {
  const base = applyOps(starterDocument(), [
    { op: "insert", node: { type: "group", id: "g", x: 0, y: 0, children: [
      { type: "rect", id: "a", x: 0, y: 0, width: 10, height: 10 },
      { type: "image", id: "b", src: IMG, x: 5, y: 5, width: 10, height: 10 },
    ] } },
  ]).doc;
  const ops: Op[] = [{ op: "update", id: "a", props: { fill: "#00ff00" } }];
  const { doc: after, changed, warnings } = applyOps(base, ops);
  assert.deepEqual(changed, ["a"]);
  assert.deepEqual(warnings, []);
  const strip = (d: JavDocument) => ({ ...d, meta: { ...d.meta, updatedAt: "" } });
  const expected = structuredClone(base);
  node(expected, "a")!.fill = "#00ff00";
  assert.deepEqual(strip(after), strip(expected));
  let extra = false;
  for (const page of after.pages) {
    const visit = (list: JavNode[]) => list.forEach((n) => {
      if ("mask" in n || "crop" in n) extra = true;
      if (n.children) visit(n.children);
    });
    visit(page.children);
  }
  assert.equal(extra, false);
});
