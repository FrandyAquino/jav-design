import assert from "node:assert/strict";
import { test } from "node:test";
import { isPenClipboardHtml, PEN_PASTE_ERRORS, PenImportError, readPenClipboard } from "../../../src/core/pen/penClipboard.ts";
import { PEN_CONVERT_ERRORS, PEN_CONVERT_LIMITS, PEN_CONVERT_WARN, penToPasteNode } from "../../../src/core/pen/penConvert.ts";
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
  const two = penToPasteNode([{ ...card, x: 100, y: 50 }, { type: "rectangle", x: 400, y: 80, width: 10, height: 10, fill: "$brand" }, { type: "script", x: 100, y: 50 }], { x: 0, y: 0 });
  assert.equal(two.node.type, "group");
  assert.deepEqual(two.node.children!.map((c) => [c.x, c.y]), [[0, 0], [300, 30]]);
  assert.ok(two.warnings.some((w) => /variables/.test(w)) && two.warnings.some((w) => /«script»/.test(w)));
  assert.ok(insert(two.node).doc);

  const many = { type: "frame", children: Array.from({ length: PEN_CONVERT_LIMITS.maxNodes + 1 }, () => ({ type: "rectangle", width: 1, height: 1 })) };
  assert.throws(() => penToPasteNode([many], { x: 0, y: 0 }), (e: Error) => e.message === PEN_CONVERT_ERRORS.tooMany);
  let deep: Record<string, unknown> = { type: "frame" };
  for (let i = 0; i < 100; i++) deep = { type: "frame", children: [deep] };
  assert.throws(() => penToPasteNode([deep], { x: 0, y: 0 }), { message: PEN_CONVERT_ERRORS.tooDeep });
  assert.throws(() => penToPasteNode([{ type: "script" }, "x", null], { x: 0, y: 0 }));
});

test("Pen cuenta las capas que genera y mide el último hijo de un frame ancho", () => {
  const at = { x: 1, y: 2 };
  const dot = { type: "rectangle", width: 1, height: 1 };
  const many = Array.from({ length: PEN_CONVERT_LIMITS.maxNodes - 1 }, () => dot);
  const { node } = penToPasteNode([{ type: "frame", layout: "none", children: [...many.slice(1), { ...dot, x: 9000 }] }], at);
  assert.equal(node.width, 9001);
  assert.equal(node.children!.length, 9999);
  assert.throws(() => penToPasteNode([...many, dot], at), { message: PEN_CONVERT_ERRORS.tooMany });
  assert.throws(() => penToPasteNode([{ type: "frame", children: [...many.slice(1), { type: "note", content: "Hola" }] }], at),
    { message: PEN_CONVERT_ERRORS.tooMany });
});

test("Pen da caja numérica a vectores flexibles para que el insert no pierda el frame", () => {
  const { node, warnings } = penToPasteNode([{ type: "frame", layout: "vertical", width: 300, padding: [8, 20], children: [
    { type: "path", width: "fill_container", height: "fit_content", geometry: "M0 0 L8 8" },
    { type: "polygon", polygonCount: 5, width: "fit_content", height: 24 },
    { type: "ellipse", innerRadius: 0.25, width: "fill_container", height: 30 },
  ] }], { x: 0, y: 0 });
  assert.deepEqual(node.children!.map(n => [n.width, n.height]), [[260, 8], [24, 24], [260, 30]]);
  assert.ok(warnings.some(w => w.includes("vector")));
  assert.ok(insert(node).doc);
});

