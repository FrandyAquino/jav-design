import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { NodeInput } from "../../../src/core/model/schema.ts";
import { apply as applyMatrix, nodeMatrix } from "../../../src/core/model/transform.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { WEB_WARNINGS, webImportOp, webTreeToNode } from "../../../src/core/web/webImport.ts";
import { parseWebTree, WEB_SECRET_MASK, type WebTree } from "../../../src/core/web/webTree.ts";

// Spec 066 · D3: conversión de los campos v2 (los casos v1 siguen en webImport.test.ts, sin tocar).

const CANARIO = "CANARIO-066-contraseña";
const FONT = { families: ["Inter"], size: 16, weight: 400, italic: false, lineHeight: null, letterSpacing: 0, color: "rgb(17, 17, 17)", align: "left", transform: "none", decoration: "none" };
const opts = { name: "localhost · Escritorio 1440", images: new Map() };
const textAt = (x: number, y: number, w: number, h: number, extra: Record<string, unknown> = {}) => ({ k: "text", tag: "p", box: { x, y, w, h }, text: "Hola", font: FONT, mixed: false, ...extra });
const card = (box: { x: number; y: number; w: number; h: number }, children: unknown[], extra: Record<string, unknown> = {}) => ({
  k: "box", tag: "div", box, style: { bg: "rgb(240, 240, 240)" }, children, ...extra,
});
const field = (extra: Record<string, unknown> = {}) => ({
  k: "field", tag: "input", box: { x: 100, y: 200, w: 13, h: 13 }, style: {}, text: "", font: FONT, placeholder: false, ...extra,
});
const treeOf = (children: unknown[], v = 2): WebTree =>
  parseWebTree({
    v,
    viewport: { w: 1440, h: 900 },
    page: { w: 1440, h: 1000, measuredH: 1000, bg: "rgb(255, 255, 255)" },
    root: { k: "box", tag: "body", box: { x: 0, y: 0, w: 1440, h: 1000 }, style: {}, children },
    images: [],
    svgs: [],
    counts: { pseudo: 0, mixed: 0, transformed: 0, gradients: 0, placeholders: 0, lazy: 0, cut: { nodes: false, depth: false, height: false, text: false } },
  });
const kidsOf = (tree: WebTree) => webTreeToNode(tree, opts).node.children ?? [];
const apply = (op: Op) => applyOps(blankDocument("Prueba"), [op]);
const close = (a: unknown, b: number, msg?: string) => assert.ok(typeof a === "number" && Math.abs(a - b) <= 0.02, `${msg ?? ""} ${String(a)} ≈ ${b}`);

/** Centro en la página de un punto local (lx, ly) de una caja sin girar `box` con giro `rot` desde su centro. */
function pageOf(box: { x: number; y: number; w: number; h: number }, rot: number, lx: number, ly: number) {
  const d = applyMatrix(nodeMatrix({ rotation: rot }), { x: lx - box.w / 2, y: ly - box.h / 2 });
  return { x: box.x + box.w / 2 + d.x, y: box.y + box.h / 2 + d.y };
}

test("rot → rotation con la caja sin girar (spec 013), también en raíz de página", () => {
  const [a, b] = kidsOf(treeOf([textAt(100, 50, 200, 40, { rot: 12 }), textAt(400, 50, 200, 40, { rot: -30 })]));
  assert.equal(a?.rotation, 12);
  assert.equal(a?.x, 100);
  assert.equal(a?.y, 50);
  assert.equal(b?.rotation, -30);
  const out = webImportOp(treeOf([textAt(100, 50, 200, 40, { rot: 12 })]), opts, null);
  const doc = apply(out.op).doc.pages[0]!.children[0]!.children![0]!;
  assert.equal(doc.rotation, 12);
  assert.ok(!out.warnings.includes(WEB_WARNINGS.transformed(1)), "un giro reconstruido no avisa de transformación");
});

