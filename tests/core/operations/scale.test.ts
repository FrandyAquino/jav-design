import assert from "node:assert/strict";
import { test } from "node:test";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { MAX_BLUR } from "../../../src/core/model/paints.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { applyOps, MAX_CREATED_PER_BATCH, MAX_OPS_PER_BATCH, type Op } from "../../../src/core/operations/ops.ts";
import { MAX_OPS_EDITOR } from "../../../src/core/operations/limits.ts";
import { chunkScaleOps, SCALE_MAX, SCALE_MIN, scaleNodeProps, scaleOps, scalePatches } from "../../../src/core/operations/scale.ts";
import { defaultModes } from "../../../src/core/render/theme.ts";
import { resolveNumber } from "../../../src/core/render/resolve.ts";

const identity = (_id: string, d: { x: number; y: number }) => d;

function docWith(...nodes: unknown[]): JavDocument {
  return applyOps(
    starterDocument(),
    nodes.map((node) => ({ op: "insert", node }) as Op),
  ).doc;
}

const props = (doc: JavDocument, node: Partial<JavNode>, f: number) =>
  scaleNodeProps(doc, { id: "n", type: "rect", ...node } as JavNode, f, defaultModes(doc));

/** Ops del lote y, para leer cada nodo por separado, las props escaladas del plan (las mismas que la vista previa). */
function scaled(...args: Parameters<typeof scaleOps>) {
  const r = scaleOps(...args);
  const plan = scalePatches(...args);
  assert.equal(plan.detached, r.detached);
  return { ...r, patches: plan.patches as Record<string, Record<string, unknown>> };
}

test("límites exportados", () => {
  assert.equal(SCALE_MIN, 0.01);
  assert.equal(SCALE_MAX, 100);
});

test("K escala la celda del fondo de puntos junto con la tarjeta", () => {
  const paint = { type: "radial" as const, tile: [5, 5] as [number, number], stops: ["#999", "#fff"] };
  const doc = docWith({ type: "frame", id: "card", width: 100, height: 50, fill: [paint, "#fff"] });
  const bounds = { card: { x: 0, y: 0, w: 100, h: 50 } };
  const { ops } = scaleOps(doc, ["card"], bounds, { x: 0, y: 0 }, 2, identity);
  const card = locate(applyOps(doc, ops).doc, "card")!.node;
  assert.equal(card.width, 200);
  assert.deepEqual(card.fill, [{ ...paint, tile: [10, 10] }, "#fff"]);
  assert.equal(props(doc, card, 1).props.fill, undefined);
});

test("rect: radio, borde y sombra × 1.5", () => {
  const doc = starterDocument();
  const r = props(doc, { width: 100, height: 40, radius: 8, stroke: { color: "#000", width: 2 }, shadow: { x: 0, y: 4, blur: 12, spread: 2, color: "#0003" } }, 1.5);
  assert.deepEqual(r, {
    props: { width: 150, height: 60, radius: 12, stroke: { color: "#000", width: 3 }, shadow: { x: 0, y: 6, blur: 18, spread: 3, color: "#0003" } },
    detached: 0,
  });
  assert.deepEqual(props(doc, { radius: [4, 0, 8, 2] }, 2).props, { radius: [8, 0, 16, 4] });
});

test("listas de bordes y sombras conservan su forma salvo los números", () => {
  const doc = starterDocument();
  const stroke = [
    { color: "#000", width: 1, align: "outside" as const },
    { color: "#f00", width: 2, sides: ["top" as const] },
  ];
  const shadow = [
    { x: 1, y: 2, blur: 3, color: "#000" },
    { x: 0, y: 0, blur: 10, color: "#fff", inset: true },
  ];
  const r = props(doc, { stroke, shadow } as unknown as Partial<JavNode>, 2).props as Record<string, unknown>;
  assert.deepEqual(r.stroke, [
    { color: "#000", width: 2, align: "outside" },
    { color: "#f00", width: 4, sides: ["top"] },
  ]);
  assert.deepEqual(r.shadow, [
    { x: 2, y: 4, blur: 6, color: "#000" },
    { x: 0, y: 0, blur: 20, color: "#fff", inset: true },
  ]);
});

