import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavNode, NodeProps } from "../../../src/core/model/types.ts";
import { applyOps, MAX_OPS_PER_BATCH } from "../../../src/core/operations/ops.ts";
import { opsFromPatches } from "../../../src/core/operations/patchOps.ts";

const frame = (n: number): JavNode => ({
  id: "f",
  type: "frame",
  x: 0,
  y: 0,
  width: 400,
  height: 300,
  children: Array.from({ length: n }, (_, i): JavNode => ({ id: `c${i}`, type: "rect", x: i, y: 0, width: 10, height: 10 })),
});

test("opsFromPatches: hasta 40 cambios van como update; más, en un replace del subárbol en un solo lote", () => {
  const doc = applyOps(blankDocument("t"), [{ op: "insert", parent: null, node: frame(60) }]).doc;
  const small: Record<string, Partial<NodeProps>> = { f: { width: 500 }, c0: { x: 100 } };
  assert.deepEqual(opsFromPatches(doc, small).map((lot) => lot.map((o) => o.op)), [["update", "update"]]);
  assert.deepEqual(opsFromPatches(doc, {}), []);
  const big: Record<string, Partial<NodeProps>> = { f: { width: 500 } };
  for (let i = 0; i < 60; i++) big[`c${i}`] = { x: i + 100 };
  const lots = opsFromPatches(doc, big);
  assert.equal(lots.length, 1);
  assert.deepEqual(lots[0]!.map((o) => o.op), ["replace"]);
  const after = applyOps(doc, lots[0]!).doc;
  assert.equal(locate(after, "f")!.node.width, 500);
  assert.equal(locate(after, "c59")!.node.x, 159);
  // Los internos de instancia siguen como update (overrides).
  assert.equal(opsFromPatches(doc, { ...big, "inst/x": { x: 1 } })[0]!.at(-1)!.op, "update");
});

test("opsFromPatches: un null del patch borra la clave también dentro del replace", () => {
  const doc = applyOps(blankDocument("t"), [{ op: "insert", parent: null, node: { ...frame(60), minWidth: 100 } }]).doc;
  const big: Record<string, Partial<NodeProps>> = { f: { width: 500, minWidth: null } as unknown as Partial<NodeProps> };
  for (let i = 0; i < 60; i++) big[`c${i}`] = { x: i + 100 };
  const [lot] = opsFromPatches(doc, big);
  const after = applyOps(doc, lot!).doc;
  assert.equal(Object.hasOwn(locate(after, "f")!.node, "minWidth"), false);
});

test("opsFromPatches: más de 40 raíces independientes se reparten en lotes de ≤ 40", () => {
  // Hijos de un frame que no cambia: cada uno es una raíz y va como `update` propio.
  const doc = applyOps(blankDocument("t"), [{ op: "insert", parent: null, node: frame(90) }]).doc;
  const patches: Record<string, Partial<NodeProps>> = {};
  for (let i = 0; i < 90; i++) patches[`c${i}`] = { x: i + 1 };
  const lots = opsFromPatches(doc, patches);
  assert.deepEqual(lots.map((l) => l.length), [MAX_OPS_PER_BATCH, MAX_OPS_PER_BATCH, 10]);
  let d = doc;
  for (const lot of lots) d = applyOps(d, lot).doc;
  assert.equal(locate(d, "c89")!.node.x, 90);
});
