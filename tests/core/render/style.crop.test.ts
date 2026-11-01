import assert from "node:assert/strict";
import { test } from "node:test";
import { nodeLayers, nodeStyle } from "../../../src/core/render/style.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

/** Spec 023 · D6: el `crop` de una imagen en `nodeStyle` (canvas y HTML), forma simple y modo capas. */

const now = "2026-10-31T00:00:00.000Z";
const doc = {
  format: "jav",
  version: 2,
  name: "Recorte",
  variables: {},
  pages: [{ id: "p1", name: "Página", children: [] }],
  meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now },
} as unknown as JavDocument;

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==";
const image = (extra: Partial<JavNode> = {}): JavNode => ({ id: "img", type: "image", x: 0, y: 0, width: 320, height: 180, src: PNG, ...extra });

const bg = (n: JavNode) => {
  const s = nodeStyle(doc, n, "root");
  return { image: s.backgroundImage, size: s.backgroundSize, position: s.backgroundPosition, repeat: s.backgroundRepeat };
};

test("sin crop: el CSS de siempre (cover centrado; fit respetado)", () => {
  assert.deepEqual(bg(image()), { image: `url("${PNG}")`, size: "cover", position: "center", repeat: "no-repeat" });
  assert.equal(bg(image({ fit: "contain" })).size, "contain");
  assert.equal(bg(image({ fit: "stretch" })).size, "100% 100%");
});

test("crop identidad (la imagen entera): estirada a la caja", () => {
  assert.deepEqual(bg(image({ crop: { x: 0, y: 0, w: 1, h: 1 } })), { image: `url("${PNG}")`, size: "100% 100%", position: "0% 0%", repeat: "no-repeat" });
});

test("crop en las esquinas y en medio: tamaño 1/w y posición x/(1−w)", () => {
  assert.deepEqual(bg(image({ crop: { x: 0, y: 0, w: 0.5, h: 0.5 } })), { image: `url("${PNG}")`, size: "200% 200%", position: "0% 0%", repeat: "no-repeat" });
  const br = bg(image({ crop: { x: 0.5, y: 0.75, w: 0.5, h: 0.25 } }));
  assert.equal(br.size, "200% 400%");
  assert.equal(br.position, "100% 100%");
  const mid = bg(image({ crop: { x: 0.25, y: 0.1, w: 0.5, h: 0.8 } }));
  assert.equal(mid.size, "200% 125%");
  assert.equal(mid.position, "50% 50%");
});

test("w = 1 en un eje: ese eje sin hueco que repartir (0 %)", () => {
  const s = bg(image({ crop: { x: 0, y: 0.2, w: 1, h: 0.5 } }));
  assert.equal(s.size, "100% 200%");
  assert.equal(s.position, "0% 40%");
});

test("con crop, fit no cambia nada", () => {
  const crop = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 };
  assert.deepEqual(bg(image({ crop, fit: "contain" })), bg(image({ crop })));
  assert.deepEqual(bg(image({ crop, fit: "stretch" })), bg(image({ crop })));
});

test("crop inválido (documento manipulado): se ignora, CSS de siempre", () => {
  const bad = { x: 0.8, y: 0, w: 0.5, h: 1 } as JavNode["crop"];
  assert.deepEqual(bg(image({ crop: bad })), bg(image()));
});

test("relleno en capas sin modo capas: el src recortado va arriba como capa de background", () => {
  // Lista de capas (spec 012): `JavNode.fill` solo tipa la forma simple.
  const solid = [{ type: "solid", color: "#ff0000" }] as unknown as JavNode["fill"];
  const n = image({ crop: { x: 0.5, y: 0, w: 0.5, h: 1 }, fill: solid });
  const s = nodeStyle(doc, n, "root");
  assert.ok(String(s.background).startsWith(`url("${PNG}") 100% 0% / 200% 100% no-repeat, `), String(s.background));
  // Sin crop: la capa de siempre.
  assert.ok(String(nodeStyle(doc, image({ fill: solid }), "root").background).startsWith(`url("${PNG}") center / cover no-repeat, `));
});

test("modo capas (imagen con opacidad < 1): la capa del src lleva el recorte", () => {
  const fill = [{ type: "image", src: PNG, opacity: 0.5 }] as unknown as JavNode["fill"];
  const layers = nodeLayers(doc, image({ crop: { x: 0, y: 0.5, w: 0.5, h: 0.5 }, fill }), "root")!;
  assert.ok(layers);
  // De abajo arriba: el src del nodo es la capa de arriba (la última).
  assert.equal(layers.at(-1)!.background, `url("${PNG}") 0% 100% / 200% 200% no-repeat`);
  assert.equal(nodeLayers(doc, image({ fill }), "root")!.at(-1)!.background, `url("${PNG}") center / cover no-repeat`);
});