test("texto: fontSize y letterSpacing escalan; lineHeight no", () => {
  const doc = starterDocument();
  const r = props(doc, { type: "text", fontSize: 16, letterSpacing: 0.5, lineHeight: 1.4 }, 2);
  assert.deepEqual(r.props, { fontSize: 32, letterSpacing: 1 });
  // Redondeo a 2 decimales: 13 × 1.5 = 19.5; 13 × 1.333 = 17.329 → 17.33.
  assert.deepEqual(props(doc, { type: "text", fontSize: 13 }, 1.5).props, { fontSize: 19.5 });
  assert.deepEqual(props(doc, { type: "text", fontSize: 13 }, 1.333).props, { fontSize: 17.33 });
});

test("hug y fill se conservan; gap y padding escalan en todas sus formas", () => {
  const doc = starterDocument();
  assert.deepEqual(props(doc, { type: "frame", width: "hug", height: "fill", layout: "vertical", gap: 8, padding: [8, 16] }, 2).props, { gap: 16, padding: [16, 32] });
  assert.deepEqual(props(doc, { type: "frame", padding: 10 }, 0.5).props, { padding: 5 });
  assert.deepEqual(props(doc, { type: "frame", padding: [1, 2, 3, 4] }, 2).props, { padding: [2, 4, 6, 8] });
});

test("blur recortado a MAX_BLUR; tamaños con mínimo", () => {
  const doc = starterDocument();
  assert.deepEqual(props(doc, { blur: 200, backdropBlur: 10 }, 2).props, { blur: MAX_BLUR, backdropBlur: 20 });
  assert.deepEqual(props(doc, { width: 0.5, height: 100 }, 0.01).props, { width: SCALE_MIN, height: 1 });
});

test("$variable: se resuelve con los modos y se escribe como número (detached)", () => {
  const doc = starterDocument();
  const radius = resolveNumber(doc, "$jav.radius.sm", Number.NaN, defaultModes(doc));
  assert.ok(Number.isFinite(radius));
  const r = props(doc, { radius: "$jav.radius.sm", gap: "$no.existe" as unknown as number }, 2);
  assert.deepEqual(r, { props: { radius: radius * 2 }, detached: 1 });
});

test("$variable con modos: vale la del modo activo del nodo (theme del ancestro)", () => {
  const doc = starterDocument();
  const axis = doc.themes![0]!;
  const dark = axis.modes[1]!.id;
  doc.variables["t.r"] = { type: "number", value: 4, axis: axis.id, values: { [dark]: 10 } };
  const themed = applyOps(doc, [
    { op: "insert", node: { id: "p", type: "frame", x: 0, y: 0, width: 100, height: 100, theme: { [axis.id]: dark }, children: [{ id: "c", type: "rect", x: 0, y: 0, width: 10, height: 10, radius: "$t.r" }] } },
  ]).doc;
  const r = scaled(themed, ["p"], { p: { x: 0, y: 0, w: 100, h: 100 } }, { x: 0, y: 0 }, 2, identity);
  assert.equal(r.detached, 1);
  assert.equal(r.patches["c"]!.radius, 20);
});

test("f = 1 → sin ops", () => {
  const doc = docWith({ id: "a", type: "rect", x: 0, y: 0, width: 10, height: 10, radius: 2 });
  assert.deepEqual(scaleOps(doc, ["a"], {}, { x: 0, y: 0 }, 1, identity), { ops: [], detached: 0 });
  assert.deepEqual(scalePatches(doc, ["a"], {}, { x: 0, y: 0 }, 1, identity), { patches: {}, roots: [], detached: 0 });
});