test("pen: giro con caja conocida (texto fijo, frame fit calculable) se coloca exacto; en auto layout o tamaño automático, aviso", () => {
  // Pen: 90° antihorario desde la esquina superior izquierda (x, y) → la caja girada sube desde ese punto.
  const visual = (n: NodeInput, size?: [number, number]) => {
    const [w, h] = size ?? [n.width as number, n.height as number];
    // Jav gira ±90° desde el centro: la caja visual es la traspuesta centrada.
    const cx = (n.x ?? 0) + w / 2, cy = (n.y ?? 0) + h / 2;
    return [cx - h / 2, cy - w / 2, cx + h / 2, cy + w / 2].map((v) => Math.round(v * 100) / 100);
  };
  const free = (child: Record<string, unknown>) => penToPasteNode([{ type: "frame", layout: "none", width: 800, height: 400, children: [child] }], { x: 0, y: 0 });
  // Texto fixed-width-height 100 × 20 en (200, 130): en Pen ocupa x 200..220, y 30..130.
  const text = free({ type: "text", content: "Rotado", textGrowth: "fixed-width-height", width: 100, height: 20, x: 200, y: 130, rotation: 90 });
  const t = text.node.children![0]!;
  assert.equal(t.rotation, -90);
  assert.deepEqual(visual(t), [200, 30, 220, 130]);
  assert.deepEqual(text.warnings, []);
  // Frame que abraza a hijos numéricos: sigue siendo hug, pero se mide (40 × 10) y el giro también es exacto.
  const hug = free({ type: "frame", x: 600, y: 30, rotation: 90, children: [{ type: "rectangle", width: 40, height: 10 }] });
  const h = hug.node.children![0]!;
  assert.deepEqual([h.width, h.height], ["hug", "hug"]);
  assert.deepEqual(visual(h, [40, 10]), [600, -10, 610, 30]);
  assert.deepEqual(hug.warnings, []);
  // Texto automático girado: no se sabe su tamaño → aviso.
  assert.ok(free({ type: "text", content: "x", x: 10, y: 10, rotation: 90 }).warnings.some((w) => w.startsWith(PEN_CONVERT_WARN.rotateAuto)));
  // En un auto layout Jav ignora x/y: no se escriben y se avisa.
  const flow = penToPasteNode([{ type: "frame", layout: "horizontal", children: [{ type: "icon", icon: "x", width: 16, height: 16, rotation: 90 }] }], { x: 0, y: 0 });
  const icon = flow.node.children![0]!;
  assert.deepEqual([icon.x, icon.y, icon.rotation], [undefined, undefined, -90]);
  assert.ok(flow.warnings.some((w) => w.startsWith(PEN_CONVERT_WARN.rotateFlow)));
  assert.ok(insert(text.node).doc && insert(hug.node).doc && insert(flow.node).doc);
});

test("pen: efectos de iconos se traducen; los de grupos se avisan", () => {
  const shadow = { type: "shadow", color: "#00000040", blur: 4, offset: { x: 0, y: 2 } };
  const { node, warnings } = penToPasteNode([{ type: "frame", layout: "none", width: 100, height: 100, children: [
    { type: "group", effect: shadow, children: [{ type: "rectangle", width: 5, height: 5 }] },
    { type: "icon", icon: "x", x: 10, y: 10, effect: [shadow, { type: "blur", radius: 2 }] },
  ] }], { x: 0, y: 0 });
  const [group, icon] = node.children!;
  assert.equal(group!.shadow, undefined);
  assert.ok(warnings.includes(PEN_CONVERT_WARN.groupEffects));
  assert.deepEqual([icon!.shadow, icon!.blur], [{ x: 0, y: 2, blur: 4, color: "#00000040" }, 2]);
  assert.ok(insert(node).doc);
});

test("web de Pen: frame web con dispositivo, tamaño y radio de fábrica; sin dirección válida, aviso y hueco", () => {
  const paste = (raw: object) => penToPasteNode([{ type: "browser", ...raw }], { x: 0, y: 0 });
  const free = paste({ url: "https://pen.dev", width: 1200, height: 700 });
  assert.deepEqual(free.node.web, { url: "https://pen.dev/", device: "desktop" });
  assert.equal(free.node.width, 1200);
  assert.equal(free.node.radius, 16);
  assert.equal(free.node.fill, "#e4e4e7");
  assert.deepEqual(free.warnings, []);
  insert(free.node);
  assert.equal(paste({ url: "https://pen.dev", deviceId: "tablet-landscape", width: 1024 }).node.web?.device, "tablet");
  assert.equal(paste({ url: "https://pen.dev", width: 390, cornerRadius: 0 }).node.web?.device, "mobile");
  assert.equal(paste({ url: "https://pen.dev" }).node.width, 1440, "sin tamaño, el del dispositivo");
  for (const url of [undefined, "", "./demo.html", "file:///etc/passwd", "javascript:alert(1)", "https://u:p@pen.dev/", "http://127.0.0.1:4573/"]) {
    const bad = paste({ url, width: 800, height: 600 });
    assert.equal(bad.node.web, undefined, String(url));
    assert.equal(bad.node.type, "frame");
    assert.deepEqual(bad.warnings, [PEN_CONVERT_WARN.webAddress]);
  }
});