test("rot absoluto: el hijo de un marco girado sale con la rotación relativa y en coordenadas locales", () => {
  const parent = { x: 100, y: 100, w: 300, h: 200 };
  const local = { x: 20, y: 30, w: 120, h: 24 };
  // Mismo giro que el padre: en la página su centro está girado con él.
  const c = pageOf(parent, 12, local.x + local.w / 2, local.y + local.h / 2);
  const child = textAt(c.x - local.w / 2, c.y - local.h / 2, local.w, local.h, { rot: 12 });
  // Sin rot dentro de un girado: no gira en la página, así que en Jav lleva −12.
  const c2 = pageOf(parent, 12, 200, 150);
  const straight = textAt(c2.x - 40, c2.y - 10, 80, 20);
  const [frame] = kidsOf(treeOf([card(parent, [child, straight], { rot: 12 })]));
  assert.equal(frame?.type, "frame");
  assert.equal(frame?.rotation, 12);
  const [k1, k2] = frame!.children ?? [];
  assert.equal(k1?.rotation, undefined, "mismo giro que el padre: sin rotación propia");
  close(k1?.x, local.x, "x local");
  close(k1?.y, local.y, "y local");
  assert.equal(k2?.rotation, -12);
  close(k2?.x, 160);
  close(k2?.y, 140);
});

test("caja sin pintura girada se aplana sin perder el giro de sus hijos", () => {
  const child = textAt(50, 60, 100, 20, { rot: 30 });
  const [only] = kidsOf(treeOf([{ k: "box", tag: "div", box: { x: 40, y: 40, w: 200, h: 100 }, style: {}, children: [child], rot: 30 }]));
  assert.equal(only?.type, "text");
  assert.equal(only?.rotation, 30);
  assert.equal(only?.x, 50);
  assert.equal(only?.y, 60);
});

test("hijos girados de un auto layout conservan la rotación sin alterar el layout", () => {
  const flex = { dir: "row", wrap: false, align: "flex-start", justify: "flex-start", gap: [0, 10], pad: [0, 0, 0, 0] };
  const kids = [card({ x: 0, y: 0, w: 50, h: 50 }, []), card({ x: 60, y: 0, w: 50, h: 50 }, [], { rot: 30 }), card({ x: 120, y: 0, w: 50, h: 50 }, [])];
  const [row] = kidsOf(treeOf([{ k: "box", tag: "div", box: { x: 0, y: 0, w: 400, h: 50 }, style: { bg: "rgb(1,2,3)" }, children: kids, flex }]));
  assert.equal(row?.layout, "horizontal");
  assert.equal(row?.gap, 10);
  const items = row!.children ?? [];
  assert.deepEqual(items.map((k) => k.rotation), [undefined, 30, undefined]);
  for (const item of items) assert.equal(Object.hasOwn(item, "x") || Object.hasOwn(item, "y"), false);
  apply(webImportOp(treeOf([{ k: "box", tag: "div", box: { x: 0, y: 0, w: 400, h: 50 }, style: { bg: "rgb(1,2,3)" }, children: kids, flex }]), opts, null).op);
});

test("un contenedor flex girado infiere el auto layout en su sistema local", () => {
  const box = { x: 200, y: 200, w: 300, h: 60 };
  const flex = { dir: "row", wrap: false, align: "flex-start", justify: "flex-start", gap: [0, 20], pad: [10, 10, 10, 10] };
  const item = (lx: number) => {
    const c = pageOf(box, -30, lx + 40, 30);
    return card({ x: c.x - 40, y: c.y - 20, w: 80, h: 40 }, [], { rot: -30 });
  };
  const [row] = kidsOf(treeOf([{ k: "box", tag: "div", box, style: { bg: "rgb(1,2,3)" }, children: [item(10), item(110)], flex, rot: -30 }]));
  assert.equal(row?.rotation, -30);
  assert.equal(row?.layout, "horizontal");
  assert.equal(row?.gap, 20);
  assert.deepEqual((row?.children ?? []).map((k) => k.rotation), [undefined, undefined]);
});

