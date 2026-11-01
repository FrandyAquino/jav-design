import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import type { JavDocument } from "../../../../src/core/model/types.ts";
import { applyOps, type Op } from "../../../../src/core/operations/ops.ts";
import { MASK_PROBLEMS } from "../../../../src/core/operations/mask.ts";
import { buildMenu, type MenuItem } from "../../../../src/editor/features/canvas/contextMenuModel.ts";
import { canMask, isMaskShortcut, maskKeys, maskState } from "../../../../src/editor/state/maskActions.ts";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const noParent = () => null;
const mask = (doc: JavDocument, selection: string[]): MenuItem | undefined => buildMenu(doc, selection, noParent, true).flat().find((i) => i.action === "mask");

function seed(): JavDocument {
  const ops: Op[] = [
    {
      op: "insert",
      parent: null,
      node: {
        id: "f",
        type: "frame",
        width: 600,
        height: 600,
        children: [
          { id: "shape", type: "rect", x: 0, y: 0, width: 100, height: 100 },
          { id: "photo", type: "image", x: 0, y: 0, width: 100, height: 100, src: PNG },
          { id: "label", type: "text", x: 0, y: 0, text: "Hola" },
          { id: "lock", type: "rect", x: 0, y: 0, width: 10, height: 10, locked: true },
        ],
      },
    },
    { op: "insert", parent: null, node: { id: "other", type: "rect", x: 700, y: 0, width: 10, height: 10 } },
    { op: "insert", parent: null, node: { id: "f2", type: "frame", width: 100, height: 100, children: [
      { id: "t0", type: "text", x: 0, y: 0, text: "abajo" },
      { id: "r0", type: "rect", x: 0, y: 0, width: 10, height: 10 },
    ] } },
  ];
  return applyOps(blankDocument("Prueba"), ops).doc;
}

test("maskKeys: ⌃⌘M en Mac y Ctrl+Alt+M fuera", () => {
  assert.equal(maskKeys(true), "Control+Meta+M");
  assert.equal(maskKeys(false), "Control+Alt+M");
});

test("isMaskShortcut: por código y con los modificadores exactos de cada sistema", () => {
  const e = (o: Partial<KeyboardEvent>) => ({ code: "KeyM", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...o });
  assert.equal(isMaskShortcut(e({ ctrlKey: true, metaKey: true }), true), true);
  assert.equal(isMaskShortcut(e({ metaKey: true }), true), false, "⌘M a secas es de Electron");
  assert.equal(isMaskShortcut(e({ ctrlKey: true, metaKey: true, altKey: true }), true), false);
  assert.equal(isMaskShortcut(e({ ctrlKey: true, altKey: true }), false), true);
  assert.equal(isMaskShortcut(e({ ctrlKey: true, metaKey: true }), false), false);
  assert.equal(isMaskShortcut(e({ ctrlKey: true, metaKey: true, code: "KeyN" }), true), false);
  assert.equal(isMaskShortcut(e({ ctrlKey: true, metaKey: true, shiftKey: true }), true), false);
});

test("menú: «Usar como máscara» con atajo y habilitada con forma abajo + capa encima", () => {
  const doc = seed();
  const m = mask(doc, ["shape", "photo"])!;
  assert.equal(m.label, "Usar como máscara");
  assert.equal(m.keys, maskKeys());
  assert.equal(m.disabled, undefined);
  assert.equal(canMask(doc, ["shape", "photo"]), true);
});

test("menú: desactivada con el motivo, en el orden de la spec", () => {
  const doc = seed();
  assert.equal(mask(doc, ["shape"])!.disabled, MASK_PROBLEMS.selection);
  assert.equal(mask(doc, ["shape", "other"])!.disabled, MASK_PROBLEMS.container);
  assert.equal(mask(doc, ["shape", "lock"])!.disabled, MASK_PROBLEMS.locked);
  assert.equal(mask(doc, ["t0", "r0"])!.disabled, MASK_PROBLEMS.type, "la de abajo es un texto");
  assert.equal(canMask(doc, ["shape"]), false);
});

test("menú: dentro de una instancia se explica y no se puede", () => {
  const doc = seed();
  assert.equal(mask(doc, ["f/shape", "f/photo"])!.disabled, MASK_PROBLEMS.instance);
});

test("tras usarla, la selección del grupo o de la máscara ofrece «Quitar máscara»", () => {
  const doc = applyOps(seed(), [{ op: "update", id: "shape", props: { mask: true } }]).doc;
  // `shape` es el primer hijo de un frame, no de un grupo: normalizeMasks la deja como capa normal.
  assert.equal(maskState(doc, ["shape"]).kind, "use");

  const grouped = applyOps(seed(), [
    { op: "insert", parent: null, node: { id: "g", type: "group", name: "Grupo de máscara", children: [
      { id: "m", type: "ellipse", x: 0, y: 0, width: 50, height: 50, mask: true },
      { id: "c", type: "rect", x: 0, y: 0, width: 80, height: 80 },
    ] } },
  ]).doc;
  for (const sel of [["m"], ["g"]]) {
    const item = mask(grouped, sel)!;
    assert.equal(item.label, "Quitar máscara");
    assert.equal(item.disabled, undefined);
    assert.deepEqual(maskState(grouped, sel), { kind: "remove", target: "m" });
  }
  assert.equal(canMask(grouped, ["g"]), false);
});

test("una capa que es la de abajo de un grupo se puede marcar sin crear grupo", () => {
  const doc = applyOps(seed(), [
    { op: "insert", parent: null, node: { id: "g2", type: "group", children: [
      { id: "b", type: "rect", x: 0, y: 0, width: 50, height: 50 },
      { id: "t", type: "text", x: 0, y: 0, text: "x" },
    ] } },
  ]).doc;
  assert.equal(mask(doc, ["b"])!.disabled, undefined);
  assert.equal(mask(doc, ["t"])!.disabled, MASK_PROBLEMS.selection);
});
