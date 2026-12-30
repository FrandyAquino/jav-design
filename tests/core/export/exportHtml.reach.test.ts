import assert from "node:assert/strict";
import { test } from "node:test";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";

const page = (...nodes: Record<string, unknown>[]) => applyOps(blankDocument("P"), nodes.map((node): Op => ({ op: "insert", parent: null, node }))).doc;
const left = (html: string) => [...html.matchAll(/left:(-?[\d.]+)px/g)].map((m) => Number(m[1]));
const top = (html: string) => [...html.matchAll(/top:(-?[\d.]+)px/g)].map((m) => Number(m[1]));

test("una página con capas a la izquierda o por encima del origen se corre entera hasta que se ve", () => {
  const html = exportHtml(page({ id: "a", type: "rect", x: -500, y: -100, width: 300, height: 24 }, { id: "b", type: "rect", x: 20, y: 40, width: 10, height: 10 }));
  assert.deepEqual([left(html), top(html)], [[0, 520], [0, 140]]);
});

test("sin coordenadas negativas la página conserva las suyas", () => {
  assert.deepEqual(left(exportHtml(page({ id: "a", type: "rect", x: 80, y: 10, width: 30, height: 24 }))), [80]);
});

test("una capa girada exportada sola queda entera dentro de la página", () => {
  const html = exportHtml(page({ id: "a", type: "rect", x: 300, y: 300, width: 90, height: 50, rotation: 90 }), "a");
  assert.deepEqual([left(html), top(html)], [[-20], [20]]);
});

test("al correr la página, una instancia sin posición propia conserva la de su componente", () => {
  const html = exportHtml(page({ id: "c", type: "frame", reusable: true, x: 300, y: 90, width: 20, height: 20 }, { id: "i", type: "instance", ref: "c" }, { id: "a", type: "rect", x: -10, y: 0, width: 5, height: 5 }));
  assert.deepEqual(left(html), [310, 310, 0]);
});
