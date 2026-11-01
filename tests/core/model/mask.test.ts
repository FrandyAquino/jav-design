import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CROP_TYPE_MESSAGE, cropMaskPropProblem, isMaskable, lostMaskWarning, MASK_OVERRIDE_WARNING, MASK_TYPE_MESSAGE, MASK_TYPES,
  maskOf, normalizeMasks, withoutMask,
} from "../../../src/core/model/mask.ts";
import { JavValidationError, parseNodeInput, parseUpdateProps, repairDocument, validateDocument } from "../../../src/core/model/schema.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

const IMG = "data:image/png;base64,iVBORw0KGgo=";
const D = "M0 0 L10 0 L10 10 Z";

test("MASK_TYPES e isMaskable", () => {
  assert.deepEqual([...MASK_TYPES], ["rect", "ellipse", "path", "polygon", "star", "image"]);
  for (const type of MASK_TYPES) assert.equal(isMaskable({ type }), true);
  for (const type of ["frame", "group", "text", "icon", "instance"]) assert.equal(isMaskable({ type }), false);
  assert.equal(isMaskable(null), false);
});

test("cropMaskPropProblem: por tipo; null y undefined siempre valen", () => {
  assert.equal(cropMaskPropProblem("image", { crop: { x: 0, y: 0, w: 1, h: 1 } }), null);
  assert.equal(cropMaskPropProblem("rect", { crop: { x: 0, y: 0, w: 1, h: 1 } }), CROP_TYPE_MESSAGE);
  assert.equal(CROP_TYPE_MESSAGE, '"crop" solo vale en nodos image');
  assert.equal(cropMaskPropProblem("text", { mask: true }), MASK_TYPE_MESSAGE);
  assert.equal(MASK_TYPE_MESSAGE, '"mask" solo vale en rect, ellipse, path, polygon, star e image');
  assert.equal(cropMaskPropProblem("group", { mask: false }), MASK_TYPE_MESSAGE);
  assert.equal(cropMaskPropProblem("path", { mask: true }), null);
  assert.equal(cropMaskPropProblem("frame", { crop: null, mask: null }), null);
  assert.equal(cropMaskPropProblem("frame", { crop: undefined }), null);
});

test("withoutMask no copia sin mask", () => {
  const props = { fill: "#fff" };
  assert.equal(withoutMask(props), props);
  assert.deepEqual(withoutMask({ fill: "#fff", mask: true }), { fill: "#fff" });
});

test("esquema: crop válido, inválido y en otro tipo", () => {
  const node = parseNodeInput({ type: "image", src: IMG, crop: { x: 0.1, y: 0.2, w: 0.5, h: 0.5 } });
  assert.deepEqual(node.crop, { x: 0.1, y: 0.2, w: 0.5, h: 0.5 });
  const range = /node\.crop: x, y, w y h van de 0 a 1, con w y h ≥ 0\.01 y x \+ w ≤ 1, y \+ h ≤ 1/;
  assert.throws(() => parseNodeInput({ type: "image", crop: { x: 0.6, y: 0, w: 0.5, h: 1 } }), range);
  assert.throws(() => parseNodeInput({ type: "image", crop: { x: 0, y: 0, w: 0.001, h: 1 } }), range);
  assert.throws(() => parseNodeInput({ type: "image", crop: { x: "0", y: 0, w: 1, h: 1 } }), /x, y, w y h van de 0 a 1/);
  assert.throws(() => parseNodeInput({ type: "image", crop: { x: 0, y: 0, w: 1, h: 1, z: 1 } }), JavValidationError);
  assert.throws(() => parseNodeInput({ type: "image", crop: [0, 0, 1, 1] }), range);
  assert.throws(() => parseNodeInput({ type: "rect", crop: { x: 0, y: 0, w: 1, h: 1 } }), /node: "crop" solo vale en nodos image/);
  assert.throws(() => parseNodeInput({ type: "path", paths: D, crop: { x: 0, y: 0, w: 1, h: 1 } }), /node: "crop" solo vale en nodos image/);
  // update: el esquema valida el valor (el tipo, applyOps); null lo borra.
  assert.deepEqual(parseUpdateProps({ crop: null }), { crop: null });
});

test("esquema: mask en tipos válidos e inválidos", () => {
  for (const node of [
    { type: "rect", mask: true },
    { type: "ellipse", mask: true },
    { type: "path", paths: D, mask: true },
    { type: "polygon", mask: true },
    { type: "star", mask: true },
    { type: "image", src: IMG, mask: true },
  ]) {
    assert.equal(parseNodeInput(node).mask, true, node.type);
  }
  for (const type of ["text", "frame", "icon"]) {
    assert.throws(() => parseNodeInput({ type, mask: true }), /"mask" solo vale en rect, ellipse, path, polygon, star e image/, type);
  }
  assert.throws(() => parseNodeInput({ type: "group", mask: true, children: [] }), /"mask" solo vale en rect/);
  assert.throws(() => parseNodeInput({ type: "instance", ref: "c", mask: true }), /"mask" solo vale en rect/);
  assert.throws(() => parseNodeInput({ type: "rect", mask: "sí" }), JavValidationError);
});

