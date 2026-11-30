import assert from "node:assert/strict";
import { test } from "node:test";
import { isPenClipboardHtml, PEN_PASTE_ERRORS, PenImportError, readPenClipboard } from "../../../src/core/pen/penClipboard.ts";
import { PEN_CONVERT_ERRORS, PEN_CONVERT_LIMITS, penToPasteNode } from "../../../src/core/pen/penConvert.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { newId } from "../../../src/core/model/id.ts";
import type { NodeInput } from "../../../src/core/model/schema.ts";

/** HTML como el que deja Pen en el portapapeles (datos sintéticos). */
const penHtml = (nodes: unknown[]) =>
  `<meta charset='utf-8'><span data-pen-node-clipboard="${Buffer.from(JSON.stringify({ source: "x", localData: [], remoteData: { nodes } })).toString("base64")}">Node ID: a</span>`;

const card = {
  type: "frame", id: "card", x: 3000, y: 9000, name: "Tarjeta", width: 320, layout: "vertical", gap: 8, padding: [16, 20],
  fill: "#FFFFFF", cornerRadius: 12, stroke: "#E5E5E5", strokeWidth: { bottom: 1 }, strokeAlignment: "inner",
  effect: [{ type: "shadow", shadowType: "outer", color: "#0000001A", offset: { x: 0, y: 4 }, blur: 12 }, { type: "background_blur", radius: 20 }],
  children: [
    { type: "text", id: "t", content: "Hola", fill: "#161924", fontFamily: "Inter Tight", fontSize: 14, fontWeight: "500", lineHeight: 1.4, letterSpacing: -0.15 },
    { type: "frame", id: "row", width: "fill_container", justifyContent: "space_between", alignItems: "center", children: [
      { type: "icon", id: "i", icon: "x", library: "lucide", width: 16, height: 16, fill: "#73757C" },
      { type: "path", id: "p", x: 1.5, y: 1.5, width: 12, height: 9, geometry: "M0 0l12 0l0 9", stroke: "#50525B", strokeWidth: 1.5, strokeLinecap: "round" },
    ] },
    { type: "rectangle", id: "img", width: 40, height: 40, fill: ["#FFFFFF", { type: "image", enabled: true, url: "file:///x.png", mode: "cover" }] },
    { type: "frame", id: "free", width: "fill_container(540)", layout: "none", height: 20, enabled: false, children: [
      { type: "ellipse", id: "e", x: 4, y: 6, width: 8, height: 8, fill: "#3D8B5A" },
      { type: "frame", id: "inner", width: "fill_container(120)", height: 10 },
    ] },
  ],
};

function insert(node: NodeInput) {
  const taken = new Set<string>();
  const stack = [node];
  while (stack.length) {
    const n = stack.pop()!;
    n.id = newId(taken);
    if (n.children) stack.push(...n.children);
  }
  return applyOps(starterDocument(), [{ op: "insert", parent: null, node }]);
}

test("pen: detecta y lee el portapapeles; rechaza lo que no se puede usar", () => {
  const html = penHtml([card]);
  assert.ok(isPenClipboardHtml(html));
  assert.equal(isPenClipboardHtml("<span data-buffer='(figma)'></span>"), false);
  assert.equal(readPenClipboard("<p>hola</p>"), null);
  assert.equal((readPenClipboard(html)![0] as { id: string }).id, "card");
  assert.throws(() => readPenClipboard('<span data-pen-node-clipboard="!!no-base64!!">'), PenImportError);
  assert.throws(() => readPenClipboard(`<span data-pen-node-clipboard="${Buffer.from("{}").toString("base64")}">`), (e: Error) => e.message === PEN_PASTE_ERRORS.unreadable);
  assert.throws(() => readPenClipboard(penHtml([])), (e: Error) => e.message === PEN_PASTE_ERRORS.empty);
});

test("pen: traduce layout, tamaños, pinturas, bordes por lado y efectos; Jav lo valida", () => {
  const { node, warnings } = penToPasteNode(readPenClipboard(penHtml([card]))!, { x: 10, y: 20 });
  assert.deepEqual([node.x, node.y, node.width, node.height, node.layout, node.padding], [10, 20, 320, "hug", "vertical", [16, 20]]);
  assert.deepEqual(node.stroke, { color: "#E5E5E5", width: 1, sides: ["bottom"] });
  assert.deepEqual(node.shadow, { x: 0, y: 4, blur: 12, color: "#0000001A" });
  assert.equal(node.backdropBlur, 20);
  const [text, row, img, free] = node.children!;
  assert.deepEqual([text!.type, text!.text, text!.color, text!.fontWeight, text!.width, text!.x], ["text", "Hola", "#161924", 500, "hug", undefined]);
  // Sin `layout`, un frame de Pen es horizontal; fill_container dentro de auto layout = fill.
  assert.deepEqual([row!.layout, row!.width, row!.justify, row!.align], ["horizontal", "fill", "between", "center"]);
  assert.deepEqual([row!.children![1]!.type, row!.children![1]!.viewBox, row!.children![1]!.strokeCap], ["path", [0, 0, 12, 9], "round"]);
  // Rellenos de abajo arriba en Pen → la primera capa de Jav es la de arriba (la imagen, como marcador).
  assert.deepEqual(img!.fill, ["#D9D9D9", "#FFFFFF"]);
  assert.equal(free!.visible, false);
  // En un frame libre, fill_container(N) usa el ancho de respaldo y los hijos conservan x/y.
  assert.deepEqual([free!.children![0]!.x, free!.children![0]!.y, free!.children![1]!.width], [4, 6, 120]);
  assert.ok(warnings.some((w) => /imágenes/.test(w)));
  assert.ok(insert(node).doc);
});

test("pen: varias raíces van en un grupo; tipos desconocidos y variables se avisan; topes", () => {
  const two = penToPasteNode([{ ...card, x: 100, y: 50 }, { type: "rectangle", x: 400, y: 80, width: 10, height: 10, fill: "$brand" }, { type: "note" }], { x: 0, y: 0 });
  assert.equal(two.node.type, "group");
  assert.deepEqual(two.node.children!.map((c) => [c.x, c.y]), [[0, 0], [300, 30]]);
  assert.ok(two.warnings.some((w) => /variables/.test(w)) && two.warnings.some((w) => /«note»/.test(w)));
  assert.ok(insert(two.node).doc);

  const many = { type: "frame", children: Array.from({ length: PEN_CONVERT_LIMITS.maxNodes + 1 }, () => ({ type: "rectangle", width: 1, height: 1 })) };
  assert.throws(() => penToPasteNode([many], { x: 0, y: 0 }), (e: Error) => e.message === PEN_CONVERT_ERRORS.tooMany);
  let deep: Record<string, unknown> = { type: "frame" };
  for (let i = 0; i < 100; i++) deep = { type: "frame", children: [deep] };
  assert.ok(penToPasteNode([deep], { x: 0, y: 0 }).warnings.some((w) => /anidadas/.test(w)));
  assert.throws(() => penToPasteNode([{ type: "note" }, "x", null], { x: 0, y: 0 }));
});
