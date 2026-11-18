import assert from "node:assert/strict";
import { test } from "node:test";
import { GROUP_KEYS, groupPropProblem, isGroup, normalizeGroups } from "../../../src/core/model/group.ts";
import { apply, nodeMatrix } from "../../../src/core/model/transform.ts";
import { applyDocumentDelta, createDocumentDelta } from "../../../src/core/operations/documentDelta.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

function doc(children: JavNode[]): JavDocument {
  return {
    format: "jav", version: 2, name: "t", variables: {},
    pages: [{ id: "page-1", name: "Página 1", children }],
    meta: { createdWith: "Jav Design", createdAt: "x", updatedAt: "x" },
  };
}

function run(d: JavDocument) {
  const changed = new Set<string>();
  const warnings: string[] = [];
  normalizeGroups(d, changed, warnings);
  return { changed, warnings };
}

test("GROUP_KEYS e isGroup", () => {
  assert.deepEqual([...GROUP_KEYS], ["name", "x", "y", "absolute", "constraintX", "constraintY", "visible", "locked", "breakpoints", "opacity", "blendMode", "rotation", "flipX", "flipY", "theme", "export", "bind", "prototype", "devAnnotation"]);
  assert.ok(isGroup({ type: "group" }));
  assert.ok(!isGroup({ type: "frame" }));
  assert.ok(!isGroup(null));
});

test("groupPropProblem: admitidas → null; el resto, mensaje con la primera clave", () => {
  assert.equal(groupPropProblem({ id: "g", type: "group", name: "a", x: 1, y: 2, opacity: 0.5, theme: { modo: "claro" }, children: [] }), null);
  assert.equal(groupPropProblem({ fill: "#fff" }), 'un grupo no admite "fill": su caja es la de sus hijos; usa un frame si necesitas fondo, borde, tamaño o auto layout');
  assert.match(groupPropProblem({ x: 1, width: 10, fill: "#fff" }) ?? "", /"width"/);
  assert.match(groupPropProblem({ layout: "vertical" }) ?? "", /"layout"/);
  // null (limpiar) es inocuo.
  assert.equal(groupPropProblem({ width: null, fill: undefined }), null);
});

test("normalizeGroups: min (−20, 10) desplaza los hijos y el grupo", () => {
  const d = doc([{ id: "g", type: "group", x: 100, y: 100, children: [
    { id: "a", type: "rect", x: -20, y: 30, width: 10, height: 10 },
    { id: "b", type: "rect", x: 5, y: 10, width: 10, height: 10 },
  ] }]);
  const { changed, warnings } = run(d);
  const g = d.pages[0].children[0];
  assert.deepEqual([g.x, g.y], [80, 110]);
  assert.deepEqual(g.children!.map((c) => [c.x, c.y]), [[0, 20], [25, 0]]);
  assert.deepEqual([...changed].sort(), ["a", "b", "g"]);
  assert.deepEqual(warnings, []);
});

test("normalizeGroups: los ocultos no cuentan pero se desplazan; sin visibles no cambia", () => {
  const d = doc([{ id: "g", type: "group", children: [
    { id: "h", type: "rect", x: -50, y: -50, visible: false },
    { id: "a", type: "rect", x: 10, y: 10 },
  ] }]);
  run(d);
  const g = d.pages[0].children[0];
  assert.deepEqual([g.x, g.y], [10, 10]);
  assert.deepEqual(g.children!.map((c) => [c.x, c.y]), [[-60, -60], [0, 0]]);
  const hidden = doc([{ id: "g", type: "group", children: [{ id: "h", type: "rect", x: 7, y: 7, visible: false }] }]);
  const before = structuredClone(hidden);
  assert.equal(run(hidden).changed.size, 0);
  assert.deepEqual(hidden, before);
});

test("normalizeGroups: grupo vacío se borra con aviso y en changed", () => {
  const d = doc([
    { id: "g", type: "group", name: "Logo", children: [] },
    { id: "f", type: "frame", children: [{ id: "g2", type: "group" }, { id: "r", type: "rect" }] },
  ]);
  const { changed, warnings } = run(d);
  assert.deepEqual(d.pages[0].children.map((n) => n.id), ["f"]);
  assert.deepEqual(d.pages[0].children[0].children!.map((n) => n.id), ["r"]);
  assert.deepEqual([...changed].sort(), ["g", "g2"]);
  assert.deepEqual(warnings, ['grupo "Logo" vacío: se borró', 'grupo "g2" vacío: se borró']);
});

test("normalizeGroups: anidados en post-orden (el interior primero); un grupo que queda vacío por dentro se borra", () => {
  const d = doc([{ id: "outer", type: "group", children: [
    { id: "inner", type: "group", x: 0, y: 0, children: [{ id: "a", type: "rect", x: -10, y: 0 }] },
    { id: "b", type: "rect", x: 20, y: 20 },
  ] }]);
  run(d);
  const outer = d.pages[0].children[0];
  const inner = outer.children![0];
  assert.deepEqual([inner.children![0].x, inner.children![0].y], [0, 0]);
  // El interior pasó a x −10, así que el exterior se desplaza −10 y deja el interior en 0.
  assert.deepEqual([outer.x, outer.y], [-10, undefined]);
  assert.deepEqual([inner.x, inner.y], [0, 0]);
  assert.deepEqual([outer.children![1].x, outer.children![1].y], [30, 20]);
  const nested = doc([{ id: "o", type: "group", children: [{ id: "i", type: "group", children: [] }] }]);
  const { warnings } = run(nested);
  assert.deepEqual(nested.pages[0].children, []);
  assert.equal(warnings.length, 2);
});