test("frame libre: colocación desde el ancla y descendientes × f", () => {
  const doc = docWith({
    id: "card",
    type: "frame",
    x: 100,
    y: 100,
    width: 200,
    height: 100,
    radius: 12,
    children: [
      { id: "dot", type: "rect", x: 10, y: 20, width: 30, height: 30, locked: true },
      { id: "label", type: "text", x: 50, y: 5, text: "Hola", fontSize: 16, lineHeight: 1.4 },
    ],
  });
  const bounds = { card: { x: 100, y: 100, w: 200, h: 100 } };
  // Ancla en la esquina nw: x/y no cambian.
  const nw = scaled(doc, ["card"], bounds, { x: 100, y: 100 }, 2, identity);
  assert.deepEqual(nw.patches["card"], { width: 400, height: 200, radius: 24 });
  // Descendiente bloqueado: también se escala (es contenido).
  assert.deepEqual(nw.patches["dot"], { x: 20, y: 40, width: 60, height: 60 });
  assert.deepEqual(nw.patches["label"], { x: 100, y: 10, fontSize: 32 });
  // Ancla en el centro: el centro (200, 150) queda fijo.
  const c = scaled(doc, ["card"], bounds, { x: 200, y: 150 }, 2, identity);
  assert.deepEqual(c.patches["card"], { width: 400, height: 200, radius: 24, x: 0, y: 50 });
  // Todo pasa la validación del esquema.
  const after = applyOps(doc, c.ops).doc;
  assert.equal(locate(after, "label")!.node.fontSize, 32);
  assert.equal(locate(after, "label")!.node.lineHeight, 1.4);
});

test("toLocal convierte el desplazamiento del mundo al padre", () => {
  const doc = docWith({ id: "a", type: "rect", x: 0, y: 0, width: 10, height: 10 });
  const bounds = { a: { x: 0, y: 0, w: 10, h: 10 } };
  // Padre girado 90° (simulado): (dx, dy) del mundo → (dy, −dx).
  const r = scaled(doc, ["a"], bounds, { x: 0, y: 5 }, 2, (_id, d) => ({ x: d.y, y: -d.x }));
  // Centro (5,5) → (10,5): Δmundo (5,0) → padre (0,−5); x = 0 + 0 − 5, y = 0 − 5 − 5.
  assert.deepEqual(r.patches["a"], { width: 20, height: 20, x: -5, y: -10 });
});

test("auto layout: frame con gap/padding, hijos sin x/y", () => {
  const doc = docWith({
    id: "row",
    type: "frame",
    x: 0,
    y: 0,
    layout: "horizontal",
    gap: 8,
    padding: [8, 16],
    width: "hug",
    height: "hug",
    children: [{ id: "chip", type: "rect", width: "fill", height: 20, radius: 4 }],
  });
  const r = scaled(doc, ["row"], { row: { x: 0, y: 0, w: 100, h: 36 } }, { x: 0, y: 0 }, 1.5, identity);
  assert.deepEqual(r.patches["row"], { gap: 12, padding: [12, 24] });
  assert.deepEqual(r.patches["chip"], { height: 30, radius: 6 });
  // Un hijo de auto layout elegido directamente: sin x/y.
  const child = scaled(doc, ["chip"], { chip: { x: 16, y: 8, w: 68, h: 20 } }, { x: 0, y: 0 }, 2, identity);
  assert.deepEqual(child.ops, [{ op: "update", id: "chip", props: { height: 40, radius: 8 } }]);
  applyOps(doc, [...r.ops, ...child.ops]);
});

test("elegidas bloqueadas, internos de instancia y descendientes de otra elegida", () => {
  const doc = docWith(
    { id: "lock", type: "rect", x: 0, y: 0, width: 10, height: 10, locked: true },
    { id: "box", type: "frame", x: 0, y: 0, width: 50, height: 50, children: [{ id: "inner", type: "rect", x: 1, y: 1, width: 5, height: 5 }] },
  );
  assert.deepEqual(scaled(doc, ["lock", "x/y"], {}, { x: 0, y: 0 }, 2, identity).ops, []);
  const r = scaled(doc, ["box", "inner"], { box: { x: 0, y: 0, w: 50, h: 50 } }, { x: 0, y: 0 }, 2, identity);
  // Una sola op (replace de «box» con «inner» dentro), no una más para «inner».
  assert.deepEqual(r.ops.map((o) => [o.op, "id" in o ? o.id : null]), [["replace", "box"]]);
  assert.deepEqual(r.patches["inner"], { x: 2, y: 2, width: 10, height: 10 });
});

