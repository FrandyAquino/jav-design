import { test } from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serializePptx } from "../../../src/server/export/pptx.ts";
import type { PptxScene } from "../../../src/core/export/pptxScene.ts";

export const pptxFixture = (): PptxScene => ({ docId: "fixture", pageId: "p", revision: "r1", documentHash: "a".repeat(64), warnings: [], slides: [
  { id: "s1", name: "Portada", width: 1280, height: 720, objects: [
    { kind: "shape", name: "Fondo", x: 0, y: 0, width: 1280, height: 720, rotation: 0, opacity: 1, shape: "rect", fill: "123456" },
    { kind: "text", name: "Título", x: 64, y: 64, width: 1100, height: 80, rotation: 15, opacity: 1, text: "Editable & real", fontFace: "Arial", fontSize: 44, color: "FFFFFF", bold: true, italic: false, align: "left" },
    { kind: "shape", name: "Círculo", x: 64, y: 200, width: 100, height: 100, rotation: 0, opacity: 0.5, shape: "ellipse", fill: "FF0000", stroke: "00FF00", strokeWidth: 2 },
    { kind: "image", name: "Imagen", x: 200, y: 200, width: 100, height: 100, rotation: 0, opacity: 1, data: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a/QsAAAAASUVORK5CYII=" },
  ] }, { id: "s2", name: "Otra proporción", width: 800, height: 800, objects: [] },
] });
test("PPTX tiene texto, formas e imágenes nativas, orden, color, rotación, tamaño y notas solo opt-in", async () => {
  const out = await serializePptx(pptxFixture());
  const zip = await JSZip.loadAsync(out.data);
  const slide = await zip.file("ppt/slides/slide1.xml")!.async("string");
  assert.match(slide, /Editable &amp; real/); assert.match(slide, /<p:sp>/); assert.match(slide, /<p:pic>/);
  assert.match(slide, /prst="ellipse"/); assert.match(slide, /val="123456"/); assert.match(slide, /rot="900000"/);
  assert.ok(slide.indexOf("Fondo") < slide.indexOf("Título"));
  assert.match(await zip.file("ppt/presentation.xml")!.async("string"), /<p:sldSz cx="12192000" cy="6858000"/);
  for (const f of Object.values(zip.files).filter((f) => f.name.endsWith(".xml"))) assert.doesNotMatch(await f.async("string"), /CANARIO_NOTAS/);
  assert.equal(out.warnings.length, 1);
  const withNotes = await serializePptx(pptxFixture(), new Map([["s1", "CANARIO_NOTAS"]]));
  const noted = await JSZip.loadAsync(withNotes.data);
  assert.match(await noted.file("ppt/notesSlides/notesSlide1.xml")!.async("string"), /CANARIO_NOTAS/);
  assert.doesNotMatch(await noted.file("ppt/slides/slide1.xml")!.async("string"), /CANARIO_NOTAS/);
  await writeFile(join(tmpdir(), "jav-pptx-editable-fixture.pptx"), withNotes.data);
});
test("PPTX rechaza URL, imagen fingida, objetos enormes y proporciones incompatibles", async () => {
  const bad = pptxFixture(); const image = bad.slides[0]!.objects[3]!; assert.equal(image.kind, "image");
  if (image.kind === "image") image.data = "https://example.com/no-network";
  await assert.rejects(serializePptx(bad));
  if (image.kind === "image") image.data = "data:image/png;base64,YWJjZA==";
  await assert.rejects(serializePptx(bad), /PNG inválida/);
  const huge = pptxFixture(); huge.slides[0]!.width = 1e9; await assert.rejects(serializePptx(huge));
});
