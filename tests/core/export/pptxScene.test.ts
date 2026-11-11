import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePptxScene, PPTX_LIMITS, pptxDocumentJson } from "../../../src/core/export/pptxScene.ts";
export const fixture = () => ({ docId: "fixture", pageId: "p", revision: "r1", documentHash: "a".repeat(64), slides: [{ id: "s", name: "Portada", width: 1280, height: 720, objects: [{ kind: "text", name: "Título", x: 64, y: 64, width: 1100, height: 80, rotation: 0, opacity: 1, text: "Editable & real", fontFace: "Arial", fontSize: 44, color: "123456", bold: true, italic: false, align: "left" }] }], warnings: [] });
test("escena PPTX acotada y sin rutas ni URLs de imagen", () => {
  assert.equal(parsePptxScene(fixture()).slides[0]!.objects[0]!.kind, "text");
  const bad = fixture();
  bad.slides[0]!.width = Infinity;
  assert.throws(() => parsePptxScene(bad));
  assert.throws(() => parsePptxScene({ ...fixture(), slides: Array(PPTX_LIMITS.slides + 1).fill(fixture().slides[0]) }));
  assert.throws(() => parsePptxScene({ ...fixture(), slides: [{ ...fixture().slides[0], objects: [{ kind: "image", name: "Hostil", x: 0, y: 0, width: 1, height: 1, rotation: 0, opacity: 1, data: "https://example.com/private" }] }] }));
});
test("huella canónica conserva arrays e ignora el orden de claves reconstruidas por deltas", () => {
  assert.equal(pptxDocumentJson({ z: 1, children: [{ b: 2, a: 1 }], fill: "red" }), pptxDocumentJson({ fill: "red", children: [{ a: 1, b: 2 }], z: 1 }));
  assert.notEqual(pptxDocumentJson([1, 2]), pptxDocumentJson([2, 1]));
});
test("escena rechaza controles XML y suma de objetos antes de clonar", () => {
  const bad = fixture(); bad.slides[0]!.objects[0]!.text = "inválido\u0000";
  assert.throws(() => parsePptxScene(bad));
  const many = { ...fixture(), slides: [{ ...fixture().slides[0], objects: Array(PPTX_LIMITS.objects + 1).fill(fixture().slides[0]!.objects[0]) }] };
  assert.throws(() => parsePptxScene(many), /Demasiados objetos/);
});