test("instancia: tamaño en la instancia y contenido en overrides fusionados (también anidados)", () => {
  const doc = docWith(
    {
      id: "pill",
      type: "frame",
      reusable: true,
      width: 40,
      height: 20,
      radius: 10,
      layout: "horizontal",
      children: [{ id: "pill-text", type: "text", text: "x", fontSize: 10 }],
    },
    {
      id: "card-c",
      type: "frame",
      reusable: true,
      width: 200,
      height: 100,
      padding: 8,
      layout: "vertical",
      children: [
        { id: "card-title", type: "text", text: "Título", fontSize: 20, letterSpacing: "$no.existe" },
        { id: "card-pill", type: "instance", ref: "pill" },
      ],
    },
    { id: "inst", type: "instance", ref: "card-c", x: 0, y: 0, overrides: { "card-title": { text: "Hola" } } },
  );
  const r = scaled(doc, ["inst"], { inst: { x: 0, y: 0, w: 200, h: 100 } }, { x: 0, y: 0 }, 2, identity);
  assert.equal(r.ops.length, 1);
  assert.deepEqual(r.patches["inst"], {
    width: 400,
    height: 200,
    padding: 16,
    overrides: {
      "card-title": { text: "Hola", fontSize: 40 },
      "card-pill": { width: 80, height: 40, radius: 20 },
      "card-pill/pill-text": { fontSize: 20 },
    },
  });
  const after = applyOps(doc, r.ops).doc;
  // El componente principal no cambia.
  assert.equal(locate(after, "card-title")!.node.fontSize, 20);
  assert.equal(locate(after, "pill")!.node.width, 40);
});

test("kit real: botón del starter (variables desvinculadas) pasa applyOps", () => {
  const doc = docWith({ id: "f", type: "frame", x: 0, y: 0, width: 300, height: 200, children: [{ id: "b", type: "instance", ref: "jav-button", x: 10, y: 10 }] });
  const r = scaled(doc, ["f"], { f: { x: 0, y: 0, w: 300, h: 200 } }, { x: 0, y: 0 }, 1.5, identity);
  // radius ($jav.radius.sm) en la instancia y fontSize ($jav.text.size.body) del texto.
  assert.equal(r.detached, 2);
  const b = r.patches["b"]!;
  assert.deepEqual([b.x, b.y, b.gap, b.padding], [15, 15, 12, [18, 30]]);
  assert.equal(typeof b.radius, "number");
  const ov = b.overrides as Record<string, Record<string, unknown>>;
  assert.deepEqual(ov["btn-icon"], { width: 24, height: 24 });
  assert.equal(typeof ov["btn-label"]!.fontSize, "number");
  assert.equal(ov["btn-label"]!.fontWeight, undefined);
  const after = applyOps(doc, r.ops).doc;
  assert.equal(locate(after, "jav-button")!.node.gap, 8);
  // Elegir la instancia directamente da lo mismo para su contenido.
  const direct = scaled(doc, ["b"], { b: { x: 10, y: 10, w: 150, h: 40 } }, { x: 10, y: 10 }, 1.5, identity);
  assert.equal(direct.detached, 2);
  applyOps(doc, direct.ops);
});

