import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMetadata, renderModule } from "../../../scripts/gen-google-fonts.ts";
import {
  GOOGLE_FONTS,
  GOOGLE_FONT_COUNT,
  closestFamily,
  css2Url,
  fontSlug,
  googleFont,
  googleFontBySlug,
  searchGoogleFonts,
} from "../../../src/core/render/googleFonts.ts";

const font = (family: string) => {
  const f = googleFont(family);
  assert.ok(f, `falta ${family} en el catálogo`);
  return f;
};

test("catálogo: tamaño razonable, familias seguras y slugs únicos", () => {
  assert.ok(GOOGLE_FONT_COUNT > 1500, `solo ${GOOGLE_FONT_COUNT} familias`);
  assert.equal(GOOGLE_FONTS.length, GOOGLE_FONT_COUNT);
  assert.equal(new Set(GOOGLE_FONTS.map((f) => f.slug)).size, GOOGLE_FONT_COUNT);
  for (const f of GOOGLE_FONTS) {
    assert.match(f.family, /^[A-Za-z0-9 ._-]{1,64}$/);
    assert.match(f.slug, /^[a-z0-9-]{1,64}$/);
    assert.ok(f.weights.length > 0, f.family);
    assert.equal(f.italic, f.italicWeights.length > 0);
  }
  assert.deepEqual(GOOGLE_FONTS.map((f) => f.rank), GOOGLE_FONTS.map((_, i) => i));
});

test("googleFont sin distinguir mayúsculas y googleFontBySlug", () => {
  const roboto = font("roboto");
  assert.equal(roboto.family, "Roboto");
  assert.equal(googleFont("  ROBOTO "), roboto);
  assert.equal(googleFontBySlug("roboto"), roboto);
  assert.equal(googleFontBySlug("noto-sans-jp")?.family, "Noto Sans JP");
  assert.equal(googleFont("Robotto"), undefined);
  assert.equal(googleFont("__proto__"), undefined);
  assert.equal(googleFontBySlug("constructor"), undefined);
});

test("fontSlug", () => {
  assert.equal(fontSlug("Noto Sans JP"), "noto-sans-jp");
  assert.equal(fontSlug("  Playfair  Display "), "playfair-display");
  assert.equal(fontSlug("M PLUS 1p"), "m-plus-1p");
});

test("searchGoogleFonts: prefijo primero, luego palabra, luego subcadena; sin acentos ni mayúsculas", () => {
  const play = searchGoogleFonts("play");
  const firstNonPrefix = play.findIndex((f) => !f.family.toLowerCase().startsWith("play"));
  assert.ok(firstNonPrefix > 0);
  assert.ok(play.slice(firstNonPrefix).every((f) => !f.family.toLowerCase().startsWith("play")));
  assert.ok(play.some((f) => f.family === "Playfair Display"));
  assert.equal(searchGoogleFonts("robo")[0].family, "Roboto");
  assert.equal(searchGoogleFonts("RÓBO")[0].family, "Roboto");
  // "sans" es palabra en "Open Sans" y subcadena en "Nunitosans…"; las de prefijo van antes.
  const sans = searchGoogleFonts("sans", undefined, 50);
  assert.ok(sans[0].family.toLowerCase().startsWith("sans"));
  assert.equal(searchGoogleFonts("zzzzqq").length, 0);
  assert.equal(searchGoogleFonts("", undefined, 3).length, 3);
  assert.equal(searchGoogleFonts("")[0].rank, 0);
});

test("searchGoogleFonts: filtro por categoría y límite", () => {
  const mono = searchGoogleFonts("", "monospace");
  assert.ok(mono.length > 10);
  assert.ok(mono.every((f) => f.category === "monospace"));
  assert.ok(mono.some((f) => f.family === "Roboto Mono"));
  assert.equal(searchGoogleFonts("roboto", "serif").some((f) => f.family === "Roboto"), false);
  assert.equal(searchGoogleFonts("a", undefined, 5).length, 5);
});