function maskDoc(): JavDocument {
  const doc = starterDocument();
  const group: JavNode = {
    id: "g",
    type: "group",
    children: [
      { id: "m", type: "path", paths: parseNodeInput({ type: "path", paths: D }).paths, mask: true, width: 10, height: 10 },
      { id: "img", type: "image", src: IMG, crop: { x: 0, y: 0, w: 0.5, h: 0.5 }, width: 10, height: 10 },
    ],
  };
  doc.pages[0].children.push(group);
  return doc;
}

test("validateDocument y repairDocument conservan mask y crop válidos", () => {
  const doc = maskDoc();
  const valid = validateDocument(structuredClone(doc));
  assert.equal(valid.pages[0].children.at(-1)!.children![0].mask, true);
  const copy = structuredClone(doc);
  assert.deepEqual(repairDocument(copy), []);
  assert.equal(copy.pages[0].children.at(-1)!.children![0].mask, true);
  assert.deepEqual(copy.pages[0].children.at(-1)!.children![1].crop, { x: 0, y: 0, w: 0.5, h: 0.5 });
});

test("repairDocument quita crop y mask de tipos que no los admiten", () => {
  const doc = starterDocument();
  doc.pages[0].children.push({ id: "t", type: "text", text: "hola", mask: true } as JavNode, { id: "r", type: "rect", crop: { x: 0, y: 0, w: 1, h: 1 } } as JavNode);
  const dropped = repairDocument(doc);
  assert.ok(dropped.includes("t.mask"));
  assert.ok(dropped.includes("r.crop"));
});

test("maskOf: primer hijo con mask de un grupo", () => {
  const doc = maskDoc();
  const g = doc.pages[0].children.at(-1)!;
  assert.equal(maskOf(g)?.id, "m");
  assert.equal(maskOf(g.children![1]), null);
  g.children![0].visible = false;
  assert.equal(maskOf(g)?.id, "m", "oculta sigue siendo la máscara (el render decide)");
  g.children!.reverse();
  assert.equal(maskOf(g), null);
});

test("normalizeMasks: quita las que no son el primer hijo de un grupo, con aviso", () => {
  const doc = maskDoc();
  const g = doc.pages[0].children.at(-1)!;
  g.children!.reverse();
  g.children![0].mask = false;
  doc.pages[0].children.push({ id: "suelta", type: "ellipse", name: "Óvalo", mask: true });
  const changed = new Set<string>();
  const warnings: string[] = [];
  normalizeMasks(doc, changed, warnings);
  assert.equal(Object.hasOwn(g.children![1], "mask"), false);
  assert.equal(g.children![0].mask, false, "mask: false en el primer hijo no se toca");
  assert.equal(Object.hasOwn(doc.pages[0].children.at(-1)!, "mask"), false);
  assert.deepEqual([...changed].sort(), ["m", "suelta"]);
  assert.deepEqual(warnings, [lostMaskWarning("Trazado"), lostMaskWarning("Óvalo")]);
  assert.equal(warnings[0], "La máscara «Trazado» dejó de serlo: ya no es la capa de abajo de un grupo");
});

test("normalizeMasks: quita mask de los overrides con un aviso por lote", () => {
  const doc = starterDocument();
  doc.pages[0].children.push(
    { id: "i1", type: "instance", ref: "c", overrides: { a: { mask: true }, b: { mask: false, fill: "#fff" } } },
    { id: "i2", type: "instance", ref: "c", overrides: { a: { mask: true } } },
  );
  const changed = new Set<string>();
  const warnings: string[] = [];
  normalizeMasks(doc, changed, warnings);
  const [i1, i2] = doc.pages[0].children.slice(-2);
  assert.deepEqual(i1.overrides, { b: { fill: "#fff" } });
  assert.equal(Object.hasOwn(i2, "overrides"), false);
  assert.deepEqual(warnings, [MASK_OVERRIDE_WARNING]);
  assert.deepEqual([...changed].sort(), ["i1", "i2"]);
});

test("normalizeMasks: un documento sin máscaras no cambia", () => {
  const doc = starterDocument();
  const before = structuredClone(doc);
  const changed = new Set<string>();
  const warnings: string[] = [];
  normalizeMasks(doc, changed, warnings);
  assert.deepEqual(doc, before);
  assert.equal(changed.size, 0);
  assert.deepEqual(warnings, []);
});
