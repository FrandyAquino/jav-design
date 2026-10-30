import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { sniffFont } from "../../../../src/core/model/fontInfo.ts";
import type { DocumentFont } from "../../../../src/core/model/types.ts";
import { GOOGLE_FONTS, googleFont } from "../../../../src/core/render/googleFonts.ts";
import {
  UPLOAD_ERRORS,
  addButtonLabel,
  buildFontList,
  fileError,
  proposeUpload,
  previewsOffline,
  rankMatch,
  thousands,
  uploadError,
  uploadLimitError,
  windowRows,
  type FontListInput,
  type UploadEntry,
} from "../../../../src/editor/features/inspector/fontPickerModel.ts";

const face = (family: string, weight = 400, style: "normal" | "italic" = "normal", data = "d09GMgABAAA="): DocumentFont => ({ family, weight, style, format: "woff2", data });
const base = (over: Partial<FontListInput> = {}): FontListInput => ({
  used: ["Inter", "Roboto"],
  documentFonts: { "f-000000000001": face("Acme Sans"), "f-000000000002": face("Acme Sans", 700) },
  catalog: GOOGLE_FONTS,
  lookup: googleFont,
  query: "",
  origin: "all",
  ...over,
});

test("buildFontList: grupos en orden y Google con su total", () => {
  const list = buildFontList(base());
  const headers = list.rows.filter((r) => r.kind === "header").map((r) => r.label);
  assert.equal(headers[0], "En este documento");
  assert.equal(headers[1], "Fuentes propias");
  assert.match(headers[2], /^Google Fonts · \d/);
  assert.equal(list.googleCount, GOOGLE_FONTS.length);
  const used = list.options.filter((o) => o.group === "used").map((o) => [o.family, o.source]);
  assert.deepEqual(used, [["Acme Sans", "document"], ["Inter", "default"], ["Roboto", "google"]]);
  const custom = list.options.find((o) => o.group === "custom");
  assert.deepEqual(custom?.fontIds, ["f-000000000001", "f-000000000002"]);
  assert.equal(list.options.filter((o) => o.group === "google")[0].family, GOOGLE_FONTS[0].family, "Google por popularidad");
  assert.equal(new Set(list.rows.map((r) => r.key)).size, list.rows.length, "claves únicas");
});

test("buildFontList: sin fuentes propias no aparece su grupo; un sistema se etiqueta así", () => {
  const list = buildFontList(base({ documentFonts: {}, used: ["Helvetica Neue"] }));
  assert.ok(!list.rows.some((r) => r.kind === "header" && r.group === "custom"));
  assert.equal(list.options[0].source, "system");
});

test("buildFontList: filtros por origen y categoría", () => {
  const doc = buildFontList(base({ origin: "document" }));
  assert.ok(doc.options.every((o) => o.group !== "google"));
  assert.equal(doc.googleCount, 0);
  const google = buildFontList(base({ origin: "google" }));
  assert.ok(google.options.every((o) => o.group === "google"));
  const mono = buildFontList(base({ category: "monospace" }));
  assert.ok(mono.options.length > 0);
  assert.ok(mono.options.every((o) => o.category === "monospace"), "las propias y las del sistema no tienen categoría");
});

test("buildFontList: búsqueda sin acentos ni mayúsculas, prefijo primero y vacío", () => {
  const list = buildFontList(base({ query: "ROBO" }));
  const google = list.options.filter((o) => o.group === "google");
  assert.equal(google[0].family, "Roboto");
  assert.ok(google.every((o) => rankMatch(o.family, "robo") >= 0));
  assert.equal(list.options.find((o) => o.group === "used")?.family, "Roboto");
  const none = buildFontList(base({ query: "zzzz" }));
  assert.equal(none.options.length, 0);
  assert.equal(none.googleCount, 0);
  assert.equal(none.rows.length, 0, "sin coincidencias no quedan cabeceras sueltas");
});

test("rankMatch: prefijo, palabra, subcadena", () => {
  assert.equal(rankMatch("Playfair Display", "play"), 0);
  assert.equal(rankMatch("Playfair Display", "disp"), 1);
  assert.equal(rankMatch("Playfair Display", "fair"), 2);
  assert.equal(rankMatch("Playfair Display", "xyz"), -1);
  assert.equal(rankMatch("Bébé Neue", "bebe"), 0);
  assert.equal(rankMatch("Lo que sea", ""), 0);
});

test("windowRows: visibles ± overscan, sin salirse de los bordes", () => {
  assert.deepEqual(windowRows(0, 32, 320, 1000, 8), { start: 0, end: 18 });
  assert.deepEqual(windowRows(3200, 32, 320, 1000, 8), { start: 92, end: 118 });
  assert.deepEqual(windowRows(31_900, 32, 320, 1000, 8), { start: 988, end: 1000 });
  assert.deepEqual(windowRows(-50, 32, 320, 5, 8), { start: 0, end: 5 });
  assert.deepEqual(windowRows(0, 32, 320, 0, 8), { start: 0, end: 0 });
});

