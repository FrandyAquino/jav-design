import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { resolveFonts } from "../../../src/server/web/fonts.ts";

const woff2 = new Uint8Array(readFileSync(new URL("../../fixtures/fonts/inter-vietnamese-wght-normal.woff2", import.meta.url)));
const ttf = new Uint8Array(readFileSync(new URL("../../fixtures/fonts/acme-bold-italic.ttf", import.meta.url)));

test("empareja cada @font-face con el archivo que cargó la página; una cara por (familia, peso, estilo)", () => {
  const files = new Map([
    ["https://e.com/fonts/a.woff2", woff2],
    ["https://cdn.e.net/b.ttf", ttf],
    ["https://e.com/fonts/fake.woff2", new Uint8Array([1, 2, 3, 4])],
  ]);
  const fonts = resolveFonts(
    [
      { css: "@font-face{font-family:Acme;src:url(missing.woff2),url(a.woff2)}@font-face{font-family:acme;src:url(a.woff2)}", base: "https://e.com/fonts/site.css" },
      { css: "@font-face{font-family:Beta;font-weight:700;font-style:italic;src:url(https://cdn.e.net/b.ttf)}", base: "https://e.com/" },
      { css: "@font-face{font-family:Fake;src:url(/fonts/fake.woff2)}", base: "https://e.com/" },
      { css: "@font-face{font-family:Local;src:url(a.woff2)}", base: "file:///tmp/" },
    ],
    files,
  );
  assert.deepEqual(fonts.map((f) => [f.family, f.weight, f.style, f.bytes.byteLength]), [
    ["Acme", 400, "normal", woff2.byteLength],
    ["Beta", 700, "italic", ttf.byteLength],
  ]);
});

test("fuente en data: base64 se decodifica; nunca se pide nada que no esté en el mapa", () => {
  const data = `data:font/woff2;base64,${Buffer.from(woff2).toString("base64")}`;
  const fonts = resolveFonts([{ css: `@font-face{font-family:Inline;src:url(${data}) format("woff2")}`, base: "https://e.com/" }], new Map());
  assert.equal(fonts.length, 1);
  assert.deepEqual([...fonts[0]!.bytes.slice(0, 4)], [...woff2.slice(0, 4)]);
});