test("una op por capa elegida: update si solo cambia ella, replace con el subárbol y los mismos ids si no", () => {
  const doc = docWith(
    { id: "solo", type: "rect", x: 0, y: 0, width: 10, height: 10, radius: 2 },
    {
      id: "card",
      type: "frame",
      x: 100,
      y: 0,
      width: 200,
      height: 100,
      clip: true,
      children: [{ id: "title", type: "text", x: 8, y: 8, text: "Hola", fontSize: 16, lineHeight: 1.4, locked: true }],
    },
  );
  const r = scaleOps(doc, ["solo", "card"], { solo: { x: 0, y: 0, w: 10, h: 10 }, card: { x: 100, y: 0, w: 200, h: 100 } }, { x: 0, y: 0 }, 2, identity);
  assert.equal(r.ops.length, 2);
  assert.deepEqual(r.ops[0], { op: "update", id: "solo", props: { width: 20, height: 20, radius: 4 } });
  const rep = r.ops[1] as Extract<Op, { op: "replace" }>;
  assert.equal(rep.op, "replace");
  assert.equal(rep.id, "card");
  // El subárbol conserva ids y props no escalables; solo cambian los números.
  assert.deepEqual(rep.node, {
    id: "card",
    type: "frame",
    x: 200,
    y: 0,
    width: 400,
    height: 200,
    clip: true,
    children: [{ id: "title", type: "text", x: 16, y: 16, text: "Hola", fontSize: 32, lineHeight: 1.4, locked: true }],
  });
  // El documento original no se toca.
  assert.equal(locate(doc, "title")!.node.fontSize, 16);
  const after = applyOps(doc, r.ops).doc;
  assert.equal(locate(after, "title")!.node.fontSize, 32);
  assert.equal(locate(after, "title")!.parent!.id, "card");
  assert.equal(locate(after, "card")!.node.x, 200);
});

test("replace mantiene las instancias, sus overrides y la posición entre hermanos", () => {
  const doc = docWith({
    id: "wrap",
    type: "frame",
    x: 0,
    y: 0,
    width: 300,
    height: 200,
    children: [
      { id: "before", type: "rect", x: 0, y: 0, width: 5, height: 5 },
      { id: "b", type: "instance", ref: "jav-button", x: 10, y: 10, overrides: { "btn-label": { text: "OK" } } },
    ],
  });
  const r = scaleOps(doc, ["wrap"], { wrap: { x: 0, y: 0, w: 300, h: 200 } }, { x: 0, y: 0 }, 2, identity);
  assert.equal(r.ops.length, 1);
  const after = applyOps(doc, r.ops).doc;
  const wrap = locate(after, "wrap")!.node;
  assert.deepEqual(wrap.children!.map((c) => c.id), ["before", "b"]);
  const b = locate(after, "b")!.node;
  assert.equal(b.ref, "jav-button");
  assert.equal(b.overrides!["btn-label"]!.text, "OK");
  assert.equal(typeof b.overrides!["btn-label"]!.fontSize, "number");
});

test("frame con más de 40 descendientes: un solo lote que pasa applyOps y se deshace en un paso", () => {
  const kids = Array.from({ length: 120 }, (_, i) => ({ id: `k${i}`, type: "rect", x: i, y: i, width: 4, height: 4, radius: 1 }));
  const doc = docWith({ id: "big", type: "frame", x: 0, y: 0, width: 200, height: 200, children: kids });
  const r = scaleOps(doc, ["big"], { big: { x: 0, y: 0, w: 200, h: 200 } }, { x: 0, y: 0 }, 1.5, identity);
  assert.equal(r.ops.length, 1);
  assert.equal(r.ops[0]!.op, "replace");
  assert.ok(r.ops.length <= MAX_OPS_PER_BATCH);
  const after = applyOps(doc, r.ops).doc;
  assert.equal(locate(after, "k119")!.node.width, 6);
  assert.equal(locate(after, "k119")!.node.x, 178.5);
  assert.equal(locate(after, "big")!.node.children!.length, 120);
  assert.deepEqual(chunkScaleOps(r.ops), [r.ops]);
});