test("normalizeGroups: grupo en el flujo de un auto layout solo mueve los hijos", () => {
  const d = doc([{ id: "f", type: "frame", layout: "vertical", children: [
    { id: "g", type: "group", children: [{ id: "a", type: "rect", x: 15, y: 5 }, { id: "b", type: "rect", x: 30, y: 40 }] },
  ] }]);
  run(d);
  const g = d.pages[0].children[0].children![0];
  assert.equal(g.x, undefined);
  assert.equal(g.y, undefined);
  assert.deepEqual(g.children!.map((c) => [c.x, c.y]), [[0, 0], [15, 35]]);
  // absolute dentro de un auto layout es libre: sí se desplaza.
  const abs = doc([{ id: "f", type: "frame", layout: "vertical", children: [
    { id: "g", type: "group", absolute: true, x: 0, y: 0, children: [{ id: "a", type: "rect", x: 15, y: 5 }] },
  ] }]);
  run(abs);
  const ga = abs.pages[0].children[0].children![0];
  assert.deepEqual([ga.x, ga.y], [15, 5]);
});

/** Punto visual de un punto local `p` del grupo: CSS gira alrededor del centro de la caja [0, máx]. */
function visual(g: JavNode, p: { x: number; y: number }) {
  const w = Math.max(...g.children!.map((c) => (c.x ?? 0) + (c.width as number)));
  const h = Math.max(...g.children!.map((c) => (c.y ?? 0) + (c.height as number)));
  const c = { x: w / 2, y: h / 2 };
  const m = apply(nodeMatrix(g), { x: p.x - c.x, y: p.y - c.y });
  return { x: (g.x ?? 0) + c.x + m.x, y: (g.y ?? 0) + c.y + m.y };
}

for (const t of [{ rotation: 90 }, { rotation: 30 }, { flipX: true }, { rotation: -45, flipY: true }]) {
  test(`normalizeGroups: grupo girado/volteado ${JSON.stringify(t)} no mueve sus hijos en pantalla`, () => {
    const d = doc([{ id: "g", type: "group", x: 200, y: 100, ...t, children: [
      { id: "a", type: "rect", x: -30, y: 20, width: 40, height: 20 },
      { id: "b", type: "rect", x: 50, y: 60, width: 30, height: 30 },
    ] }]);
    const g = d.pages[0].children[0];
    const before = g.children!.map((c) => visual(g, { x: c.x!, y: c.y! }));
    run(d);
    assert.deepEqual(g.children!.map((c) => [c.x, c.y]), [[0, 0], [80, 40]]);
    const after = g.children!.map((c) => visual(g, { x: c.x!, y: c.y! }));
    after.forEach((p, i) => {
      assert.ok(Math.abs(p.x - before[i].x) <= 0.01 && Math.abs(p.y - before[i].y) <= 0.01, `${JSON.stringify(p)} ≠ ${JSON.stringify(before[i])}`);
    });
  });
}

test("normalizeGroups: grupo ya normalizado y documento sin grupos, idénticos", () => {
  const plain = doc([{ id: "f", type: "frame", x: -10, children: [{ id: "r", type: "rect", x: -5, y: 3 }, { id: "t", type: "text", text: "a" }] }]);
  const before = structuredClone(plain);
  assert.equal(run(plain).changed.size, 0);
  assert.deepEqual(plain, before);
  const norm = doc([{ id: "g", type: "group", x: 3, children: [{ id: "r", type: "rect", x: 0, y: 4 }, { id: "s", type: "rect", x: 9 }] }]);
  const snap = structuredClone(norm);
  assert.equal(run(norm).changed.size, 0);
  assert.deepEqual(norm, snap);
});

test("documentDelta acepta nodos group", () => {
  const before = doc([{ id: "r", type: "rect", x: 0 }]);
  const after = doc([{ id: "g", type: "group", x: 4, children: [{ id: "r", type: "rect", x: 0 }] }]);
  assert.deepEqual(applyDocumentDelta(before, createDocumentDelta(before, after)), after);
});

test("normalizeGroups: grupo de 200 000 hijos sin agotar la pila, y muchos grupos vacíos en una pasada", () => {
  const n = 200_000;
  const kids: JavNode[] = [];
  for (let i = 0; i < n; i++) kids.push({ id: `k${i}`, type: "rect", x: 10 + (i % 50), y: 5 + (i % 7) });
  const empties: JavNode[] = [];
  for (let i = 0; i < 20_000; i++) empties.push({ id: `e${i}`, type: "group", children: [] });
  const d = doc([...empties, { id: "g", type: "group", x: 0, y: 0, children: kids }]);
  const { warnings } = run(d);
  assert.equal(d.pages[0].children.length, 1);
  assert.equal(warnings.length, 20_000);
  const g = d.pages[0].children[0];
  assert.deepEqual([g.x, g.y], [10, 5]);
  assert.deepEqual([g.children![0].x, g.children![0].y], [0, 0]);
});
