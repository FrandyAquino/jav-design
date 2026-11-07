import assert from "node:assert/strict";
import { test } from "node:test";
import { coversAny, embeddedFaceCss, googleNeeds, matchWeight, parseCachedFaces, selectFaces, unicodeRanges, type CachedFace } from "../../../src/core/export/shareFonts.ts";
import { snapshotRoots } from "../../../src/core/export/shareHtml.ts";
import { rebuildGoogleCss } from "../../../src/server/storage/fontCache.ts";
import { richDocument } from "../../helpers/shareFixtures.ts";

const SOURCE = [
  "@font-face { font-family: 'Roboto'; font-style: normal; font-weight: 400; src: url(https://fonts.gstatic.com/s/roboto/a.woff2) format('woff2'); unicode-range: U+0000-00FF; }",
  "@font-face { font-family: 'Roboto'; font-style: normal; font-weight: 700; src: url(https://fonts.gstatic.com/s/roboto/b.woff2) format('woff2'); unicode-range: U+0000-00FF; }",
  "@font-face { font-family: 'Roboto'; font-style: normal; font-weight: 700; src: url(https://fonts.gstatic.com/s/roboto/c.woff2) format('woff2'); unicode-range: U+0400-04FF; }",
  "@font-face { font-family: 'Roboto'; font-style: italic; font-weight: 400; src: url(https://fonts.gstatic.com/s/roboto/d.woff2) format('woff2'); unicode-range: U+0000-00FF; }",
].join("\n");

test("parseCachedFaces lee la hoja que escribe la caché y descarta lo que no cuadra", () => {
  const css = rebuildGoogleCss(SOURCE, "Roboto").css;
  const faces = parseCachedFaces(css, "Roboto");
  assert.equal(faces.length, 4);
  assert.deepEqual(faces[0], { family: "Roboto", style: "normal", weight: [400, 400], unicodeRange: "U+0000-00FF", fileId: faces[0]!.fileId });
  assert.match(faces[0]!.fileId, /^[a-f0-9]{32}$/);
  // Otra familia, otra URL, propiedades extra o valores raros: fuera.
  const hostile = [
    '@font-face { font-family: "Roboto"; font-style: normal; font-weight: 400; src: url(https://evil.example/a.woff2) format("woff2"); }',
    '@font-face { font-family: "Otra"; font-style: normal; font-weight: 400; src: url(/api/fonts/google/files/0123456789abcdef0123456789abcdef.woff2) format("woff2"); }',
    '@font-face { font-family: "Roboto"; font-style: normal; font-weight: 400; src: url(/api/fonts/google/files/0123456789abcdef0123456789abcdef.woff2) format("woff2"); color: red; }',
    '@font-face { font-family: "Roboto"; font-style: oblique; font-weight: 400; src: url(/api/fonts/google/files/0123456789abcdef0123456789abcdef.woff2) format("woff2"); }',
    '@font-face { font-family: "Roboto"; font-style: normal; font-weight: 900 100; src: url(/api/fonts/google/files/0123456789abcdef0123456789abcdef.woff2) format("woff2"); }',
  ].join("\n");
  assert.deepEqual(parseCachedFaces(hostile, "Roboto"), []);
});

test("matchWeight sigue el algoritmo de CSS", () => {
  const w = (n: number): [number, number] => [n, n];
  assert.deepEqual(matchWeight([w(400), w(700)], 700), [700, 700]);
  assert.deepEqual(matchWeight([[100, 900]], 450), [100, 900]);
  assert.deepEqual(matchWeight([w(300), w(700)], 400), [300, 300], "400 sin 400–500: más fino primero");
  assert.deepEqual(matchWeight([w(300), w(500)], 400), [500, 500], "400 → 500 si existe");
  assert.deepEqual(matchWeight([w(400), w(800)], 600), [800, 800], "> 500: más grueso primero");
  assert.deepEqual(matchWeight([w(400), w(800)], 300), [400, 400], "< 400: más fino; si no hay, el siguiente");
  assert.equal(matchWeight([], 400), null);
});

test("selectFaces: solo pesos usados, cursiva sintetizada si falta y subconjuntos con caracteres usados", () => {
  const faces = parseCachedFaces(rebuildGoogleCss(SOURCE, "Roboto").css, "Roboto");
  const latin = new Set([..."Hola"].map((c) => c.codePointAt(0)!));
  const bold = selectFaces(faces, { normal: new Set([700]), italic: new Set() }, latin);
  assert.deepEqual(bold.map((f) => [f.style, f.weight[0], f.unicodeRange]), [["normal", 700, "U+0000-00FF"]], "sin el subconjunto cirílico");
  const both = selectFaces(faces, { normal: new Set([400]), italic: new Set([700]) }, latin);
  assert.deepEqual(both.map((f) => [f.style, f.weight[0]]), [["normal", 400], ["italic", 400]], "cursiva 700 → la cursiva 400 disponible");
  const onlyNormal = faces.filter((f) => f.style === "normal");
  assert.deepEqual(selectFaces(onlyNormal, { normal: new Set(), italic: new Set([400]) }, latin).map((f) => f.style), ["normal"], "sin cursiva: la normal (el navegador la inclina)");
});

test("unicodeRanges y coversAny", () => {
  assert.deepEqual(unicodeRanges("U+0000-00FF, U+0131, U+4??"), [[0, 255], [0x131, 0x131], [0x400, 0x4ff]]);
  const face = { unicodeRange: "U+0400-04FF" } as CachedFace;
  assert.equal(coversAny(face, new Set([65])), false);
  assert.equal(coversAny(face, new Set([0x410])), true);
  assert.equal(coversAny({} as CachedFace, new Set()), true);
});

test("embeddedFaceCss: data: woff2 y base64 validado", () => {
  const face: CachedFace = { family: "Roboto", style: "italic", weight: [100, 900], stretch: "100%", unicodeRange: "U+0000-00FF", fileId: "x" };
  assert.equal(
    embeddedFaceCss(face, "d09GMg=="),
    '@font-face { font-family: "Roboto"; font-style: italic; font-weight: 100 900; font-stretch: 100%; font-display: block; src: url(data:font/woff2;base64,d09GMg==) format("woff2"); unicode-range: U+0000-00FF; }',
  );
  assert.throws(() => embeddedFaceCss(face, "a);}body{x"), /base64/);
});

test("googleNeeds: familias del catálogo usadas; las propias del documento no van a Google", () => {
  const needs = googleNeeds(richDocument(), snapshotRoots(richDocument()));
  assert.deepEqual(needs.map((n) => n.font.family), ["Inter", "Lobster"]);
  const inter = needs.find((n) => n.font.family === "Inter")!;
  assert.ok(inter.usage.italic.has(600));
  assert.ok(inter.usage.normal.has(400));
});
