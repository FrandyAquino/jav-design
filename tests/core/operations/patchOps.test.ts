import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavNode, NodeProps } from "../../../src/core/model/types.ts";
import { MAX_OPS_EDITOR } from "../../../src/core/operations/limits.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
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

const MANY = MAX_OPS_EDITOR + 50;

test("opsFromPatches: hasta el tope del editor los cambios van como update; más, en un replace del subárbol en un solo lote", () => {
  const doc = applyOps(blankDocument("t"), [{ op: "insert", parent: null, node: frame(MANY) }]).doc;
  const small: Record<string, Partial<NodeProps>> = { f: { width: 500 }, c0: { x: 100 } };
  assert.deepEqual(opsFromPatches(doc, small).map((lot) => lot.map((o) => o.op)), [["update", "update"]]);
  assert.deepEqual(opsFromPatches(doc, {}), []);
  const big: Record<string, Partial<NodeProps>> = { f: { width: 500 } };
  for (let i = 0; i < MANY; i++) big[`c${i}`] = { x: i + 100 };
  const lots = opsFromPatches(doc, big);
  assert.equal(lots.length, 1);
  assert.deepEqual(lots[0]!.map((o) => o.op), ["replace"]);
  const after = applyOps(doc, lots[0]!).doc;
  assert.equal(locate(after, "f")!.node.width, 500);
  assert.equal(locate(after, `c${MANY - 1}`)!.node.x, MANY + 99);
  // Los internos de instancia siguen como update (overrides).
  assert.equal(opsFromPatches(doc, { ...big, "inst/x": { x: 1 } })[0]!.at(-1)!.op, "update");
});

test("opsFromPatches: un null del patch borra la clave también dentro del replace", () => {
  const doc = applyOps(blankDocument("t"), [{ op: "insert", parent: null, node: { ...frame(MANY), minWidth: 100 } }]).doc;
  const big: Record<string, Partial<NodeProps>> = { f: { width: 500, minWidth: null } as unknown as Partial<NodeProps> };
  for (let i = 0; i < MANY; i++) big[`c${i}`] = { x: i + 100 };
  const [lot] = opsFromPatches(doc, big);
  const after = applyOps(doc, lot!).doc;
  assert.equal(Object.hasOwn(locate(after, "f")!.node, "minWidth"), false);
});

test("opsFromPatches: las raíces independientes que pasan del tope se reparten", () => {
  // Hijos de un frame que no cambia: cada uno es una raíz y va como `update` propio.
  const doc = applyOps(blankDocument("t"), [{ op: "insert", parent: null, node: frame(MANY) }]).doc;
  const patches: Record<string, Partial<NodeProps>> = {};
  for (let i = 0; i < MANY; i++) patches[`c${i}`] = { x: i + 1 };
  const lots = opsFromPatches(doc, patches);
  assert.deepEqual(lots.map((l) => l.length), [MAX_OPS_EDITOR, 50]);
  let d = doc;
  for (const lot of lots) d = applyOps(d, lot, { editor: true }).doc;
  assert.equal(locate(d, `c${MANY - 1}`)!.node.x, MANY);
});

test("más de 40 cambios: un solo lote para la persona, rechazado sin la marca del editor", () => {
  const doc = applyOps(blankDocument("t"), [{ op: "insert", parent: null, node: frame(200) }]).doc;
  const lots = opsFromPatches(doc, Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`c${i}`, { x: i + 1 }])));
  assert.equal(lots.length, 1);
  assert.throws(() => applyOps(doc, lots[0]!), /máximo 40 operaciones/);
  assert.equal(locate(applyOps(doc, lots[0]!, { editor: true }).doc, "c199")!.node.x, 200);
});
