import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutEntries, overflowKind } from "../../../src/editor/services/captureLayout.ts";

test("layoutEntries: pasa de pantalla a px de imagen y marca fuera/recortada/desborde", () => {
  // Lienzo a zoom 0,5 (nodo 100×50 en pantalla = 200×100 de diseño) capturado a escala 1 → imagen 200×100, contexto 10.
  const base = { left: 50, top: 50, width: 100, height: 50 };
  const rect = { x: 10, y: 10, width: 200, height: 100 };
  const out = layoutEntries(base, rect, [
    { id: "a", box: { left: 60, top: 55, width: 20, height: 10 }, clipBox: null, overflows: false },
    { id: "b", box: { left: 140, top: 55, width: 30, height: 10 }, clipBox: base, overflows: true },
  ]);
  assert.deepEqual(out[0], { id: "a", x: 30, y: 20, width: 40, height: 20 });
  assert.deepEqual(out[1], { id: "b", x: 190, y: 20, width: 60, height: 20, flags: ["outside", "clipped", "overflow"] });
  assert.deepEqual(layoutEntries({ left: 0, top: 0, width: 0, height: 0 }, rect, []), []);
});

test("layoutEntries: un frame con scroll se marca scrollable, nunca overflow", () => {
  const base = { left: 0, top: 0, width: 100, height: 100 };
  const rect = { x: 0, y: 0, width: 100, height: 100 };
  const [entry] = layoutEntries(base, rect, [{ id: "list", box: { left: 0, top: 0, width: 50, height: 50 }, clipBox: null, overflows: true, scrollable: true }]);
  assert.deepEqual(entry.flags, ["scrollable"]);
});

test("overflowKind: scroll/auto en cualquier eje es desplazable; hidden/clip recorta", () => {
  assert.equal(overflowKind("visible", "auto"), "scroll");
  assert.equal(overflowKind("scroll", "hidden"), "scroll");
  assert.equal(overflowKind("hidden", "hidden"), "clip");
  assert.equal(overflowKind("clip", "visible"), "clip");
  assert.equal(overflowKind("visible", "visible"), "visible");
});
