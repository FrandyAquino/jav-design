import assert from "node:assert/strict";
import { test } from "node:test";
import { createPenCtx, readPenVariables } from "../../../src/core/pen/penShared.ts";
import { MAX_PEN_TEXT_CHARS, PEN_TEXT_INVISIBLE, PEN_TEXT_WARN, penFontLineHeight, penFontWeight, penNote, penTextContent, penTextProps } from "../../../src/core/pen/penText.ts";
import { penToPasteNode } from "../../../src/core/pen/penConvert.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { newId } from "../../../src/core/model/id.ts";
import type { NodeInput } from "../../../src/core/model/schema.ts";

const ctxWith = () => {
  const warnings: string[] = [];
  return { ctx: createPenCtx((m) => warnings.push(m)), warnings };
};

test("penText: textGrowth decide ancho y alto (auto ignora width/height)", () => {
  const { ctx } = ctxWith();
  const auto = penTextProps({ content: "a", width: 300, height: 40 }, 300, 40, ctx);
  assert.deepEqual([auto.width, auto.height], ["hug", "hug"]);
  const fw = penTextProps({ content: "a", textGrowth: "fixed-width" }, 300, 40, ctx);
  assert.deepEqual([fw.width, fw.height], [300, "hug"]);
  const fill = penTextProps({ content: "a", textGrowth: "fixed-width" }, "fill", undefined, ctx);
  assert.deepEqual([fill.width, fill.height], ["fill", "hug"]);
  const fwh = penTextProps({ content: "a", textGrowth: "fixed-width-height", textAlignVertical: "bottom" }, 300, 40, ctx);
  assert.deepEqual([fwh.width, fwh.height, fwh.verticalAlign], [300, 40, "bottom"]);
  // Sin ancho no hay salto de línea posible: abraza.
  const noW = penTextProps({ content: "a", textGrowth: "fixed-width-height" }, undefined, 40, ctx);
  assert.deepEqual([noW.width, noW.height], ["hug", "hug"]);
});

test("penText: interlineado de la fuente cuando falta lineHeight; el dado se respeta", () => {
  const { ctx } = ctxWith();
  assert.equal(penTextProps({ content: "a", fontFamily: "Inter Tight" }, undefined, undefined, ctx).lineHeight, 1.21);
  assert.equal(penTextProps({ content: "a" }, undefined, undefined, ctx).lineHeight, 1.21);
  assert.equal(penTextProps({ content: "a", fontFamily: "Poppins" }, undefined, undefined, ctx).lineHeight, 1.5);
  assert.equal(penTextProps({ content: "a", fontFamily: "Inter", lineHeight: 1.4 }, undefined, undefined, ctx).lineHeight, 1.4);
  assert.equal(penTextProps({ content: "a", lineHeight: 0 }, undefined, undefined, ctx).lineHeight, 1.21);
  assert.equal(penFontLineHeight("Familia Rara"), 1.2);
  assert.equal(penFontLineHeight("__proto__"), 1.2);
});

test("penText: estilo (peso, cursiva, espaciado, alineación, decoración, enlace)", () => {
  const { ctx, warnings } = ctxWith();
  const t = penTextProps({
    content: "Hola", fill: ["#000000", "#FF0000"], fontFamily: "Inter Tight", fontSize: 14, fontWeight: "600", fontStyle: "italic",
    letterSpacing: -0.15, textAlign: "center", underline: true, strikethrough: true, href: "https://example.com",
  }, undefined, undefined, ctx);
  assert.deepEqual(
    [t.color, t.fontFamily, t.fontSize, t.fontWeight, t.fontStyle, t.letterSpacing, t.textAlign, t.textDecoration, t.href],
    ["#FF0000", "Inter Tight", 14, 600, "italic", -0.15, "center", "underline", "https://example.com"],
  );
  assert.ok(warnings.includes(PEN_TEXT_WARN.decoration));
  const j = penTextProps({ content: "a", textAlign: "justify", strikethrough: true, href: "javascript:alert(1)", stroke: "#000" }, undefined, undefined, ctx);
  assert.deepEqual([j.textAlign, j.textDecoration, j.href], [undefined, "line-through", undefined]);
  for (const w of [PEN_TEXT_WARN.justify, PEN_TEXT_WARN.href, PEN_TEXT_WARN.strokeEffects]) assert.ok(warnings.includes(w), w);
  const sub = penTextProps({ content: "a", fontFamily: "Fuente Inventada XYZ" }, undefined, undefined, ctx);
  assert.equal(sub.fontFamily, "Inter");
  assert.ok(warnings.some((w) => /Fuente Inventada/.test(w)));
});

