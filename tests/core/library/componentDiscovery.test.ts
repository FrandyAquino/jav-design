import assert from "node:assert/strict";
import { test } from "node:test";
import { ARC_BLOCKS_KIT, ARC_KIT } from "../../../src/core/library/arc/index.ts";
import { ARC_SPECIAL_KIT } from "../../../src/core/library/arc/extraKits.ts";
import { categorizeComponents, matchesWithAliases, presentCategories, searchTextOf, UNCATEGORIZED } from "../../../src/core/library/componentDiscovery.ts";
import { clickTarget, describeInsertion, previewClickTarget } from "../../../src/core/library/catalogLayout.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

const docOf = (children: JavNode[]): JavDocument => ({ version: 2, pages: [{ id: "p1", name: "Página 1", children }] }) as unknown as JavDocument;

const arcDoc = () => docOf([ARC_KIT, ARC_BLOCKS_KIT, ARC_SPECIAL_KIT, { id: "own", type: "frame", name: "Mi librería", children: [{ id: "mine", type: "frame", name: "Ficha", reusable: true }] } as JavNode]);

const find = (doc: JavDocument, query: string) => categorizeComponents(doc).filter((c) => matchesWithAliases(searchTextOf(c), query));

test("categorías del manifiesto Arc y «Sin categoría» para librerías arbitrarias", () => {
  const items = categorizeComponents(arcDoc());
  const cats = presentCategories(items);
  assert.deepEqual(cats.map((c) => c.id), ["arc", "arc-blocks", "arc-special", UNCATEGORIZED.id]);
  assert.equal(items.find((c) => c.node.id === "mine")?.category.id, UNCATEGORIZED.id);
  assert.equal(cats.reduce((n, c) => n + c.count, 0), items.length);
});

test("encuentra el botón principal y la reserva sin conocer los nombres internos", () => {
  const doc = arcDoc();
  for (const q of ["botón principal", "primary button", "boton primario"]) {
    assert.ok(find(doc, q).some((c) => c.node.name === "Arc/Button/Primary"), q);
  }
  for (const q of ["reserva", "booking", "cita"]) {
    assert.ok(find(doc, q).some((c) => /Booking/.test(c.node.name ?? "")), q);
  }
  assert.equal(find(doc, "zzz-inexistente").length, 0);
  assert.ok(matchesWithAliases("Cualquier cosa", "  "));
});

const flow: JavNode = { id: "screen", type: "frame", name: "Confirmation", layout: "vertical", children: [{ id: "a", type: "text", name: "Título", text: "x" } as JavNode, { id: "b", type: "text", name: "Cuerpo", text: "y" } as JavNode] } as JavNode;
const free: JavNode = { id: "board", type: "frame", name: "Tablero", width: 400, height: 300, children: [] } as JavNode;

test("la vista previa del destino usa clickTarget y explica el modo", () => {
  const doc = docOf([flow, free]);
  const cases: [string[], string, string | null, number | undefined][] = [
    [["screen"], "flow-end", "screen", undefined],
    [["a"], "flow-after", "screen", 1],
    [["board"], "free", "board", undefined],
    [[], "canvas", null, undefined],
    [["borrado"], "canvas", null, undefined],
  ];
  for (const [sel, mode, parent, index] of cases) {
    const p = previewClickTarget(doc, sel);
    const real = clickTarget(doc, sel, { x: 10, y: 10 }, { w: 20, h: 20 }, () => null);
    assert.equal(p.mode, mode, sel.join());
    assert.equal(p.target.parent, parent);
    assert.equal(p.target.parent, real.parent);
    assert.equal(p.target.index, index);
    assert.equal(p.target.index, real.index);
  }
  assert.match(describeInsertion(previewClickTarget(doc, ["a"])).detail, /después de «Título»/);
  assert.match(describeInsertion(previewClickTarget(doc, ["board"])).detail, /no cambia el layout/);
});

test("una categoría sin coincidencias no cuenta como «nada coincide» si hay resultados en otras", async () => {
  const { discoveryResults } = await import("../../../src/core/library/componentDiscovery.ts");
  const items = categorizeComponents(arcDoc());
  const r = discoveryResults(items, "arc", "reserva");
  assert.equal(r.shown.length, 0);
  assert.ok(r.matchesAll > 0, "Booking sigue en Especiales");
  assert.equal(r.elsewhere, r.matchesAll);
  const none = discoveryResults(items, "arc", "zzz-inexistente");
  assert.equal(none.matchesAll, 0);
  const all = discoveryResults(items, "todas", "reserva");
  assert.equal(all.shown.length, all.matchesAll);
  assert.equal(all.elsewhere, 0);
});
