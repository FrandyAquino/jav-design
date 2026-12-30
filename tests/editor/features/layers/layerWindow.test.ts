import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavDocument, JavNode } from "../../../../src/core/model/types.ts";
import { EMPTY_LAYER_QUERY, filterLayers } from "../../../../src/editor/features/layers/layerFilter.ts";
import { visibleRows } from "../../../../src/editor/features/layers/layerTreeModel.ts";
import { flattenLayers, INDENT, indentStep, navAction, OVERSCAN, revealScrollTop, ROW_HEIGHT, TREE_PAD, ROW_RESERVE, treeHeight, windowRange } from "../../../../src/editor/features/layers/layerWindow.ts";
import { slotRowMeta } from "../../../../src/editor/features/layers/slotLayers.ts";
import { childPropNames, variantChips } from "../../../../src/editor/features/layers/variantLayers.ts";

const tree = (): JavNode[] => [
  { id: "a", type: "frame", name: "A", children: [
    { id: "a1", type: "text", name: "Uno", text: "1" },
    { id: "a2", type: "group", name: "Grupo", children: [{ id: "a2x", type: "rect", name: "Rect" }] },
  ] },
  { id: "b", type: "frame", name: "B", children: [{ id: "b1", type: "text", name: "Dos", text: "2" }] },
  { id: "c", type: "rect", name: "C" },
];

const ids = (rows: { node: JavNode }[]) => rows.map((r) => r.node.id);

test("flattenLayers da las mismas filas, niveles y posiciones que visibleRows", () => {
  const roots = tree();
  for (const open of [{}, { a2: true }, { a: false }, { a2: true, b: false }] as Record<string, boolean>[]) {
    const flat = flattenLayers(null, roots, open, null);
    const vis = visibleRows(roots, open, null);
    assert.deepEqual(ids(flat), ids(vis));
    assert.deepEqual(flat.map((r) => [r.depth, r.pos, r.size, r.hasChildren, r.expanded]), vis.map((r) => [r.depth, r.pos, r.size, r.hasChildren, r.expanded]));
  }
});

test("flattenLayers con filtro: ramas desplegadas sin tocar el plegado manual, padres por índice", () => {
  const roots = tree();
  const filter = filterLayers(roots, { ...EMPTY_LAYER_QUERY, text: "rect" });
  const rows = flattenLayers(null, roots, { a: false }, filter);
  assert.deepEqual(ids(rows), ["a", "a2", "a2x"]);
  assert.deepEqual(rows.map((r) => r.match), [false, false, true]);
  assert.deepEqual(rows.map((r) => r.parent), [-1, 0, 1]);
  assert.deepEqual(ids(visibleRows(roots, { a: false }, filter)), ids(rows));
});

test("flattenLayers conserva chips de variantes, propiedades vinculadas y slots que antes pasaba el padre", () => {
  const set: JavNode = {
    id: "set", type: "frame", name: "Botón", variantSet: { axes: [{ id: "size", name: "Tamaño", values: ["sm", "md"] }] },
    componentProps: [{ id: "label", name: "Etiqueta", type: "text", default: "Hola" }],
    children: [{ id: "v1", type: "frame", name: "sm", reusable: true, variant: { size: "sm" }, children: [{ id: "v1-l", type: "text", text: "x", bind: { text: "label" } }] }],
  } as JavNode;
  const card: JavNode = { id: "card", type: "frame", name: "Card", reusable: true, children: [{ id: "body", type: "frame", name: "Cuerpo", slot: {} }] } as JavNode;
  const inst: JavNode = { id: "inst", type: "instance", ref: "card", name: "Inst", children: [{ id: "inside", type: "text", text: "y", slotOf: "body" }] } as JavNode;
  const doc = { format: "jav", version: 2, name: "d", variables: {}, pages: [{ id: "p", name: "P", children: [set, card, inst] }], meta: {} } as unknown as JavDocument;
  const rows = flattenLayers(doc, doc.pages[0]!.children, { v1: true, inst: true }, null);
  const v1 = rows.find((r) => r.node.id === "v1")!;
  assert.deepEqual(v1.variant, variantChips(set)!.get("v1"));
  assert.equal(v1.inSet, true);
  const label = rows.find((r) => r.node.id === "v1-l")!;
  assert.deepEqual([...(label.propNames ?? new Map())], [...(childPropNames(v1.node, true, childPropNames(set, false, null)) ?? new Map())]);
  assert.ok(label.propNames?.size, "la capa vinculada recibe los nombres de propiedades del conjunto");
  const inside = rows.find((r) => r.node.id === "inside")!;
  assert.deepEqual(inside.slot, slotRowMeta(doc, inst)!.get("inside"));
});

