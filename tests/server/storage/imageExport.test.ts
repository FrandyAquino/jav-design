import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ExportPathError } from "../../../src/server/storage/exports.ts";
import { imageTarget, inlineImage, presentationTarget, writeImage } from "../../../src/server/storage/imageExport.ts";

const root = mkdtempSync(join(tmpdir(), "jav-image-export-"));
const b64 = (s: string) => Buffer.from(s).toString("base64");

test("jav_export_image siempre escribe en el sandbox, también con rutas absolutas", () => {
  assert.equal(imageTarget(undefined, "png", root), null);
  assert.equal(imageTarget("/Users/x/hero.png", "png", root), join(root, "Users/x/hero.png"));
  assert.throws(() => imageTarget("../../fuera.png", "png", root), ExportPathError);
});

test("un PDF necesita path: pedido explícito o ajuste guardado en la capa", () => {
  assert.throws(() => imageTarget(undefined, "pdf", root), /PDF necesita path/);
  assert.throws(() => inlineImage({ format: "pdf", pdf: b64("%PDF") }, root), /PDF necesita path/);
  assert.equal(inlineImage({ format: "webp", data: "AAA" }, root), "AAA");
});

test("la extensión se valida contra el formato que resolvió el render, no el pedido", async () => {
  // La capa guarda WebP: un path .png no puede llevar dentro un WebP.
  await assert.rejects(writeImage(join(root, "hero.png"), { format: "webp", data: b64("webp") }, false, root), /extensión no permitida/);
  const pdf = join(root, "deck.pdf");
  assert.equal(await writeImage(pdf, { format: "pdf", pdf: b64("%PDF-1.4") }, false, root), 8);
  assert.equal(readFileSync(pdf, "utf8"), "%PDF-1.4");
  // Reemplazar un binario existente exige overwrite.
  await assert.rejects(writeImage(pdf, { format: "pdf", pdf: b64("%PDF-1.5") }, false, root));
  await writeImage(pdf, { format: "pdf", pdf: b64("%PDF-1.5") }, true, root);
  assert.equal(readFileSync(pdf, "utf8"), "%PDF-1.5");
  await assert.rejects(writeImage(join(root, "x.jpg"), { format: "jpeg" }, false, root), /no devolvió la imagen/);
});

test("jav_export_presentation: path obligatorio, .pdf y siempre en el sandbox", () => {
  assert.equal(presentationTarget("decks/q3.pdf", root), join(root, "decks/q3.pdf"));
  assert.equal(presentationTarget("/Users/x/Q3.PDF", root), join(root, "Users/x/Q3.PDF"));
  assert.throws(() => presentationTarget(undefined, root), /falta path/);
  assert.throws(() => presentationTarget("", root), /falta path/);
  assert.throws(() => presentationTarget("deck.png", root), /se exporta como \.pdf/);
  assert.throws(() => presentationTarget("../../fuera.pdf", root), ExportPathError);
});
