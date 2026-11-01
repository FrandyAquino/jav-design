import assert from "node:assert/strict";
import { test } from "node:test";
import { formatCount, looksLikeSvg, parseSvgXml, SVG_LIMITS, SvgImportError } from "../../../src/core/model/svgXml.ts";

const errorOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof SvgImportError, `se esperaba SvgImportError, llegó ${(e as Error).name}`);
    return e.message;
  }
  assert.fail("no lanzó");
};

test("parseSvgXml: árbol con nombres locales en minúsculas y atributos camelCase de SVG", () => {
  const root = parseSvgXml(
    `<?xml version="1.0"?><!-- hola --><svg:svg xmlns:svg="http://www.w3.org/2000/svg" viewbox="0 0 10 10" PreserveAspectRatio="none">` +
      `<svg:G><svg:Rect Width="1" xlink:href="#a"/></svg:G></svg:svg>`,
  );
  assert.equal(root.name, "svg");
  assert.equal(root.attrs.viewBox, "0 0 10 10");
  assert.equal(root.attrs.preserveAspectRatio, "none");
  const g = root.children[0]!;
  assert.equal(g.name, "g");
  assert.equal(g.children[0]!.name, "rect");
  assert.equal(g.children[0]!.attrs.width, "1");
  assert.equal(g.children[0]!.attrs.href, "#a");
});

test("parseSvgXml: entidades predefinidas y numéricas; texto solo en <style> y <title> (CDATA desenvuelto)", () => {
  const root = parseSvgXml(
    `<svg><title>A &amp; B &#233; &#x41;</title><style><![CDATA[.a{fill:red}]]> .b{}</style><desc>no se guarda</desc><g>texto suelto</g></svg>`,
  );
  assert.equal(root.children[0]!.text, "A & B é A");
  assert.equal(root.children[1]!.text, ".a{fill:red} .b{}");
  assert.equal(root.children[2]!.text, undefined);
  assert.equal(root.children[3]!.text, undefined);
  assert.equal(parseSvgXml(`<svg id="&lt;&gt;&quot;&apos;"/>`).attrs.id, `<>"'`);
});

test("parseSvgXml: atributos repetidos (gana el primero) y claves reservadas fuera, sin prototipo", () => {
  const root = parseSvgXml(`<svg id="a" id="b" xlink:href="#1" href="#2" __proto__="x" constructor="y" prototype="z"/>`);
  assert.equal(Object.getPrototypeOf(root.attrs), null);
  assert.equal(root.attrs.id, "a");
  assert.equal(root.attrs.href, "#1");
  assert.equal(Object.hasOwn(root.attrs, "__proto__"), false);
  assert.equal(Object.hasOwn(root.attrs, "constructor"), false);
  assert.equal(Object.hasOwn(root.attrs, "prototype"), false);
  assert.equal(({} as Record<string, unknown>).x, undefined);
});

test("parseSvgXml: DOCTYPE y entidades no predefinidas dan el error exacto", () => {
  const msg = "usa DOCTYPE o entidades, que no se admiten";
  assert.equal(errorOf(() => parseSvgXml(`<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd"><svg/>`)), msg);
  assert.equal(errorOf(() => parseSvgXml(`<!DOCTYPE svg [<!ENTITY a "aaaa">]><svg>&a;</svg>`)), msg);
  assert.equal(errorOf(() => parseSvgXml(`<svg><title>&nbsp;</title></svg>`)), msg);
  assert.equal(errorOf(() => parseSvgXml(`<svg id="&ns_svg;"/>`)), msg);
});

test("parseSvgXml: XML roto → «el XML no es válido (línea N: …)»", () => {
  assert.equal(errorOf(() => parseSvgXml(`<svg>\n<g>\n<rect/>\n</svg>`)), "el XML no es válido (línea 2: falta cerrar <g>)");
  assert.equal(errorOf(() => parseSvgXml(`<svg>\n\n<g>`)), "el XML no es válido (línea 3: falta cerrar <g>)");
  assert.match(errorOf(() => parseSvgXml(`<svg></g></svg>`)), /^el XML no es válido \(línea 1: <\/g> sin abrir\)$/);
  assert.match(errorOf(() => parseSvgXml(`<svg a=b/>`)), /^el XML no es válido \(línea 1: el valor de «a» va entre comillas\)$/);
  assert.match(errorOf(() => parseSvgXml(`<svg a="1"b="2"/>`)), /falta un espacio/);
  assert.match(errorOf(() => parseSvgXml(`<rect/>`)), /el elemento raíz debe ser <svg>/);
  assert.match(errorOf(() => parseSvgXml(`<svg/><svg/>`)), /contenido después de <\/svg>/);
  assert.match(errorOf(() => parseSvgXml(`<svg/>hola`)), /contenido después de <\/svg>/);
  assert.match(errorOf(() => parseSvgXml(`<svg><!-- sin cerrar </svg>`)), /comentario sin cerrar/);
  assert.match(errorOf(() => parseSvgXml(`<svg id="a & b"/>`)), /«&» sin cerrar/);
  assert.match(errorOf(() => parseSvgXml(`<svg id="&#1;"/>`)), /carácter de control/);
  assert.match(errorOf(() => parseSvgXml(`<svg id="&#x110000;"/>`)), /fuera de rango/);
  assert.equal(parseSvgXml(`<svg id="&#9;&#10;&#13;"/>`).attrs.id, "\t\n\r");
  assert.equal(errorOf(() => parseSvgXml("   ")), "no tiene nada que importar");
});

