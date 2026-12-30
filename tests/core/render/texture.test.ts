import assert from "node:assert/strict";
import { test } from "node:test";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { scaleNodeProps } from "../../../src/core/operations/scale.ts";
import { TEXTURES, type JavDocument, type PaintProps } from "../../../src/core/model/types.ts";
import { textureCss } from "../../../src/core/render/paint.ts";

const doc = (): JavDocument => ({
  format: "jav", version: 2, name: "t", variables: { tinta: { type: "color", value: "#123456" } },
  pages: [{ id: "p", name: "P", children: [{ id: "r", type: "rect", x: 0, y: 0, width: 100, height: 100 }] }],
  meta: { createdWith: "Jav Design", createdAt: "x", updatedAt: "x" },
});
const paint = (props: object) => applyOps(doc(), [{ op: "update", id: "r", props: { fill: props } } as unknown as Op]);
const same = (c: string) => c;

test("cada trama es una sola capa de background, sin red", () => {
  for (const texture of TEXTURES) {
    const css = textureCss({ type: "texture", texture }, same)!;
    // Una coma fuera de paréntesis abriría otra capa y descuadraría `background-blend-mode`.
    assert.doesNotMatch(css.replace(/"[^"]*"/g, "").replace(/\((?:[^()]|\([^()]*\))*\)/g, ""), /,/, texture);
    assert.doesNotMatch(css, /url\("(?!data:)/);
  }
});

test("la opacidad va en las marcas y una variable se resuelve al pintar", () => {
  assert.match(textureCss({ type: "texture", texture: "dots", color: "#ff0000" }, same, 0.5)!, /color-mix\(in srgb, #ff0000 50%, transparent\)/);
  paint({ type: "texture", texture: "lines", color: "$tinta" });
  const changed = doc();
  (changed.pages[0]!.children[0] as unknown as PaintProps).fill = { type: "texture", texture: "lines", color: "$tinta" };
  assert.match(exportHtml(changed, "r"), /repeating-linear-gradient\(45deg, (?:#123456|var\(--[\w-]*tinta\))/);
});

test("el esquema rechaza tramas desconocidas, medidas fuera de rango y grano con variable", () => {
  assert.throws(() => paint({ type: "texture", texture: "humo" }), /grain, dots/);
  assert.throws(() => paint({ type: "texture", texture: "dots", size: 0 }), /entre 1 y 400/);
  assert.throws(() => paint({ type: "texture", texture: "grain", size: 41 }), /entre 1 y 40/);
  assert.throws(() => paint({ type: "texture", texture: "grain", color: "$tinta" }), /#rrggbb/);
  assert.throws(() => paint({ type: "texture", texture: "dots", color: "red;}</style>" }));
  assert.doesNotThrow(() => paint([{ type: "texture", texture: "grain", color: "#fff0e0", opacity: 0.2, blendMode: "overlay" }, "#ffffff"]));
});

test("un grosor mayor que el paso no tapa la capa entera", () => {
  assert.match(textureCss({ type: "texture", texture: "lines", size: 10, weight: 50 }, same)!, /#000000 0px 9\.5px/);
});

test("escalar una capa escala su trama, salvo los grados de los rayos", () => {
  const scaled = (fill: object) => scaleNodeProps(doc(), { id: "r", type: "rect", width: 100, height: 100, fill } as never, 2, {}).props.fill as unknown;
  assert.deepEqual(scaled({ type: "texture", texture: "dots" }), [{ type: "texture", texture: "dots", size: 32, weight: 6 }]);
  assert.equal(scaled({ type: "texture", texture: "rays", size: 20 }), undefined);
  // El grano se detiene en su propio máximo: guardar más no cambiaría lo que se ve.
  assert.deepEqual(scaled({ type: "texture", texture: "grain", size: 30 }), [{ type: "texture", texture: "grain", size: 40 }]);
});