test("chunkScaleOps: ≤ MAX_OPS_EDITOR ops y ≤ MAX_CREATED_PER_BATCH nodos creados por lote, en orden", () => {
  const rects = Array.from({ length: MAX_OPS_EDITOR + 5 }, (_, i) => ({ id: `r${i}`, type: "rect", x: i * 10, y: 0, width: 4, height: 4 }));
  const doc = starterDocument();
  doc.pages[0]!.children.push(...(rects as JavNode[]));
  const ids = rects.map((r) => r.id);
  const bounds = Object.fromEntries(rects.map((r) => [r.id, { x: r.x, y: 0, w: 4, h: 4 }]));
  const r = scaleOps(doc, ids, bounds, { x: 0, y: 0 }, 2, identity);
  assert.equal(r.ops.length, MAX_OPS_EDITOR + 5);
  const lots = chunkScaleOps(r.ops);
  assert.deepEqual(lots.map((l) => l.length), [MAX_OPS_EDITOR, 5]);
  assert.deepEqual(lots.flat(), r.ops);
  let d = doc;
  for (const lot of lots) d = applyOps(d, lot, { editor: true }).doc;
  assert.equal(locate(d, `r${MAX_OPS_EDITOR + 4}`)!.node.width, 8);
  // Por nodos creados: dos replace de 1500 nodos no caben juntos.
  const big = (id: string) => ({ op: "replace", id, node: { id, type: "frame", children: Array.from({ length: 1499 }, (_, i) => ({ id: `${id}-${i}`, type: "rect" })) } }) as Op;
  assert.ok(1500 * 2 > MAX_CREATED_PER_BATCH);
  assert.deepEqual(chunkScaleOps([big("a"), big("b")]).map((l) => l.length), [1, 1]);
  assert.deepEqual(chunkScaleOps([]), []);
});

test("límites de tamaño × f; constraints intactas (spec 015 · D7)", () => {
  const doc = starterDocument();
  const r = props(doc, { width: 100, minWidth: 100, maxWidth: 640, minHeight: 0, maxHeight: 33.333, constraintX: "right" }, 2);
  assert.deepEqual(r.props, { width: 200, minWidth: 200, maxWidth: 1280, maxHeight: 66.67 });
});

test("escala de un hijo absoluto en auto layout: se recoloca desde el ancla como uno libre", () => {
  const doc = docWith({ id: "row", type: "frame", layout: "horizontal", width: 400, height: 100, children: [
    { id: "abs", type: "rect", absolute: true, x: 100, y: 20, width: 50, height: 50 },
    { id: "flow", type: "rect", x: 7, y: 7, width: 50, height: 50 },
  ] });
  const { patches } = scaled(doc, ["abs", "flow"], {}, { x: 0, y: 0 }, 2, identity);
  // Centro (125, 45) → (250, 90): caja 100×100 en (200, 40).
  assert.deepEqual(patches.abs, { width: 100, height: 100, x: 200, y: 40 });
  // En flujo: x/y no se recolocan desde el ancla (ni se escalan como colocación).
  assert.deepEqual(patches.flow, { width: 100, height: 100 });
});

test("grupo × 2 (spec 016 · D6): el grupo no recibe width/height; sus hijos se escalan", () => {
  const doc = docWith({
    id: "g",
    type: "group",
    x: 100,
    y: 100,
    children: [
      { id: "a", type: "rect", x: 0, y: 0, width: 40, height: 20 },
      { id: "b", type: "rect", x: 60, y: 30, width: 40, height: 20 },
    ],
  });
  const bounds = { g: { x: 100, y: 100, w: 100, h: 50 } };
  const r = scaled(doc, ["g"], bounds, { x: 100, y: 100 }, 2, identity);
  assert.equal(r.patches["g"], undefined);
  assert.deepEqual(r.patches["a"], { width: 80, height: 40 });
  assert.deepEqual(r.patches["b"], { x: 120, y: 60, width: 80, height: 40 });
  // Ancla en el centro: el grupo solo se recoloca (x/y), nunca con tamaño.
  const c = scaled(doc, ["g"], bounds, { x: 150, y: 125 }, 2, identity);
  assert.deepEqual(c.patches["g"], { x: 50, y: 75 });
  const after = applyOps(doc, c.ops).doc;
  const g = locate(after, "g")!.node;
  assert.equal(g.width, undefined);
  assert.equal(g.height, undefined);
  assert.equal(locate(after, "b")!.node.width, 80);
});