test("windowRange: solo la vista más el margen, acotada al total", () => {
  assert.deepEqual(windowRange(0, 0, 500), { start: 0, end: 0 });
  assert.deepEqual(windowRange(10, 0, 500), { start: 0, end: 10 });
  const r = windowRange(50_000, 100 * ROW_HEIGHT + TREE_PAD, 10 * ROW_HEIGHT);
  assert.deepEqual(r, { start: 100 - OVERSCAN, end: 110 + OVERSCAN });
  assert.equal(windowRange(50_000, treeHeight(50_000), 280).end, 50_000);
});

test("revealScrollTop lleva la fila a la vista sin moverse si ya se ve", () => {
  const vp = 10 * ROW_HEIGHT;
  assert.equal(revealScrollTop(3, 0, vp), 0);
  assert.equal(revealScrollTop(500, 0, vp), TREE_PAD + 501 * ROW_HEIGHT - vp);
  assert.equal(revealScrollTop(2, 100 * ROW_HEIGHT, vp), 2 * ROW_HEIGHT);
});

test("navAction: flechas, Inicio/Fin, desplegar, plegar y padre sobre el modelo", () => {
  const roots = tree();
  const rows = flattenLayers(null, roots, {}, null);
  assert.deepEqual(ids(rows), ["a", "a1", "a2", "b", "b1", "c"]);
  assert.deepEqual(navAction(rows, 0, "ArrowDown", false), { focus: 1 });
  assert.deepEqual(navAction(rows, 5, "ArrowDown", false), { focus: 5 });
  assert.deepEqual(navAction(rows, 0, "ArrowUp", false), { focus: 0 });
  assert.deepEqual(navAction(rows, 3, "Home", false), { focus: 0 });
  assert.deepEqual(navAction(rows, 0, "End", false), { focus: 5 });
  assert.deepEqual(navAction(rows, 2, "ArrowRight", false), { toggle: "a2", open: true });
  assert.deepEqual(navAction(rows, 0, "ArrowRight", false), { focus: 1 });
  assert.deepEqual(navAction(rows, 0, "ArrowLeft", false), { toggle: "a", open: false });
  assert.deepEqual(navAction(rows, 2, "ArrowLeft", false), { focus: 0 });
  assert.equal(navAction(rows, 5, "ArrowLeft", false), null);
  // Con filtro no se pliega: ← va al padre; → baja al hijo.
  const filter = filterLayers(roots, { ...EMPTY_LAYER_QUERY, text: "rect" });
  const f = flattenLayers(null, roots, {}, filter);
  assert.deepEqual(navAction(f, 1, "ArrowLeft", true), { focus: 0 });
  assert.deepEqual(navAction(f, 0, "ArrowRight", true), { focus: 1 });
});

test("50 000 filas: aplanar es lineal y la ventana monta decenas, no miles", () => {
  const roots: JavNode[] = Array.from({ length: 5000 }, (_, i) => ({
    id: `f${i}`, type: "frame", name: `F${i}`, children: Array.from({ length: 9 }, (_, j) => ({ id: `t${i}-${j}`, type: "text", name: `T${i}-${j}`, text: "x" })),
  }));
  const t0 = performance.now();
  const rows = flattenLayers(null, roots, {}, null);
  const ms = performance.now() - t0;
  assert.equal(rows.length, 50_000);
  assert.ok(ms < 1000, `aplanar 50k filas tardó ${ms} ms`);
  const r = windowRange(rows.length, 20_000 * ROW_HEIGHT, 800);
  assert.ok(r.end - r.start < 60);
});

test("indentStep reparte el ancho libre entre los niveles desplegados y nunca divide por cero", () => {
  assert.equal(indentStep([]), `min(${INDENT}px, max(0px, 100cqw - ${ROW_RESERVE}px) / 1)`);
  const chain = (depth: number): JavNode => ({ id: `n${depth}`, type: "frame", name: "Frame", ...(depth < 12 ? { children: [chain(depth + 1)] } : {}) });
  const all = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`n${i}`, true]));
  assert.match(indentStep(flattenLayers(null, [chain(0)], all, null)), /\/ 12\)$/);
  // Lo plegado no estrecha la sangría de lo que se ve.
  assert.match(indentStep(flattenLayers(null, [chain(0)], { ...all, n3: false }, null)), /\/ 3\)$/);
});

test("countLayers cuenta todas las capas, también las plegadas, sin recursión", async () => {
  const { countLayers } = await import("../../../../src/editor/features/layers/layerWindow.ts");
  assert.equal(countLayers([]), 0);
  assert.equal(countLayers([{ children: [{ children: [{}, {}] }, {}] }, {}]), 6);
  let deep: { children?: unknown[] } = {};
  for (let i = 0; i < 20_000; i++) deep = { children: [deep] };
  assert.equal(countLayers([deep]), 20_001);
});