test("proposeUpload: desde las tablas del TTF y, si faltan, desde el nombre", () => {
  const ttf = new Uint8Array(readFileSync("tests/fixtures/fonts/acme-bold-italic.ttf"));
  const info = sniffFont(ttf);
  assert.ok(typeof info === "object");
  const fromTables = proposeUpload("cualquiera.ttf", info);
  assert.equal(fromTables.family, info.family);
  assert.equal(fromTables.weight, Math.min(900, Math.max(100, Math.round((info.weight ?? 400) / 100) * 100)));
  assert.equal(fromTables.italic, info.italic ?? false);
  assert.deepEqual(proposeUpload("AcmeSans-Bold.woff2", { format: "woff2" }), { family: "Acme Sans", weight: 700, italic: false });
  assert.deepEqual(proposeUpload("AcmeSans-LightItalic.woff", "invalid"), { family: "Acme Sans", weight: 300, italic: true });
});

test("fileError: cada error de lectura con su copy", () => {
  assert.equal(fileError("a.woff2", 10, { format: "woff2" }), null);
  assert.equal(fileError("falsa.ttf", 10, "invalid"), UPLOAD_ERRORS.invalid);
  assert.equal(UPLOAD_ERRORS.invalid, "El archivo no es una fuente válida (TTF, OTF, WOFF o WOFF2).");
  assert.equal(fileError("todas.ttc", 10, "collection"), "Las colecciones (.ttc) no se admiten: exporta cada estilo por separado.");
  assert.equal(fileError("a.ttf", 10, { format: "woff2" }), "La extensión no coincide con el contenido del archivo.");
  assert.equal(fileError("a.woff2", 5 * 1024 * 1024, { format: "woff2" }), "La fuente pesa más de 4 MB.");
});

const entry = (family: string, weight = 400, italic = false, error: string | null = null): UploadEntry => ({ family, weight, italic, error, bytes: 100 });

test("uploadError: familia inválida y duplicados en el documento o en el mismo envío", () => {
  const existing = [face("Acme Sans", 400)];
  const entries = [entry("Acme Sans", 400), entry("Acme Sans", 700), entry("Acme Sans", 700), entry("Mal<nombre>"), entry("$var"), entry("X", 400, false, UPLOAD_ERRORS.invalid)];
  assert.equal(uploadError(entries, 0, existing), "Ya existe «Acme Sans» 400 normal en este documento.");
  assert.equal(uploadError(entries, 1, existing), null);
  assert.equal(uploadError(entries, 2, existing), "Ya existe «Acme Sans» 700 normal en este documento.");
  assert.equal(uploadError(entries, 3, existing), "Familia: solo letras, números, espacios, puntos, _ y - (máx. 64).");
  assert.equal(uploadError(entries, 4, existing), UPLOAD_ERRORS.family);
  assert.equal(uploadError(entries, 5, existing), UPLOAD_ERRORS.invalid);
  assert.equal(uploadError([entry("acme sans", 400, true)], 0, existing), null, "la cursiva es otra cara");
});

test("uploadLimitError: 16 archivos y 24 MB", () => {
  const many = Array.from({ length: 15 }, (_, i) => face(`F${i}`));
  assert.equal(uploadLimitError(many, [100]), null);
  assert.equal(uploadLimitError(many, [100, 100]), "Este documento ya tiene 16 archivos de fuente; quita alguno antes.");
  assert.equal(uploadLimitError([], Array(7).fill(4 * 1024 * 1024)), "Las fuentes del documento superarían 24 MB.");
  assert.equal(uploadLimitError(many, []), null);
  assert.equal(addButtonLabel(1), "Añadir fuente");
  assert.equal(addButtonLabel(0), "Añadir fuente");
  assert.equal(addButtonLabel(3), "Añadir 3 fuentes");
});

test("thousands y previewsOffline", () => {
  assert.equal(thousands(1959), "1.959");
  assert.equal(thousands(12), "12");
  assert.equal(thousands(1234567), "1.234.567");
  const header = buildFontList(base()).rows.find((r) => r.kind === "header" && r.group === "google");
  assert.ok(header?.kind === "header");
  assert.match(header.label, /^Google Fonts · \d\.\d{3}$/);
  assert.equal(previewsOffline(1, 0), false, "un fallo suelto no avisa");
  assert.equal(previewsOffline(5, 1), true);
  assert.equal(previewsOffline(3, 20), false);
  assert.equal(previewsOffline(0, 0, false), true);
});
