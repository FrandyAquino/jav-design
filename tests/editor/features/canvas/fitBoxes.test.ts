import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavNode } from "../../../../src/core/model/types.ts";
import type { WorldBox } from "../../../../src/editor/lib/canvasMount.ts";
import { fitBoxes } from "../../../../src/editor/features/canvas/fitBoxes.ts";

test("F3: encajar usa la caja del modelo o la medida vigente y solo mide en el DOM lo demás", () => {
  const exact: JavNode = { id: "exact", type: "frame", x: 10, y: 20, width: 100, height: 50 };
  const rotated: JavNode = { id: "rot", type: "rect", x: 0, y: 0, width: 100, height: 100, rotation: 90 };
  const hugMeasured: JavNode = { id: "hug", type: "frame", x: 0, y: 500, width: 320, height: "hug", layout: "vertical" };
  const hugUnmeasured: JavNode = { id: "hug2", type: "frame", x: 400, y: 500, width: 320, height: "hug", layout: "vertical" };
  const text: JavNode = { id: "txt", type: "text", x: 0, y: 900, text: "hola" };
  const hidden: JavNode = { id: "hidden", type: "frame", x: 9000, y: 9000, width: 10, height: 10, visible: false };
  const roots = [exact, rotated, hugMeasured, hugUnmeasured, text, hidden];
  const measuredBox: WorldBox = { x: 0, y: 500, w: 320, h: 180 };
  const measured = (n: JavNode) => (n === hugMeasured ? measuredBox : null);

  const all = fitBoxes(roots.map((n) => n.id), roots, measured);
  assert.deepEqual(all.known, [{ x: 10, y: 20, w: 100, h: 50 }, { x: 0, y: 0, w: 100, h: 100 }, measuredBox]);
  assert.deepEqual(all.measure, ["hug2", "txt", "hidden"], "sin caja conocida u oculta: DOM, como antes");

  // Selección: las raíces conocidas no se montan; una capa interior siempre se mide.
  const selection = fitBoxes(["exact", "exact-child"], roots, measured);
  assert.deepEqual(selection.known, [{ x: 10, y: 20, w: 100, h: 50 }]);
  assert.deepEqual(selection.measure, ["exact-child"]);
});

test("F3: lo que el lienzo pinta distinto del modelo se mide en el DOM, como antes", () => {
  const desktop: JavNode = { id: "desk", type: "frame", x: 0, y: 0, width: 1440, height: 900 };
  const other: JavNode = { id: "other", type: "frame", x: 2000, y: 0, width: 100, height: 100 };
  const roots = [desktop, other];
  // Vista previa responsive: la raíz se pinta con otro ancho; su caja del modelo no vale.
  const preview = fitBoxes(["desk", "other"], roots, () => null, new Set(["desk"]));
  assert.deepEqual(preview.known, [{ x: 2000, y: 0, w: 100, h: 100 }]);
  assert.deepEqual(preview.measure, ["desk"]);
  // Gesto o texto en edición (parches locales): todo al DOM.
  const gesture = fitBoxes(["desk", "other"], roots, () => null, "all");
  assert.deepEqual(gesture, { known: [], measure: ["desk", "other"] });
});
