import assert from "node:assert/strict";
import { test } from "node:test";
import { treeOfCapture } from "../../../scripts/web-capture/runner.ts";
import { parseWebTree, type WebTree } from "../../../src/core/web/webTree.ts";

const raw = {
  v: 1,
  viewport: { w: 1440, h: 900 },
  page: { w: 1440, h: 1000, measuredH: 1000, bg: "rgb(255, 255, 255)" },
  root: { k: "box", tag: "body", box: { x: 0, y: 0, w: 1440, h: 1000 }, style: {}, children: [] },
  images: [],
  svgs: [],
  counts: { pseudo: 0, mixed: 0, transformed: 0, gradients: 0, placeholders: 0, lazy: 0, cut: { nodes: false, depth: false, height: false, text: false } },
};

test("treeOfCapture usa el árbol que el importador ya validó, como webRpc (sin volver a parsear `tree`)", () => {
  const parsed = parseWebTree(JSON.stringify(raw));
  // `tree` inválido: si el runner lo volviera a validar (trabajo que el producto no hace), esto lanzaría.
  assert.equal(treeOfCapture({ tree: "{", parsed }), parsed);
});

test("treeOfCapture valida `tree` si no hay árbol validado o si `parsed` no lleva la marca", () => {
  const fromTree = treeOfCapture({ tree: JSON.stringify(raw) });
  assert.equal(fromTree.viewport.w, 1440);
  // Un objeto con la forma de un árbol pero sin pasar por `parseWebTree` no cuenta como validado.
  const forged = structuredClone(raw) as unknown as WebTree;
  const out = treeOfCapture({ tree: JSON.stringify(raw), parsed: forged });
  assert.notEqual(out, forged);
  assert.throws(() => treeOfCapture({ tree: "{", parsed: forged }));
});
