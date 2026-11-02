import assert from "node:assert/strict";
import { test } from "node:test";
import { parseFontFaces, WEB_FONT_LIMITS } from "../../../src/core/web/webFonts.ts";

const BASE = "https://example.com/css/site.css";

test("@font-face: familia, peso (también rango variable y palabras), estilo y URLs absolutas en orden", () => {
  const css = `
    /* @font-face { font-family: Comentada; src: url(x.woff2) } */
    @font-face { font-family: "Acme Sans"; src: url(../fonts/acme.woff2) format("woff2"), url('/f/acme.woff#x') format("woff"); font-weight: 100 900; }
    @font-face { font-family: Beta; font-style: oblique 10deg; font-weight: bold; src: url("https://cdn.example.net/b.ttf"); }
    @font-face { font-family: Gamma; src: local("Gamma"), url(data:font/woff2;base64,AAAA) format("woff2"); }
    @font-face { font-family: Delta; src: url(javascript:alert(1)), url(file:///etc/passwd); }
    @font-face { font-family: "Ev{il}"; src: url(e.woff2); }
    @font-face { font-family: $var; src: url(v.woff2); }
  `;
  const faces = parseFontFaces(css, BASE);
  assert.deepEqual(faces, [
    { family: "Acme Sans", weight: 400, style: "normal", urls: ["https://example.com/fonts/acme.woff2", "https://example.com/f/acme.woff"] },
    { family: "Beta", weight: 700, style: "italic", urls: ["https://cdn.example.net/b.ttf"] },
    { family: "Gamma", weight: 400, style: "normal", urls: ["data:font/woff2;base64,AAAA"] },
  ]);
  assert.equal(parseFontFaces("@font-face{font-family:X;font-weight:500 700;src:url(a.woff)}", BASE)[0]!.weight, 500);
});

test("topes: reglas por hoja y URLs por regla; entradas que no son cadenas no lanzan", () => {
  const many = Array.from({ length: WEB_FONT_LIMITS.maxFaces + 5 }, (_, i) => `@font-face{font-family:F${i};src:url(${i}.woff2)}`).join("");
  assert.equal(parseFontFaces(many, BASE).length, WEB_FONT_LIMITS.maxFaces);
  const urls = Array.from({ length: 10 }, (_, i) => `url(${i}.woff2)`).join(",");
  assert.equal(parseFontFaces(`@font-face{font-family:U;src:${urls}}`, BASE)[0]!.urls.length, WEB_FONT_LIMITS.maxUrls);
  assert.deepEqual(parseFontFaces(null as unknown as string, BASE), []);
});

test("hojas hostiles: «url(» y «@font-face{» sin cerrar, y comentarios sin cerrar, se leen en tiempo lineal", () => {
  const n = WEB_FONT_LIMITS.maxCssChars;
  for (const css of ["@font-face{font-family:X;src:" + "url(".repeat(n / 4), "@font-face{".repeat(n / 11), "/*".repeat(n / 2), "@font-face{src:" + "url(\"".repeat(n / 5)]) {
    const t0 = performance.now();
    parseFontFaces(css, BASE);
    const ms = performance.now() - t0;
    assert.ok(ms < 500, `${ms.toFixed(0)} ms para ${css.slice(0, 20)}…`);
  }
});
