import assert from "node:assert/strict";
import { test } from "node:test";
import { omitFontData } from "../../../src/core/export/omitFontData.ts";

const B64 = "d09GMgABAAAAA".repeat(50);

test("omitFontData: cambia cada @font-face con data: por un marcador y no deja base64", () => {
  const css =
    `/* Tokens */\n@font-face { font-family: "Acme Sans"; src: url(data:font/woff2;base64,${B64}) format("woff2"); font-weight: 400; font-style: normal; font-display: swap; }\n` +
    `@font-face { font-family: "Acme Sans"; src: url(data:font/ttf;base64,${B64}) format("truetype"); font-weight: 700; font-style: italic; font-display: swap; }\n` +
    "@theme {\n  --color-x: #fff;\n}\n";
  const { text, omitted } = omitFontData(css);
  assert.ok(!text.includes(B64) && !text.includes("data:font"));
  assert.deepEqual(omitted, ["Acme Sans"]);
  assert.match(text, /\/\* fuente propia «Acme Sans» 400 omitida: exporta con dir\/path para incluirla \*\//);
  assert.match(text, /«Acme Sans» 700 italic omitida/);
  assert.ok(text.includes("@theme {\n  --color-x: #fff;\n}"));
});

test("omitFontData: deja intactos HTML sin fuentes propias, imágenes data: y Google Fonts", () => {
  const html =
    '<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400&display=swap" rel="stylesheet">\n' +
    '<img src="data:image/png;base64,iVBORw0KGgo=">';
  assert.deepEqual(omitFontData(html), { text: html, omitted: [] });
});

test("omitFontData: dentro de <style> del HTML y con data: suelto o MIME heredado", () => {
  const html = `<style>\n    @font-face { font-family: 'X'; src: url("data:application/font-woff;base64,${B64}"); }\n  </style><p style="background:url(data:font/otf;base64,${B64})">`;
  const { text, omitted } = omitFontData(html);
  assert.ok(!text.includes(B64));
  assert.deepEqual(omitted, ["X", "sin nombre"]);
  assert.ok(text.includes("<style>") && text.includes("</style>"));
});

test("omitFontData: el nombre de la familia no puede cerrar el comentario ni el <style>", () => {
  const css = `@font-face { font-family: "a*/</style>"; src: url(data:font/woff;base64,${B64}); }`;
  const { text } = omitFontData(css);
  assert.ok(!text.includes("*/<") && !text.includes("</style>"));
  assert.equal(text.match(/\*\//g)?.length, 1);
});
test("omitFontData conserva los dos extremos como metadatos y quita los bytes de la cara variable", () => {
  const { text, omitted } = omitFontData(`@font-face{font-family:"Variable";font-weight:100 900;src:url(data:font/woff2;base64,${B64});}`);
  assert.match(text, /«Variable» 100 900 omitida/);
  assert.ok(!text.includes(B64));
  assert.deepEqual(omitted, ["Variable"]);
});