test("parseSvgXml: topes de bytes, elementos, profundidad, atributos y longitud con su mensaje", () => {
  const big = `<svg>${" ".repeat(SVG_LIMITS.maxBytes)}</svg>`;
  assert.equal(errorOf(() => parseSvgXml(big)), "pesa más de 1 MB");
  const exactly = `<svg>${" ".repeat(SVG_LIMITS.maxBytes - 11)}</svg>`;
  assert.equal(exactly.length, SVG_LIMITS.maxBytes);
  assert.equal(parseSvgXml(exactly).name, "svg");

  const many = `<svg>${"<g/>".repeat(SVG_LIMITS.maxElements)}</svg>`;
  assert.equal(errorOf(() => parseSvgXml(many)), "tiene más de 5000 elementos");
  assert.equal(parseSvgXml(`<svg>${"<g/>".repeat(SVG_LIMITS.maxElements - 1)}</svg>`).children.length, 4999);

  const deep = (n: number) => `<svg>${"<g>".repeat(n - 1)}${"</g>".repeat(n - 1)}</svg>`;
  assert.equal(errorOf(() => parseSvgXml(deep(SVG_LIMITS.maxDepth + 1))), "anida más de 32 niveles");
  assert.equal(parseSvgXml(deep(SVG_LIMITS.maxDepth)).name, "svg");

  const attrs = Array.from({ length: SVG_LIMITS.maxAttrs + 1 }, (_, i) => `a${i}="1"`).join(" ");
  assert.match(errorOf(() => parseSvgXml(`<svg ${attrs}/>`)), /^el XML no es válido \(línea 1: <svg> tiene más de 64 atributos\)$/);
  const long = `<svg><path d="${"M".repeat(SVG_LIMITS.maxAttrLength + 1)}"/></svg>`;
  assert.match(errorOf(() => parseSvgXml(long)), /«d» de <path> pasa de 200 000 caracteres/);
});

test("parseSvgXml: lineal en entradas patológicas (sin regex sobre el texto entero)", () => {
  const start = performance.now();
  for (const evil of ["<svg " + "a=\"".repeat(100_000), "<svg>" + "<!--".repeat(200_000), "<svg>" + "&".repeat(300_000)]) {
    try {
      parseSvgXml(evil);
    } catch {
      // Lo que importa es que termine pronto.
    }
  }
  assert.ok(performance.now() - start < 2000);
});

test("looksLikeSvg: BOM, espacios, <?xml?>, comentarios y DOCTYPE antes de <svg", () => {
  assert.equal(looksLikeSvg("<svg/>"), true);
  assert.equal(looksLikeSvg("﻿  \n<?xml version='1.0'?>\n<!-- x --><svg xmlns='…'>"), true);
  assert.equal(looksLikeSvg(`<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x"><svg>`), true);
  assert.equal(looksLikeSvg(`<!DOCTYPE svg [<!ENTITY a "b">]><svg>`), true);
  assert.equal(looksLikeSvg("<svg:svg xmlns:svg='…'>"), true);
  assert.equal(looksLikeSvg("<svgx>"), false);
  assert.equal(looksLikeSvg("<html><svg/></html>"), false);
  assert.equal(looksLikeSvg("\x89PNG\r\n"), false);
  assert.equal(looksLikeSvg("hola <svg/>"), false);
  assert.equal(looksLikeSvg(`<!--${" ".repeat(5000)}--><svg/>`), false, "solo mira 4 KB");
});

test("formatCount: separador de miles desde 10 000", () => {
  assert.equal(formatCount(5000), "5000");
  assert.equal(formatCount(61200), "61 200");
  assert.equal(formatCount(1_000_000), "1 000 000");
});
