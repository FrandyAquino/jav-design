import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import { locate } from "../../../../src/core/model/tree.ts";
import type { JavNode } from "../../../../src/core/model/types.ts";
import { applyOps } from "../../../../src/core/operations/ops.ts";
import { blockMoves, commonContainer, dropContainer, expectedHome, homesOf, leftHome, reparentOps, staysHanging } from "../../../../src/editor/features/canvas/dropTarget.ts";

const doc = blankDocument("Soltar");
doc.pages[0]!.children = [
  { id: "f", type: "frame", x: 0, y: 0, width: 600, height: 400, layout: "none", children: [
    { id: "r", type: "rect", x: 20, y: 20, width: 90, height: 50 },
    { id: "b", type: "rect", x: 140, y: 20, width: 90, height: 50 },
    { id: "inner", type: "frame", x: 20, y: 200, width: 250, height: 150, layout: "none", children: [{ id: "deep", type: "rect", x: 10, y: 10, width: 60, height: 60 }] },
    { id: "giro", type: "frame", x: 300, y: 200, width: 200, height: 150, rotation: 20, children: [] },
    { id: "cerrado", type: "frame", x: 300, y: 0, width: 200, height: 150, locked: true, children: [] },
    { id: "g", type: "group", children: [{ id: "en-grupo", type: "rect", x: 0, y: 0, width: 10, height: 10 }] },
  ] },
  { id: "al", type: "frame", x: 800, y: 0, width: 300, height: 300, layout: "vertical", children: [
    { id: "a1", type: "rect", width: "fill", height: 40 },
    { id: "a2", type: "rect", width: 100, height: 40 },
  ] },
  { id: "suelto", type: "rect", x: 0, y: 900, width: 40, height: 40 },
  { id: "web", type: "frame", x: 0, y: 2000, width: 900, height: 900, web: { url: "https://ejemplo.test/", device: "desktop" }, children: [] },
] as JavNode[];

const sizes: Record<string, { w: number; h: number }> = { f: { w: 600, h: 400 }, inner: { w: 250, h: 150 }, giro: { w: 200, h: 150 }, cerrado: { w: 200, h: 150 }, al: { w: 300, h: 300 }, web: { w: 900, h: 900 } };
const small = { w: 90, h: 50 };
const drop = (ids: string[], from: string | null, hits: string[][], size = small) => dropContainer(doc, ids, from, hits, size, (id) => sizes[id] ?? null);

test("la capa entra en el frame de debajo del puntero, sale a la página y se queda si sigue en el suyo", () => {
  assert.equal(drop(["r"], "f", [["f", "r"], ["f", "inner", "deep"], ["f"]]), "inner", "la propia capa no cuenta");
  assert.equal(drop(["r"], "f", [["al", "a1"]]), "al");
  assert.equal(drop(["r"], "f", [["f", "b"]]), "f");
  assert.equal(drop(["r"], "f", []), null);
  assert.equal(drop(["deep"], "inner", [["f", "b"]]), "f", "salir un nivel");
  assert.equal(drop(["suelto"], null, [["suelto"], ["al"]], { w: 40, h: 40 }), "al");
});

test("no entra en lo que no cabe, está girado, bloqueado o es una web; sube al primero que vale", () => {
  assert.equal(drop(["r"], "f", [["f", "giro"]]), "f");
  assert.equal(drop(["suelto"], null, [["f", "cerrado"]]), "f");
  assert.equal(drop(["suelto"], null, [["web"]]), null);
  assert.equal(drop(["al"], null, [["f", "inner"]], { w: 300, h: 300 }), "f");
  assert.equal(drop(["al"], null, [["f"]], { w: 600, h: 400 }), null, "dos pantallas iguales se solapan, no se meten");
});

test("solo cambian de contenedor capas con un padre común que las deja salir", () => {
  assert.equal(commonContainer(doc, ["r", "b"]), "f");
  assert.equal(commonContainer(doc, ["suelto"]), null);
  assert.equal(commonContainer(doc, ["r", "deep"]), undefined);
  assert.equal(commonContainer(doc, ["en-grupo"]), undefined);
  assert.equal(commonContainer(doc, ["web"]), undefined);
  assert.equal(commonContainer(doc, ["i/x"]), undefined);
});

const at = (x: number, y: number, w = 90, h = 50) => ({ x, y, w, h });

