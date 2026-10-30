import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavDocument, JavNode } from "../../../../src/core/model/types.ts";
import {
  CONSTRAINT_X_OPTIONS,
  CONSTRAINT_Y_OPTIONS,
  absolutePatch,
  constraintPatch,
  limitsPatch,
  showAbsoluteSwitch,
  showConstraints,
} from "../../../../src/editor/features/inspector/layoutChildModel.ts";

function docOf(children: JavNode[]): JavDocument {
  return { version: 2, pages: [{ id: "p1", name: "Página 1", children }] } as unknown as JavDocument;
}

const doc = docOf([
  {
    id: "card",
    type: "frame",
    layout: "vertical",
    children: [
      { id: "flow", type: "rect" },
      { id: "badge", type: "rect", absolute: true },
    ],
  },
  { id: "free", type: "frame", children: [{ id: "free-kid", type: "rect" }] },
  { id: "inst", type: "instance", ref: "card" },
]);

test("opciones de restricciones: valores y copy exactos, en orden", () => {
  assert.deepEqual(CONSTRAINT_X_OPTIONS, [
    { value: "left", label: "Izquierda" },
    { value: "right", label: "Derecha" },
    { value: "stretch", label: "Izquierda y derecha", short: "Izq. y der." },
    { value: "center", label: "Centro" },
    { value: "scale", label: "Escalar" },
  ]);
  assert.deepEqual(CONSTRAINT_Y_OPTIONS, [
    { value: "top", label: "Arriba" },
    { value: "bottom", label: "Abajo" },
    { value: "stretch", label: "Arriba y abajo" },
    { value: "center", label: "Centro" },
    { value: "scale", label: "Escalar" },
  ]);
});

test("constraintPatch: el valor por defecto se escribe como null", () => {
  assert.deepEqual(constraintPatch("x", "left"), { constraintX: null });
  assert.deepEqual(constraintPatch("x", "right"), { constraintX: "right" });
  assert.deepEqual(constraintPatch("y", "top"), { constraintY: null });
  assert.deepEqual(constraintPatch("y", "stretch"), { constraintY: "stretch" });
});

test("limitsPatch: vacío borra, inválidos no envían nada", () => {
  assert.deepEqual(limitsPatch({ maxWidth: 640 }, "maxWidth", "  "), { maxWidth: null });
  assert.deepEqual(limitsPatch({}, "minWidth", "120"), { minWidth: 120 });
  assert.equal(limitsPatch({}, "minWidth", "-5"), null);
  assert.equal(limitsPatch({}, "minWidth", "abc"), null);
  assert.equal(limitsPatch({}, "minWidth", "$a"), null);
});

test("limitsPatch: corrige mín. > máx. en el mismo patch", () => {
  assert.deepEqual(limitsPatch({ maxWidth: 640 }, "minWidth", "800"), { minWidth: 800, maxWidth: 800 });
  assert.deepEqual(limitsPatch({ minHeight: 100 }, "maxHeight", "50"), { maxHeight: 50, minHeight: 50 });
  assert.deepEqual(limitsPatch({ maxWidth: 640 }, "minWidth", "640"), { minWidth: 640 }, "igual no toca la pareja");
  assert.deepEqual(limitsPatch({ minWidth: 100 }, "maxHeight", "50"), { maxHeight: 50 }, "otro eje no cuenta");
});

test("absolutePatch: activar fija x/y redondeados; desactivar los quita", () => {
  assert.deepEqual(absolutePatch(true, { x: 12.4, y: 8 }), { absolute: true, x: 12, y: 8 });
  assert.deepEqual(absolutePatch(false), { absolute: null, x: null, y: null });
});

test("showAbsoluteSwitch: solo hijos de un auto layout, fuera de instancias", () => {
  assert.equal(showAbsoluteSwitch(doc, "flow"), true, "en flujo");
  assert.equal(showAbsoluteSwitch(doc, "badge"), true, "absoluto");
  assert.equal(showAbsoluteSwitch(doc, "free-kid"), false, "frame libre");
  assert.equal(showAbsoluteSwitch(doc, "card"), false, "raíz de página");
  assert.equal(showAbsoluteSwitch(doc, "inst/flow"), false, "interno de instancia");
});

test("showConstraints: capas libres dentro de un frame", () => {
  assert.equal(showConstraints(doc, "free-kid"), true, "hijo de frame libre");
  assert.equal(showConstraints(doc, "badge"), true, "absoluto en auto layout");
  assert.equal(showConstraints(doc, "flow"), false, "en flujo");
  assert.equal(showConstraints(doc, "free"), false, "raíz de página");
  assert.equal(showConstraints(doc, "inst/badge"), false, "interno de instancia");
});
