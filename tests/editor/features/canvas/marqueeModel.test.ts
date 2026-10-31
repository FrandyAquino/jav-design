import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavDocument, JavNode } from "../../../../src/core/model/types.ts";
import { hitIds, marqueeCandidates, marqueeScope } from "../../../../src/editor/features/canvas/marqueeModel.ts";

// El tipo `group` llega con T1 (spec 016): aquí se construye sin depender de él.
const group = { id: "grp", type: "group", children: [{ id: "g1", type: "rect" }, { id: "g2", type: "rect" }] } as unknown as JavNode;
const children: JavNode[] = [
  {
    id: "screen",
    type: "frame",
    children: [
      { id: "card", type: "frame", children: [{ id: "title", type: "text", text: "Hola" }, { id: "btn", type: "rect" }, { id: "lock", type: "rect", locked: true }] },
      { id: "inst", type: "instance", ref: "comp" },
      { id: "empty", type: "frame", children: [] },
      group,
    ],
  },
  { id: "leaf", type: "rect" },
  { id: "locked-root", type: "rect", locked: true },
];
const doc = { version: 2, pages: [{ id: "p1", name: "Página 1", children }] } as unknown as JavDocument;

test("marqueeScope: el contenedor más profundo con hijos bajo el puntero", () => {
  assert.equal(marqueeScope(doc, ["screen", "card"]), "card", "fondo de la tarjeta");
  assert.equal(marqueeScope(doc, ["screen", "card", "btn"]), "card", "rect dentro de la tarjeta");
  assert.equal(marqueeScope(doc, ["screen", "inst", "inst/label"]), "screen", "hijo de instancia → contenedor de la instancia");
  assert.equal(marqueeScope(doc, ["screen", "empty"]), "screen", "frame sin hijos no es ámbito");
  assert.equal(marqueeScope(doc, ["screen", "grp", "g1"]), "grp", "grupo");
  assert.equal(marqueeScope(doc, ["leaf"]), null, "hoja en la raíz → página");
  assert.equal(marqueeScope(doc, []), null);
});

test("marqueeCandidates: hijos directos del ámbito o raíces, sin bloqueados", () => {
  assert.deepEqual(marqueeCandidates(doc, "p1", "card").map((n) => n.id), ["title", "btn"]);
  assert.deepEqual(marqueeCandidates(doc, "p1", null).map((n) => n.id), ["screen", "leaf"]);
  assert.deepEqual(marqueeCandidates(doc, "p1", "nada"), []);
});

test("hitIds: intersecan; tocar el borde o 0×0 no cuenta", () => {
  const nodes = ["a", "b", "c", "d", "e"].map((id) => ({ id, type: "rect" }) as JavNode);
  const rects: Record<string, { x: number; y: number; w: number; h: number }> = {
    a: { x: 0, y: 0, w: 10, h: 10 }, // dentro
    b: { x: 20, y: 0, w: 10, h: 10 }, // toca el borde derecho del recuadro (x = 20)
    c: { x: 5, y: 5, w: 0, h: 0 }, // 0×0 dentro
    d: { x: 100, y: 100, w: 10, h: 10 }, // fuera
  }; // e: sin elemento
  const r = { x: 5, y: 5, w: 15, h: 15 };
  assert.deepEqual(hitIds(nodes, (id) => rects[id] ?? null, r), ["a"]);
  assert.deepEqual(hitIds(nodes, (id) => rects[id] ?? null, { x: 0, y: 0, w: 25, h: 5 }), ["a", "b"]);
});