test("penText: pesos numéricos y por nombre; hostiles fuera", () => {
  const { ctx } = ctxWith();
  const w = (v: unknown) => penFontWeight(v, ctx);
  assert.deepEqual([w("400"), w("normal"), w("bold"), w("Semi Bold"), w("extra-bold"), w(550), w("650")], [400, 400, 700, 600, 800, 550, 650]);
  assert.deepEqual([w("0"), w(2000), w("abc"), w(""), w("x".repeat(100)), w({}), w(Number.NaN)], [undefined, undefined, undefined, undefined, undefined, undefined, undefined]);
});

test("penText: contenido por tramos y topes; variables con aviso", () => {
  const { ctx, warnings } = ctxWith();
  assert.equal(penTextContent([{ content: "Ho" }, { content: "la" }, 3, null], ctx), "Hola");
  assert.ok(warnings.includes(PEN_TEXT_WARN.spans));
  assert.equal(penTextContent("x".repeat(MAX_PEN_TEXT_CHARS + 10), ctx).length, MAX_PEN_TEXT_CHARS);
  assert.equal(penTextContent({}, ctx), "");
  const vars = readPenVariables({ size: { type: "number", value: 18 }, ink: { type: "color", value: "#123456" } }, null);
  const v = createPenCtx(() => {}, { vars });
  const t = penTextProps({ content: "a", fontSize: "$size", fill: "$ink", fontWeight: "$nada" }, undefined, undefined, v);
  assert.deepEqual([t.fontSize, t.color, t.fontWeight], [18, "#123456", undefined]);
});

test("penText: la nota es una nota adhesiva de Jav con su texto; Jav la valida", () => {
  const { ctx } = ctxWith();
  const n = penNote({ type: "note", content: "Revisar", color: "#AABBCC", width: 240 }, ctx)!;
  assert.deepEqual([n.type, n.note, n.fill, n.width, n.height, n.children![0]!.text], ["frame", true, "#AABBCC", 240, 200, "Revisar"]);
  const { node } = penToPasteNode([{ type: "note", x: 5, y: 6, content: "Hola", name: "Nota" }], { x: 0, y: 0 });
  assert.equal(node.fill, "#FEE484");
  const taken = new Set<string>();
  const stack: NodeInput[] = [node];
  while (stack.length) {
    const c = stack.pop()!;
    c.id = newId(taken);
    if (c.children) stack.push(...c.children);
  }
  assert.ok(applyOps(starterDocument(), [{ op: "insert", parent: null, node }]).doc);
});

test("penText: relleno que no pinta → texto transparente; degradado → color medio con aviso; espaciado acotado", () => {
  const { ctx, warnings } = ctxWith();
  const off = penTextProps({ content: "x", fill: [{ type: "color", color: "#f00", enabled: false }] }, undefined, undefined, ctx);
  assert.equal(off.color, PEN_TEXT_INVISIBLE);
  assert.equal(penTextProps({ content: "x", fill: { type: "image", url: "./a.png" } }, undefined, undefined, ctx).color, PEN_TEXT_INVISIBLE);
  // Una variable sin resolver no esconde el texto: queda el color de Jav.
  assert.equal(penTextProps({ content: "x", fill: "$tinta" }, undefined, undefined, ctx).color, undefined);
  const g = penTextProps({ content: "x", fill: { type: "gradient", colors: [{ color: "#000000", position: 0 }, { color: "#FFFFFF", position: 1 }] } }, undefined, undefined, ctx);
  assert.equal(g.color, "#808080");
  assert.ok(warnings.includes(PEN_TEXT_WARN.gradient));
  assert.equal(penTextProps({ content: "x", letterSpacing: 1e9 }, undefined, undefined, ctx).letterSpacing, 1000);
  assert.equal(penTextProps({ content: "x", letterSpacing: -1e9 }, undefined, undefined, ctx).letterSpacing, -1000);
});

test("penText: la familia se busca en el catálogo una vez por pegado", () => {
  const { ctx } = ctxWith();
  for (let i = 0; i < 5; i++) penTextProps({ content: "a", fontFamily: "Fuente Inventada XYZ" }, undefined, undefined, ctx);
  assert.equal(ctx.memo.fonts.size, 1);
});
