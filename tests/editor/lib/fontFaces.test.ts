import assert from "node:assert/strict";
import { test } from "node:test";
import type { DocumentFont, JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { googleFont } from "../../../src/core/render/googleFonts.ts";
import { availableWeights, usedFonts } from "../../../src/core/render/typography.ts";
import {
  documentFamilies,
  documentFontFaceCss,
  familyOfCss,
  googleSlugsToLoad,
  needsGoogleCatalog,
  scopePreviewCss,
  unicodeRangeOf,
} from "../../../src/editor/lib/fontFaces.ts";

// Cabecera WOFF2 válida en base64 ("wOF2" + relleno): basta para el CSS, que no decodifica.
const WOFF2 = "d09GMgABAAAAAA==";
const font = (family: string, weight = 400, style: DocumentFont["style"] = "normal", format: DocumentFont["format"] = "woff2"): DocumentFont => ({
  family,
  weight,
  style,
  format,
  data: WOFF2,
});
const text = (id: string, fontFamily?: string, extra: Partial<JavNode> = {}): JavNode => ({ id, type: "text", text: "Hola", ...(fontFamily ? { fontFamily } : {}), ...extra });

function doc(children: JavNode[], fonts?: Record<string, DocumentFont>): JavDocument {
  return {
    format: "jav",
    version: 2,
    name: "Prueba",
    variables: {},
    pages: [{ id: "p1", name: "Página 1", children: [{ id: "f", type: "frame", x: 0, y: 0, width: 400, height: 400, children }] }],
    ...(fonts ? { fonts } : {}),
    meta: { createdWith: "Jav Design", createdAt: "2026-10-30", updatedAt: "2026-10-30" },
  };
}

const isGoogle = (family: string) => googleFont(family)?.slug;

test("documentFontFaceCss: un @font-face por archivo, con comillas solo en familias validadas", () => {
  const css = documentFontFaceCss({
    "f-000000000001": font("Acme Sans", 700, "italic"),
    "f-000000000002": font("Acme Sans", 400, "normal", "ttf"),
  });
  const rules = css.split("\n");
  assert.equal(rules.length, 2);
  assert.match(rules[0], /^@font-face\{font-family:"Acme Sans";font-style:italic;font-weight:700;font-display:swap;src:url\(data:font\/woff2;base64,d09GMgABAAAAAA==\) format\("woff2"\);\}$/);
  assert.match(rules[1], /src:url\(data:font\/ttf;base64,[^)]+\) format\("truetype"\)/);
});

test("documentFontFaceCss: descarta lo que no cuadra sin romper el CSS", () => {
  const bad = {
    "f-000000000001": font('Evil"; } body { color: red'),
    "f-000000000002": font("$var"),
    "f-000000000003": { ...font("Ok"), weight: 1001 },
    "f-000000000004": { ...font("Ok"), style: "oblique" as DocumentFont["style"] },
    "f-000000000005": { ...font("Ok"), format: "svg" as DocumentFont["format"] },
    "f-000000000006": { ...font("Ok"), data: "abc) ; x" },
    "f-000000000007": { ...font("Ok"), weightRange: [100, "900; } body {}"] as unknown as DocumentFont["weightRange"] },
  };
  assert.equal(documentFontFaceCss(bad), "");
  assert.equal(documentFontFaceCss(undefined), "");
  assert.equal(documentFontFaceCss({}), "");
});

test("la cara variable se imprime una vez y el selector incluye su peso intermedio actual", () => {
  const fonts = { "f-000000000001": { ...font("Acme Sans"), weightRange: [100, 900] as [number, number] } };
  const css = documentFontFaceCss(fonts);
  assert.match(css, /font-weight:100 900;/);
  assert.equal(css.match(/data:font\/woff2/g)?.length, 1);
  assert.deepEqual(availableWeights(doc([], fonts), "Acme Sans", 450), [100, 200, 300, 400, 450, 500, 600, 700, 800, 900]);
});

test("documentFamilies: sin repetidos ni distinguir mayúsculas", () => {
  assert.deepEqual(documentFamilies({ fonts: { a: font("Acme Sans"), b: font("acme sans", 700), c: font("Otra") } }), ["Acme Sans", "Otra"]);
  assert.deepEqual(documentFamilies({}), []);
});

test("googleSlugsToLoad: solo Google, sin Inter, sin propias ni del sistema", () => {
  const d = doc(
    [text("a", "Roboto"), text("b", "Inter"), text("c", "Helvetica Neue"), text("d", "Lobster"), text("e"), text("g", "Playfair Display", { fontWeight: 700 }), text("h", "roboto")],
    { "f-000000000001": font("Lobster") },
  );
  assert.deepEqual(googleSlugsToLoad(d, isGoogle, usedFonts(d)), ["playfair-display", "roboto"]);
});

test("googleSlugsToLoad: recorre instancias y resuelve $variables", () => {
  const card: JavNode = { id: "card", type: "frame", reusable: true, width: 100, height: 100, children: [text("card-title", "Lora")] };
  const d = doc([card, { id: "i1", type: "instance", ref: "card", overrides: { "card-title": { fontFamily: "Oswald" } } }, text("v", "$titulo")]);
  d.variables = { titulo: { type: "string", value: "Merriweather" } } as JavDocument["variables"];
  assert.deepEqual(googleSlugsToLoad(d, isGoogle, usedFonts(d)), ["lora", "merriweather", "oswald"]);
});

test("googleSlugsToLoad: ignora slugs raros devueltos por isGoogle", () => {
  assert.deepEqual(googleSlugsToLoad({}, () => "../x", ["Roboto"]), []);
});

test("needsGoogleCatalog: la caché por raíz depende de las fuentes propias del documento", () => {
  const root = text("a", "Acme Sans");
  // Misma raíz (mismo objeto) en dos documentos: con la fuente propia no hace falta el catálogo; sin ella, sí.
  assert.equal(needsGoogleCatalog(doc([root], { "f-000000000001": font("Acme Sans") })), false);
  assert.equal(needsGoogleCatalog(doc([root])), true);
  assert.equal(needsGoogleCatalog(doc([root], { "f-000000000001": font("Acme Sans") })), false);
});

test("needsGoogleCatalog: solo si hay familias que no son Inter ni propias", () => {
  assert.equal(needsGoogleCatalog(doc([text("a"), text("b", "inter")])), false);
  assert.equal(needsGoogleCatalog(doc([text("a", "Acme Sans")], { "f-000000000001": font("Acme Sans") })), false);
  assert.equal(needsGoogleCatalog(doc([text("a", "Roboto")])), true);
  assert.equal(needsGoogleCatalog(doc([text("a", "$titulo")])), true);
  assert.equal(needsGoogleCatalog(doc([{ id: "i", type: "instance", ref: "x", overrides: { t: { fontFamily: "Lora" } } }])), true);
});

test("vista previa acotada a los glifos del nombre", () => {
  assert.equal(unicodeRangeOf("Abba"), "U+41, U+61, U+62");
  const css = '@font-face {\n  font-family: "Roboto";\n  font-style: normal;\n  src: url(/api/fonts/google/files/x.woff2) format("woff2");\n}\n';
  const scoped = scopePreviewCss(css, "Roboto");
  assert.match(scoped, /unicode-range: U\+52, U\+62, U\+6F, U\+74;\n\}/);
  assert.equal(familyOfCss(css), "Roboto");
  assert.equal(familyOfCss("body{}"), undefined);
});
