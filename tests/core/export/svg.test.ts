import assert from "node:assert/strict";
import { test } from "node:test";
import { rangeCovers, svgTextCodes, svgDocument, svgGradient, svgImage, svgTag, xml } from "../../../src/core/export/svg.ts";

test("el SVG conserva texto incrustado, gradiente, rotación, recorte e imagen", () => {
  const gradient = svgGradient("linear-gradient(90deg, rgb(255, 0, 0), rgba(10, 20, 30, 0.5) 50%, #000)", "g1", 100, 50);
  assert.match(gradient!, /x1="0" y1="25" x2="100" y2="25"/);
  assert.match(svgGradient("radial-gradient(40% 50% at 20% 50%, #fff, #000)", "g2", 100, 50)!, /translate\(20 25\) scale\(40 25\)/);
  assert.equal(svgGradient("conic-gradient(black, white)", "g2", 100, 50), null);
  const clip = svgTag("clipPath", { id: "borde" }, svgTag("rect", { width: 100, height: 50, rx: 8 }));
  const body = svgTag("defs", {}, gradient + clip) + svgTag("g", { transform: "rotate(12 50 25)", "clip-path": "url(#borde)" },
    svgTag("rect", { fill: "url(#g1)", width: 100, height: 50 }) + svgTag("text", { "font-family": "Mi fuente" }, xml("Texto < &")) +
    svgImage("data:image/png;base64,AA==", 1, 2, 10, 11));
  const svg = svgDocument({ x: 0, y: 0, width: 100, height: 50 }, body, {
    width: 200, height: 100, fonts: [{ family: "Mi fuente", data: "data:font/woff2;base64,AA==", weight: "100 900", style: "normal" }],
  });
  assert.match(svg, /width="200" height="100" viewBox="0 0 100 50"/);
  assert.match(svg, /@font-face\{font-family:"Mi fuente";src:url\(data:font\/woff2/);
  assert.match(svg, /transform="rotate\(12 50 25\)" clip-path="url\(#borde\)"/);
  assert.match(svg, /Texto &lt; &amp;/);
  assert.match(svg, /href="data:image\/png;base64,AA=="/);
});

test("el SVG descarta eventos, referencias externas, CSS activo y SVGs incrustados", () => {
  assert.throws(() => svgTag("script"));
  assert.throws(() => svgTag("foreignObject"));
  assert.throws(() => svgImage("data:image/svg+xml;base64,AA==", 0, 0, 50, 50));
  assert.throws(() => svgImage("https://example.com/image.png", 0, 0, 50, 50));
  assert.equal(svgTag("path", { d: "M0 0h8v8z", style: "fill:url(https://example.com)", onclick: "alert(1)", fill: "url(https://example.com)" }), '<path d="M0 0h8v8z"/>');
  assert.equal(svgTag("textPath", { href: "https://example.com#path" }, "Texto"), "<textPath>Texto</textPath>");
});

test("las fuentes del SVG se limitan a los alfabetos que el texto usa", () => {
  const used = svgTextCodes('<text x="1" font-family="Inter">Ñandú &amp; té &lt;3</text>');
  assert.equal(used.has("Ñ".codePointAt(0)!), true);
  assert.equal(used.has("&".codePointAt(0)!), true);
  assert.equal(used.has(";".codePointAt(0)!), false);
  assert.equal(rangeCovers("U+0000-00FF, U+0131", used), true);
  assert.equal(rangeCovers("U+0400-045F, U+0490-0491", used), false);
  assert.equal(rangeCovers("U+4??", used), false);
  assert.equal(rangeCovers("U+4??", svgTextCodes("<text>Привет</text>")), true);
  assert.equal(rangeCovers("", used), true);
});