test("el lote conserva el sitio, el orden y el tamaño que se veía", () => {
  const out = applyOps(doc, reparentOps(doc, ["b", "r"], null, new Map([["r", at(1200.4, 50)], ["b", at(1320, 50)]]), { x: 0, y: 0 }, null, Math.round), { editor: true }).doc;
  assert.deepEqual(out.pages[0]!.children.slice(-2).map((n) => [n.id, n.x, n.y]), [["r", 1200, 50], ["b", 1320, 50]]);
  const into = applyOps(doc, reparentOps(doc, ["r"], "inner", new Map([["r", at(60, 250)]]), { x: 20, y: 200 }, null, Math.round), { editor: true }).doc;
  assert.deepEqual([locate(into, "r")!.parent!.id, locate(into, "r")!.node.x, locate(into, "r")!.node.y], ["inner", 40, 50]);
  const freed = applyOps(doc, reparentOps(doc, ["a1"], "f", new Map([["a1", at(100, 100, 300, 40)]]), { x: 0, y: 0 }, null, Math.round), { editor: true }).doc;
  assert.equal(locate(freed, "a1")!.node.width, 300, "«fill» fuera del auto layout se queda con lo que medía");
});

test("en un auto layout entra en su hueco y pierde la posición", () => {
  const out = applyOps(doc, reparentOps(doc, ["r", "b"], "al", new Map([["r", at(0, 0)], ["b", at(0, 0)]]), { x: 800, y: 0 }, 1, Math.round), { editor: true }).doc;
  const al = locate(out, "al")!.node;
  assert.deepEqual(al.children!.map((n) => n.id), ["a1", "r", "b", "a2"]);
  assert.equal(al.children![1]!.x, undefined);
});

test("si otra persona ya la movió, el lote entero se rechaza", () => {
  const ops = reparentOps(doc, ["r"], "al", new Map([["r", at(0, 0)]]), { x: 800, y: 0 }, 0, Math.round);
  const elsewhere = applyOps(doc, [{ op: "move", id: "r", parent: "inner" }], { editor: true }).doc;
  assert.throws(() => applyOps(elsewhere, ops, { editor: true }), /Otra persona/);
  assert.equal(locate(elsewhere, "r")!.parent!.id, "inner");
});

test("una instancia que hereda «fill» sale del auto layout con lo que medía", () => {
  const withInstance = applyOps(doc, [
    { op: "insert", node: { id: "comp", type: "frame", reusable: true, x: 0, y: 5000, width: "fill", height: 40, children: [] } },
    { op: "insert", parent: "al", node: { id: "inst", type: "instance", ref: "comp" } },
  ], { editor: true }).doc;
  const out = applyOps(withInstance, reparentOps(withInstance, ["inst"], "f", new Map([["inst", at(10, 10, 300, 40)]]), { x: 0, y: 0 }, null, Math.round), { editor: true }).doc;
  assert.equal(locate(out, "inst")!.node.width, 300);
});

test("soltar lleva la página y el padre de partida: una capa trasladada a otra página no vuelve", () => {
  const doc = blankDocument("Páginas");
  doc.pages[0]!.children = [{ id: "a", type: "rect", x: 0, y: 0 }, { id: "f", type: "frame", children: [] }];
  const homes = homesOf(doc, ["a"]);
  const ops = reparentOps(doc, ["a"], "f", new Map([["a", { x: 5, y: 5, w: 10, h: 10 }]]), { x: 0, y: 0 }, null, (v) => v, homes);
  const other = applyOps(doc, [{ op: "addPage", name: "Q", as: "q" }, { op: "move", id: "a", parent: null, page: "@q" }]).doc;
  assert.equal(leftHome(doc, homes), false);
  assert.equal(leftHome(other, homes), true);
  assert.throws(() => applyOps(other, ops), /Otra persona movió/);
  assert.throws(() => applyOps(other, [{ op: "update", id: "a", props: { x: 9 }, ...expectedHome(homes, "a") }]), /Otra persona movió/);
  assert.doesNotThrow(() => applyOps(doc, ops));
});

