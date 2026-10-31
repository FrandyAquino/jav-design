import assert from "node:assert/strict";
import { test } from "node:test";
import { EXPAND_CAP, expandPatches, hiddenScrollPx, type ExpandNode } from "../../../src/editor/services/scrollExpand.ts";

const node = (p: Partial<ExpandNode>): ExpandNode => ({
  parent: null,
  scroll: null,
  absolute: false,
  parentFlex: null,
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  scrollWidth: 100,
  scrollHeight: 100,
  ...p,
});

test("scroller raíz: crece hasta su contenido en su eje y el otro sigue recortando", () => {
  const { patches, capped } = expandPatches([node({ scroll: "y", width: 390, height: 600, scrollWidth: 390, scrollHeight: 1840 })]);
  assert.equal(capped, false);
  assert.deepEqual(patches[0], { height: "auto", minHeight: "1840px", maxHeight: "none", overflowX: "clip", overflowY: "visible" });
});

test("cuerpo fill en raíz fija: la raíz pasa a auto con mín. medido y el cuerpo deja flex 1 1 0", () => {
  const { patches } = expandPatches([
    node({ width: 390, height: 844 }), // raíz, columna con altura fija
    node({ parent: 0, scroll: "y", parentFlex: "column", y: 64, width: 390, height: 700, scrollHeight: 1500 }),
  ]);
  assert.deepEqual(patches[0], { height: "auto", minHeight: "844px", maxHeight: "none" });
  assert.deepEqual(patches[1], { height: "auto", minHeight: "1500px", maxHeight: "none", flexBasis: "auto", flexShrink: "0", overflowX: "clip", overflowY: "visible" });
});

test("scroller libre en frame libre: el padre sube su mínimo hasta el extremo del hijo", () => {
  const { patches } = expandPatches([
    node({ width: 400, height: 500 }),
    node({ parent: 0, scroll: "y", absolute: true, x: 20, y: 100, width: 300, height: 300, scrollHeight: 900 }),
  ]);
  assert.equal(patches[0]?.minHeight, "1000px");
  assert.equal(patches[0]?.width, undefined, "el eje x no se toca");
  assert.equal(patches[1]?.minHeight, "900px");
  assert.equal(patches[1]?.flexBasis, undefined, "absoluto: sin flex");
});

test("anidados: carrusel x dentro de lista y; cada ancestro solo en los ejes de sus scrolls", () => {
  const { patches } = expandPatches([
    node({ width: 390, height: 844 }), // 0 raíz
    node({ parent: 0, scroll: "y", parentFlex: "column", width: 390, height: 600, scrollHeight: 1200 }), // 1 lista
    node({ parent: 1, scroll: "x", parentFlex: "column", width: 390, height: 160, scrollWidth: 1100 }), // 2 carrusel
    node({ parent: 1, absolute: true, y: 1100, width: 50, height: 50 }), // 3 sin scroll: no cambia
  ]);
  assert.equal(patches[3], null);
  assert.equal(patches[0]?.width, "max-content", "la raíz se ensancha por el carrusel");
  assert.equal(patches[0]?.minWidth, "390px");
  assert.equal(patches[0]?.minHeight, "844px");
  assert.deepEqual([patches[1]?.overflowX, patches[1]?.overflowY], ["visible", "visible"], "la lista contiene un scroll x: no recorta en x");
  assert.equal(patches[1]?.minHeight, "1200px");
  assert.equal(patches[1]?.width, "auto");
  assert.equal(patches[1]?.flexBasis, "auto");
  assert.deepEqual([patches[2]?.overflowX, patches[2]?.overflowY], ["visible", "clip"]);
  assert.equal(patches[2]?.minWidth, "1100px");
  assert.equal(patches[2]?.height, undefined);
  assert.equal(patches[2]?.flexBasis, undefined, "fill del eje cruzado: sin flex");
});

test("anidados libres: el extremo se propaga hacia arriba ya desplegado", () => {
  const { patches } = expandPatches([
    node({ width: 400, height: 400 }),
    node({ parent: 0, scroll: "y", absolute: true, y: 50, height: 300, scrollHeight: 600 }),
    node({ parent: 1, scroll: "y", absolute: true, y: 500, height: 100, scrollHeight: 700 }),
  ]);
  assert.equal(patches[2]?.minHeight, "700px");
  assert.equal(patches[1]?.minHeight, "1200px");
  assert.equal(patches[0]?.minHeight, "1250px");
});

test(`tope de ${EXPAND_CAP} px por eje: recorta el suelo y lo dice`, () => {
  const { patches, capped } = expandPatches([node({ scroll: "y", height: 600, scrollHeight: 30_000 })]);
  assert.equal(capped, true);
  assert.equal(patches[0]?.minHeight, "20000px");
  const big = expandPatches([node({}), node({ parent: 0, scroll: "y", absolute: true, y: 19_000, height: 500, scrollHeight: 1500 })]);
  assert.equal(big.capped, true);
  assert.equal(big.patches[0]?.minHeight, "20000px");
  assert.equal(expandPatches([node({ scroll: "y", scrollHeight: 20_000 })]).capped, false);
});

test("sin scrolls no cambia nada", () => {
  assert.deepEqual(expandPatches([node({}), node({ parent: 0 })]), { patches: [null, null], capped: false });
});

test("hiddenScrollPx: px ocultos por eje (el mayor en both)", () => {
  const m = { clientWidth: 300, clientHeight: 600, scrollWidth: 500, scrollHeight: 1840 };
  assert.equal(hiddenScrollPx("y", m), 1240);
  assert.equal(hiddenScrollPx("x", m), 200);
  assert.equal(hiddenScrollPx("both", m), 1240);
  assert.equal(hiddenScrollPx("y", { ...m, scrollHeight: 600 }), 0);
});
