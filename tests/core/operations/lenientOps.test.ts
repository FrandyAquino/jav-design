import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { JavNode } from "../../../src/core/model/types.ts";
import { applyLenient, normalizeOps } from "../../../src/core/operations/lenientOps.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";

const run = (node: Record<string, unknown>) => {
  const doc = blankDocument("x");
  const out = applyLenient([{ op: "insert", parent: null, node } as Op], (ops) => applyOps(doc, ops));
  return { node: out.result.doc.pages[0]!.children[0]! as JavNode & Record<string, unknown>, dropped: out.dropped };
};

test("lenientOps: formas de CSS llegan como las de Jav, sin avisos", () => {
  const { node, dropped } = run({
    type: "div", layout: "column", justify: "space-between", align: "flex-start", width: "100%", padding: { x: 24, y: 8 }, borderRadius: "12px", backgroundColor: "#112233",
    children: [{ type: "heading", content: "Hola", fontSize: "50px", fontWeight: "bold", letterSpacing: "-0.02em" }, { type: "icon", icon: "check", size: 20 }],
  });
  assert.deepEqual(dropped, []);
  assert.equal(node.type, "frame");
  assert.equal(node.layout, "vertical");
  assert.equal(node.justify, "between");
  assert.equal(node.align, "start");
  assert.equal(node.width, "fill");
  assert.deepEqual(node.padding, [8, 24, 8, 24]);
  assert.equal(node.radius, 12);
  assert.equal(node.fill, "#112233");
  const [text, icon] = node.children!;
  assert.deepEqual([text!.type, text!.text, text!.fontSize, text!.fontWeight, text!.letterSpacing], ["text", "Hola", 50, 700, -1]);
  assert.deepEqual([icon!.width, icon!.height], [20, 20]);
});

test("lenientOps: una propiedad que no valida se quita con aviso y el resto del lote sigue", () => {
  const { node, dropped } = run({ type: "frame", marginTop: 4, stroke: { color: "#000000", width: 1, position: "inside" }, children: [{ type: "text", text: "a", align: "x", fontSize: 14 }] });
  assert.deepEqual(node.stroke, { color: "#000000", width: 1 });
  assert.equal(node.children![0]!.fontSize, 14);
  assert.equal(dropped.length, 3);
  assert.ok(dropped.some((d) => d.includes('"marginTop"')));
});

test("lenientOps: identidad y estructura siguen siendo un error", () => {
  assert.throws(() => run({ type: "marciano" }), /type/);
  assert.throws(() => run({ type: "frame", id: "a b" }), /id/);
  assert.throws(() => run({ type: "instance" }), /ref/);
  const doc = blankDocument("x");
  assert.throws(() => applyLenient([{ op: "update", id: "no-existe", props: { fill: "#FFFFFF" } } as Op], (ops) => applyOps(doc, ops)), /no-existe/);
});

test("lenientOps: un valor peligroso nunca pasa: se quita, no se convierte", () => {
  const { node, dropped } = run({ type: "frame", fill: "url(https://malo.example/x)", children: [] });
  assert.equal(node.fill, undefined);
  assert.equal(dropped.length, 1);
});

test("lenientOps: interlineado en px y tracking en em pasan a las unidades de Jav", () => {
  const ctx = { number: (n: string) => (n === "cuerpo" ? 18 : undefined), fontSize: (id: string) => (id === "t1" ? 40 : undefined) };
  const ops = normalizeOps([
    { op: "insert", node: { type: "text", text: "a", fontSize: "$cuerpo", lineHeight: 27, letterSpacing: -0.02 } },
    { op: "insert", node: { type: "text", text: "b", fontSize: 18, lineHeight: 1.5, letterSpacing: -1 } },
    { op: "update", id: "t1", props: { lineHeight: 44 } },
  ] as never, ctx) as unknown as { node?: Record<string, unknown>; props?: Record<string, unknown> }[];
  assert.equal(ops[0]!.node!.lineHeight, 1.5);
  assert.equal(ops[0]!.node!.letterSpacing, -0.36);
  assert.equal(ops[1]!.node!.lineHeight, 1.5);
  assert.equal(ops[1]!.node!.letterSpacing, -1);
  assert.equal(ops[2]!.props!.lineHeight, 1.1);
});

test("lenientOps: las propiedades de un componente conservan el nombre que les puso su autor", () => {
  const op = { op: "setInstance", id: "i", props: { content: "Hola", background: "Oscuro", direction: "column" } } as unknown as Op;
  assert.deepEqual(normalizeOps([op]), [op]);
});