test("css2Url: pesos, cursiva y text bien codificados", () => {
  const pd = font("Playfair Display");
  assert.equal(css2Url([{ font: pd, weights: [700] }]), "https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700&display=swap");
  assert.equal(
    css2Url([{ font: pd, weights: [700, 400], italic: true }]),
    "https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400;0,700;1,400;1,700&display=swap",
  );
  assert.equal(
    css2Url([{ font: pd, weights: [700], italic: true, normal: false }]),
    "https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@1,700&display=swap",
  );
  // Variable sin pesos pedidos → rango completo.
  assert.equal(
    css2Url([{ font: font("Roboto"), italic: true }]),
    "https://fonts.googleapis.com/css2?family=Roboto:ital,wght@0,100..900;1,100..900&display=swap",
  );
  // Varias familias y texto de vista previa.
  assert.equal(
    css2Url([{ font: font("Roboto"), weights: [400] }, { font: pd, weights: [400] }], { text: "Playfair Display" }),
    "https://fonts.googleapis.com/css2?family=Roboto:wght@400&family=Playfair+Display:wght@400&display=swap&text=Playfair+Display",
  );
  assert.ok(css2Url([{ font: pd }], { text: "a&b=c#" }).endsWith("&text=a%26b%3Dc%23"));
});

test("css2Url: familias estáticas solo piden estilos que existen", () => {
  const cardo = font("Cardo"); // normal 400/700, cursiva solo 400
  assert.equal(cardo.variable, false);
  assert.equal(
    css2Url([{ font: cardo, italic: true }]),
    "https://fonts.googleapis.com/css2?family=Cardo:ital,wght@0,400;0,700;1,400&display=swap",
  );
  // 650 no existe: el más cercano (700); cursiva 700 no existe → 400.
  assert.equal(
    css2Url([{ font: cardo, weights: [650], italic: true }]),
    "https://fonts.googleapis.com/css2?family=Cardo:ital,wght@0,700;1,400&display=swap",
  );
  const molle = font("Molle"); // solo cursiva
  assert.deepEqual(molle.normalWeights, []);
  assert.equal(css2Url([{ font: molle }]), "https://fonts.googleapis.com/css2?family=Molle:ital,wght@1,400&display=swap");
});

test("closestFamily: distancia ≤ 2", () => {
  assert.equal(closestFamily("Robotto"), "Roboto");
  assert.equal(closestFamily("roboto"), "Roboto");
  assert.equal(closestFamily("Playfar Dispay"), "Playfair Display");
  assert.equal(closestFamily("Helvetica Neue"), undefined);
  assert.equal(closestFamily(""), undefined);
});

test("generador: filas, categorías, máscaras, popularidad y slugs repetidos", () => {
  const families = Array.from({ length: 1000 }, (_, i) => ({ family: `Fam ${i}`, category: "Serif", popularity: 2000 + i, fonts: { "400": {} } }));
  const meta = {
    familyMetadataList: [
      ...families,
      { family: "Beta", category: "Sans Serif", popularity: 2, fonts: { "400": {}, "700": {}, "400i": {}, "1000": {} }, axes: [{ tag: "wght", min: 1, max: 1000 }] },
      { family: "Alpha", category: "Monospace", popularity: 1, fonts: { "300i": {} } },
      { family: 'Bad"Name', category: "Serif", popularity: 3, fonts: { "400": {} } },
    ],
  };
  const skipped: string[] = [];
  const rows = parseMetadata(`)]}'\n${JSON.stringify(meta)}`, (m) => skipped.push(m));
  assert.equal(skipped.length, 1);
  assert.deepEqual(rows[0], ["Alpha", 4, 0, 4, 0]);
  assert.deepEqual(rows[1], ["Beta", 0, 8 | 64, 8, 1]);
  assert.equal(rows.some((r) => r[0].includes('"')), false);
  assert.ok(renderModule(rows, "2026-01-01").includes('["Alpha",4,0,4,0],'));
  meta.familyMetadataList.push({ family: "Fam-0", category: "Serif", popularity: 9999, fonts: { "400": {} } });
  assert.throws(() => parseMetadata(JSON.stringify(meta), () => {}), /Slug repetido/);
  assert.throws(() => parseMetadata(JSON.stringify({ familyMetadataList: [] })), /inesperados/);
});