test("un traslado entre slots de la misma instancia también cuenta como cambio de sitio", () => {
  const doc = blankDocument("Slots");
  doc.pages[0]!.children = [
    { id: "comp", type: "frame", reusable: true, children: [{ id: "s1", type: "frame", slot: {}, children: [] }, { id: "s2", type: "frame", slot: {}, children: [] }] },
    { id: "inst", type: "instance", ref: "comp", children: [{ id: "item", type: "rect", slotOf: "s1" }, { id: "otro", type: "rect", slotOf: "s1" }] },
  ];
  const homes = homesOf(doc, ["item"]);
  assert.deepEqual(expectedHome(homes, "item"), { expectedPage: doc.pages[0]!.id, expectedParent: "inst/s1" });
  // El servidor deduce el mismo contenedor para todas, también con un slot que el componente ya no tiene.
  const huerfano = structuredClone(doc);
  huerfano.pages[0]!.children[1]!.children![1]!.slotOf = "borrado";
  const both = homesOf(huerfano, ["item", "otro"]);
  assert.equal(expectedHome(both, "otro").expectedParent, "inst");
  assert.throws(() => applyOps(huerfano, [{ op: "update", id: "otro", props: { x: 1 }, expectedPage: huerfano.pages[0]!.id, expectedParent: "inst/borrado" }]), /Otra persona movió/);
  const stale = [{ op: "move" as const, id: "item", parent: "inst/s1", index: 1, ...expectedHome(homes, "item") }];
  assert.doesNotThrow(() => applyOps(doc, stale));
  const other = applyOps(doc, [{ op: "move", id: "item", parent: "inst/s2" }]).doc;
  assert.equal(leftHome(other, homes), true);
  assert.throws(() => applyOps(other, stale), /Otra persona movió/);
});

test("varias hermanas elegidas se reordenan juntas con los movimientos justos", () => {
  const run = (ids: string[], at: number) => {
    const moves = blockMoves(["a", "b", "c", "d", "e"], ids, at);
    let list = ["a", "b", "c", "d", "e"];
    for (const m of moves) { list = list.filter((s) => s !== m.id); list.splice(m.index, 0, m.id); }
    return [list.join(""), moves.length];
  };
  assert.deepEqual(run(["b"], 4), ["acdbe", 1]);
  assert.deepEqual(run(["a", "c"], 5), ["bdeac", 2]);
  assert.deepEqual(run(["b", "d"], 0), ["bdace", 2]);
  assert.deepEqual(run(["b", "d"], 3), ["acbde", 1]);
  assert.deepEqual(run(["b", "c"], 2), ["abcde", 0], "soltarlas donde estaban no envía nada");
});

test("si otra persona se llevó el frame de destino a otra página, el lote no lo sigue", () => {
  const doc = blankDocument("Destino");
  doc.pages[0]!.children = [{ id: "a", type: "rect", x: 0, y: 0 }, { id: "g", type: "frame", children: [] }];
  const ops = reparentOps(doc, ["a"], "g", new Map([["a", { x: 5, y: 5, w: 10, h: 10 }]]), { x: 0, y: 0 }, null, (v) => v);
  const other = applyOps(doc, [{ op: "addPage", name: "Q", as: "q" }, { op: "move", id: "g", parent: null, page: "@q" }]).doc;
  assert.throws(() => applyOps(other, ops));
  assert.doesNotThrow(() => applyOps(doc, ops));
});

test("una capa absoluta que cuelga del borde sigue en su tarjeta hasta dejar de tocarla", () => {
  const doc = blankDocument("Insignia");
  doc.pages[0]!.children = [{ id: "card", type: "frame", layout: "vertical", x: 0, y: 0, width: 320, height: 124, children: [
    { id: "badge", type: "rect", absolute: true, x: 16, y: 68, width: 60, height: 56 }, { id: "flujo", type: "rect", width: 60, height: 40 },
  ] }];
  const home = { x: 0, y: 0, w: 320, h: 124 };
  assert.equal(staysHanging(doc, ["badge"], [{ x: 290, y: -20, w: 60, h: 56 }], home), true);
  assert.equal(staysHanging(doc, ["badge"], [{ x: 320, y: 0, w: 60, h: 56 }], home), false);
  // Dos insignias, cada una a un lado y fuera: el rectángulo que las engloba cruza la tarjeta, ellas no.
  assert.equal(staysHanging(doc, ["badge", "badge"], [{ x: home.x - 90, y: 0, w: 60, h: 56 }, { x: home.x + home.w + 30, y: 0, w: 60, h: 56 }], home), false);
  assert.equal(staysHanging(doc, ["badge", "flujo"], [{ x: 290, y: -20, w: 60, h: 56 }], home), false);
});