test("casilla y opción se dibujan con nodos de Jav (tamaño medido, borde gris y marca del acento)", () => {
  const [unchecked, checked, radio, radioOff, tiny] = kidsOf(
    treeOf([
      field({ control: "checkbox" }),
      field({ control: "checkbox", checked: true, box: { x: 100, y: 240, w: 18, h: 18 }, accent: "rgb(47, 111, 222)" }),
      field({ control: "radio", checked: true, box: { x: 100, y: 280, w: 13, h: 13 } }),
      field({ control: "radio", box: { x: 100, y: 320, w: 20, h: 20 } }),
      field({ control: "checkbox", box: { x: 100, y: 360, w: 4, h: 4 } }),
    ]),
  );
  // Sin marcar: del tamaño medido (13 px de serie), fondo blanco y borde gris de Chrome.
  assert.equal(unchecked?.type, "frame");
  assert.equal(unchecked?.width, 13);
  assert.equal(unchecked?.height, 13);
  close(unchecked?.x, 100, "en la caja medida");
  assert.equal(unchecked?.fill, "#ffffff");
  assert.deepEqual(unchecked?.stroke, { color: "#767676", width: 1, align: "inside" });
  assert.equal(unchecked?.children, undefined);
  // Casilla marcada: rellena del acento de la página, sin borde, con el check en blanco.
  assert.equal(checked?.width, 18);
  assert.equal(checked?.fill, "#2f6fde");
  assert.equal(checked?.stroke, undefined);
  assert.equal(checked?.children?.[0]?.type, "icon");
  assert.equal(checked?.children?.[0]?.icon, "check");
  assert.equal(checked?.children?.[0]?.color, "#ffffff");
  // Opción marcada sin accent-color: azul de serie de Chrome en el borde y el punto.
  assert.equal(radio?.radius, 6.5);
  assert.equal((radio?.stroke as { color: string }).color, "#0075ff");
  assert.equal(radio?.fill, "#ffffff");
  assert.equal(radio?.children?.[0]?.type, "ellipse");
  assert.equal(radio?.children?.[0]?.fill, "#0075ff");
  close(radio?.children?.[0]?.width, 7.8);
  assert.equal(radioOff?.children, undefined);
  assert.equal(radioOff?.width, 20);
  close(radioOff?.x, 100);
  // Fuera de 8–64 px: 16 centrado en la caja.
  assert.equal(tiny?.width, 16);
  close(tiny?.x, 94);
  const out = webImportOp(treeOf([field({ control: "checkbox", checked: true }), field({ control: "radio", checked: true, box: { x: 0, y: 0, w: 13, h: 13 } })]), opts, null);
  assert.equal(out.stats.nodes, 1 + 4);
  const frame = apply(out.op).doc.pages[0]!.children[0]!;
  assert.equal(frame.children?.[0]?.children?.[0]?.icon, "check");
});

