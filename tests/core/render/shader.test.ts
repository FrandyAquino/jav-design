import assert from "node:assert/strict";
import { test } from "node:test";
import { SHARE_META_CSP, validateShareHtml } from "../../../src/core/export/shareHtml.ts";
import { colorUses } from "../../../src/core/model/paints.ts";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { effectiveColors, SHADER_DEFAULTS } from "../../../src/core/model/shaders.ts";
import { SHADERS, type JavDocument, type ShaderPaint } from "../../../src/core/model/types.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { paintPreviewCss } from "../../../src/core/render/paint.ts";
import { shaderCss } from "../../../src/core/render/shader.ts";

const doc = (): JavDocument => ({
  format: "jav", version: 2, name: "t", variables: {},
  pages: [{ id: "p", name: "P", children: [{ id: "r", type: "rect", x: 0, y: 0, width: 100, height: 100 }] }],
  meta: { createdWith: "Jav Design", createdAt: "x", updatedAt: "x" },
});
const paint = (props: object) => applyOps(doc(), [{ op: "update", id: "r", props: { fill: props } } as unknown as Op]).doc;
const svgOf = (p: ShaderPaint, opacity?: number) => atob(/^url\("data:image\/svg\+xml;base64,([^"]*)"\)/.exec(shaderCss(p, opacity)!)![1]!);

/** Página como la que valida Compartir, con una caja de ese relleno. */
const page = (fill: object) => {
  const css = paintPreviewCss(doc(), fill as never);
  return `<!doctype html>\n<html><head><meta http-equiv="Content-Security-Policy" content="${SHARE_META_CSP}"></head><body><div style="background:${css.replaceAll('"', "&quot;")}"></div></body></html>`;
};

test("cada sombreador es una sola capa con un SVG sin scripts, red ni números rotos, en todos sus extremos", () => {
  for (const shader of SHADERS) for (const extreme of [{}, { scale: 0.25, intensity: 1, angle: 30, seed: 9999 }, { scale: 4, intensity: 0, seed: 0 }]) {
    const p: ShaderPaint = { type: "shader", shader, ...extreme };
    const svg = svgOf(p);
    assert.doesNotMatch(svg, /NaN|undefined|Infinity|<script|foreignObject|<image|feImage|href/, shader);
    assert.doesNotMatch(svg.replace('xmlns="http://www.w3.org/2000/svg"', ""), /https?:|url\((?!#)/, shader);
    // Cada etiqueta que se abre se cierra: un SVG mal formado no se pinta y dejaría la capa vacía.
    const open: string[] = [];
    for (const [, close, name, self] of svg.matchAll(/<(\/?)([a-zA-Z]+)(?:"[^"]*"|[^">])*?(\/?)>/g)) {
      if (close) assert.equal(open.pop(), name, shader); else if (!self) open.push(name!);
    }
    assert.deepEqual(open, [], shader);
    assert.ok(shaderCss(p)!.length < 32_000, `${shader}: ${shaderCss(p)!.length}`);
  }
});

test("la misma semilla da la misma imagen y otra, una distinta", () => {
  for (const shader of SHADERS) {
    assert.equal(shaderCss({ type: "shader", shader, seed: 5 }), shaderCss({ type: "shader", shader, seed: 5 }));
    assert.notEqual(shaderCss({ type: "shader", shader, seed: 5 }), shaderCss({ type: "shader", shader, seed: 6 }), shader);
  }
});

test("un color que no es #rrggbb nunca llega al SVG aunque se salte el esquema", () => {
  const svg = svgOf({ type: "shader", shader: "mesh", colors: ['"/><script>alert(1)</script>', "#ff0000"] });
  assert.doesNotMatch(svg, /script/);
  assert.match(svg, new RegExp(SHADER_DEFAULTS.mesh[0]!));
});

test("el esquema acota tipo, colores y ajustes; la opacidad y la fusión van por capa", () => {
  assert.throws(() => paint({ type: "shader", shader: "fuego" }), /mesh, aurora/);
  assert.throws(() => paint({ type: "shader", shader: "mesh", colors: ["#ffffff"] }), /entre 2 y 6/);
  assert.throws(() => paint({ type: "shader", shader: "mesh", colors: ["$tinta", "#ffffff"] }), /#rrggbb/);
  assert.throws(() => paint({ type: "shader", shader: "mesh", scale: 9 }), /entre 0.25 y 4/);
  assert.throws(() => paint({ type: "shader", shader: "mesh", seed: 1.5 }));
  const out = paint([{ type: "shader", shader: "waves", opacity: 0.4, blendMode: "multiply" }, "#ffffff"]);
  const html = exportHtml(out, "r");
  assert.match(html, /data:image\/svg\+xml/);
  assert.match(html, /background-blend-mode: ?multiply, normal/);
  assert.match(svgOf({ type: "shader", shader: "waves" }, 0.4), /<g opacity="0.4">/);
});

test("sombreadores y grano caben en una copia compartida: solo imágenes data: en base64", () => {
  for (const shader of SHADERS) {
    const check = validateShareHtml(page({ type: "shader", shader }), { responsive: true, tables: true });
    assert.deepEqual([check.remote, check.problems], [0, []], shader);
  }
  const grain = validateShareHtml(page({ type: "texture", texture: "grain", color: "#112233" }), { responsive: true, tables: true });
  assert.deepEqual([grain.remote, grain.problems], [0, []]);
});

test("los colores de un sombreador cuentan en el inventario, marcados como literales", () => {
  const uses = colorUses({ fill: [{ type: "shader", shader: "mesh", colors: ["#111111", "#222222"] }] });
  assert.deepEqual(uses.map((u) => [u.path, u.value, u.literal]), [[[0, "colors", 0], "#111111", true], [[0, "colors", 1], "#222222", true]]);
});

test("el inventario cuenta lo que se pinta: la paleta de fábrica y, en dos tintas, solo dos colores", () => {
  const values = (fill: object) => colorUses({ fill: [fill] } as Parameters<typeof colorUses>[0]).map((u) => u.value);
  assert.deepEqual(values({ type: "shader", shader: "mesh" }), SHADER_DEFAULTS.mesh);
  assert.deepEqual(values({ type: "shader", shader: "halftone", colors: ["#111111", "#222222", "#333333"] }), ["#111111", "#333333"]);
});

test("en dos tintas solo se editan los colores que se ven", () => {
  const four = ["#1", "#2", "#3", "#4"];
  assert.deepEqual(effectiveColors("contour", four), ["#1", "#2"]);
  assert.deepEqual(effectiveColors("halftone", four), ["#1", "#4"]);
  assert.deepEqual(effectiveColors("mesh", four), four);
});
