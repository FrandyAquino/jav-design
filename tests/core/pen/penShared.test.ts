import assert from "node:assert/strict";
import { test } from "node:test";
import { createPenCtx, num, PEN_MAX_ABS, PEN_WARN, penColor, penNum, readPenVariables, withTheme } from "../../../src/core/pen/penShared.ts";
import { penToPasteNode } from "../../../src/core/pen/penConvert.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";

const vars = readPenVariables(
  {
    "c.bg": { type: "color", value: [{ value: "#FFFFFF", theme: { mode: "light" } }, { value: "#000000", theme: { mode: "dark" } }] },
    "c.alias": { type: "color", value: "$c.bg" },
    "c.loop": { type: "color", value: "$c.loop" },
    gap: { type: "number", value: 12 },
    __proto__: { type: "number", value: 1 },
    bad: { type: "nope", value: 1 },
  },
  { mode: ["light", "dark"] },
);

test("pen: variables con tema, alias y ciclos", () => {
  const warns: string[] = [];
  const ctx = createPenCtx((m) => warns.push(m), { vars });
  assert.equal(penColor("$c.bg", ctx), "#FFFFFF");
  assert.equal(penColor("$c.alias", withTheme(ctx, { mode: "dark" })), "#000000");
  assert.equal(penNum("$gap", ctx), 12);
  assert.equal(penNum(7, ctx), 7);
  assert.equal(warns.length, 0);
  assert.equal(penColor("$c.loop", ctx), undefined);
  assert.equal(penNum("$nada", ctx), undefined);
  assert.equal(penNum("$bad", ctx), undefined);
  assert.deepEqual(warns, [PEN_WARN.variables, PEN_WARN.variables, PEN_WARN.variables]);
  assert.equal(readPenVariables("x", null), null);
});

test("pen: el tema de un nodo vale para su subárbol al convertir", () => {
  const frame = {
    type: "frame", theme: { mode: "dark" }, width: 10, height: 10, fill: "$c.bg",
    children: [{ type: "rectangle", width: 1, height: 1, fill: "$c.alias" }],
  };
  const { node, warnings } = penToPasteNode([frame, { type: "rectangle", width: 1, height: 1, fill: "$c.bg" }], { x: 0, y: 0 }, { vars });
  assert.deepEqual([node.children![0]!.fill, node.children![0]!.children![0]!.fill, node.children![1]!.fill], ["#000000", "#000000", "#FFFFFF"]);
  assert.deepEqual(warnings, []);
});

test("Pen acota los ejes heredados sin perder los más próximos ni cancelar el pegado", () => {
  const warnings: string[] = [];
  let ctx = createPenCtx(w => warnings.push(w), { vars });
  for (let i = 0; i < 40; i++) ctx = withTheme(ctx, { ["extra" + i]: "uno" });
  ctx = withTheme(ctx, { mode: "dark" });
  assert.equal(Object.keys(ctx.theme).length, 32);
  assert.equal(penColor("$c.bg", ctx), "#000000");
  assert.ok(warnings.includes(PEN_WARN.axes));
});

test("pen: números hostiles acotados (1e308 no llega a Infinity) y el pegado sigue siendo válido", () => {
  assert.equal(num(1e308), PEN_MAX_ABS);
  assert.equal(num(-1e308), -PEN_MAX_ABS);
  assert.equal(num(Number.MAX_VALUE), PEN_MAX_ABS);
  assert.equal(num(Infinity), undefined);
  assert.equal(num(NaN), undefined);
  assert.equal(num(-0.001), 0);
  const { node } = penToPasteNode([{ type: "frame", layout: "none", width: 100, height: 100, children: [{ type: "rectangle", x: 1e308, y: 1, width: 5, height: 5 }] }], { x: 0, y: 0 });
  assert.equal(node.children![0]!.x, PEN_MAX_ABS);
  assert.ok(applyOps(starterDocument(), [{ op: "insert", parent: null, node: { id: "a", ...node, children: [{ id: "b", ...node.children![0]! }] } }]).doc);
});