test("campos v2 con padding medido: textarea arriba, input centrado, select con flecha", () => {
  const PAD = [10, 12, 10, 12];
  const [area, input, select, plain, button, menuRow] = kidsOf(
    treeOf([
      field({ tag: "textarea", text: "Una nota larga", box: { x: 0, y: 0, w: 328, h: 84 }, pad: PAD }),
      field({ text: "Juan", box: { x: 0, y: 100, w: 328, h: 42 }, pad: PAD }),
      field({ tag: "select", text: "Propuesta", box: { x: 0, y: 160, w: 328, h: 41 }, pad: PAD, arrow: true, font: { ...FONT, size: 15 } }),
      field({ tag: "select", text: "Sin flecha", box: { x: 0, y: 220, w: 328, h: 41 }, pad: PAD }),
      field({ tag: "button", text: "Guardar", box: { x: 0, y: 280, w: 120, h: 40 }, font: { ...FONT, align: "center" } }),
      field({ tag: "button", text: "Fila de menú", box: { x: 0, y: 330, w: 220, h: 32 } }),
    ]),
  );
  assert.equal(area?.layout, "vertical");
  assert.equal(area?.align, "start");
  assert.deepEqual(area?.padding, PAD);
  assert.equal(area?.children?.[0]?.width, "fill");
  assert.equal(input?.layout, "horizontal");
  assert.equal(input?.align, "center");
  assert.deepEqual(input?.padding, PAD);
  // Chrome añade 4 px de sangría al texto de un select nativo; la flecha va fuera del auto layout, a la derecha.
  assert.deepEqual(select?.padding, [10, 12, 10, 16]);
  const arrow = select?.children?.[1];
  assert.equal(arrow?.type, "icon");
  assert.equal(arrow?.icon, "chevron-down");
  assert.equal(arrow?.absolute, true);
  assert.equal(arrow?.width, 18);
  assert.equal(arrow?.color, "#111111");
  close((arrow?.x as number) + 9, 328 - 18 * 0.42, "centro cerca del borde derecho");
  close((arrow?.y as number) + 9, 41 / 2 - 1, "centro 1 px sobre el centro");
  assert.equal(plain?.children?.length, 1, "appearance: none, sin flecha");
  assert.deepEqual(button?.padding, [0, 8], "un botón no cambia");
  assert.equal(button?.justify, "center");
  assert.equal(menuRow?.justify, "start", "un botón con text-align: left no centra su etiqueta");
  // Lo que se aplica al documento: un nodo más por flecha y padding nunca mayor que el campo.
  const out = webImportOp(treeOf([field({ tag: "select", text: "X", box: { x: 0, y: 0, w: 20, h: 10 }, pad: [8, 30, 8, 30], arrow: true })]), opts, null);
  assert.equal(out.stats.nodes, 1 + 3);
  const doc = apply(out.op).doc.pages[0]!.children[0]!.children![0]!;
  const p = doc.padding as number[];
  assert.ok(p[1]! + p[3]! <= 20 && p[0]! + p[2]! <= 10, JSON.stringify(p));
  assert.equal(doc.children?.[1]?.icon, "chevron-down");
});

test("secret: el valor nunca llega al documento (C2)", () => {
  const tree = treeOf([field({ secret: true, text: CANARIO, box: { x: 0, y: 0, w: 200, h: 32 } }), field({ secret: true, text: "Contraseña", placeholder: true, box: { x: 0, y: 40, w: 200, h: 32 } })]);
  assert.equal(tree.counts.invalid, 1);
  const out = webImportOp(tree, opts, null);
  const doc = apply(out.op).doc;
  for (const value of [tree, out, doc]) assert.ok(!JSON.stringify(value).includes(CANARIO), "sin canario");
  const texts: string[] = [];
  const walk = (n: NodeInput) => {
    if (n.type === "text" && typeof n.text === "string") texts.push(n.text);
    for (const c of n.children ?? []) walk(c);
  };
  walk(webTreeToNode(tree, opts).node);
  assert.deepEqual(texts, [WEB_SECRET_MASK, "Contraseña"]);
});

test("v1 con claves v2: ni gira ni dibuja casillas (resultado de siempre)", () => {
  const [t, f] = kidsOf(treeOf([textAt(100, 50, 200, 40, { rot: 12 }), field({ control: "checkbox", checked: true, text: "Sí" })], 1));
  assert.equal(t?.rotation, undefined);
  assert.equal(f?.name, "Campo");
  assert.equal(f?.width, 13);
  assert.equal(f?.children?.[0]?.text, "Sí");
});

test("rotaciones de salida siempre válidas para applyOps (−180, 180]", () => {
  const parent = { x: 300, y: 300, w: 100, h: 100 };
  const kids = [textAt(310, 310, 50, 20, { rot: -170 }), textAt(320, 330, 50, 20, { rot: 179.99 })];
  const out = webImportOp(treeOf([card(parent, kids, { rot: 170 })]), opts, null);
  const frame = apply(out.op).doc.pages[0]!.children[0]!.children![0]!;
  assert.equal(frame.rotation, 170);
  for (const k of frame.children ?? []) assert.ok(typeof k.rotation === "number" && k.rotation > -180 && k.rotation <= 180, String(k.rotation));
  assert.deepEqual((frame.children ?? []).map((k) => k.rotation), [20, 9.99]);
});
