import assert from "node:assert/strict";
import { test } from "node:test";
import { inheritedModes, nextTheme } from "../../../../src/editor/features/inspector/inheritedModes.ts";
import type { JavDocument, JavNode, ThemeAxis } from "../../../../src/core/model/types.ts";

const AXES: ThemeAxis[] = [
  { id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] },
  { id: "dispositivo", name: "Dispositivo", modes: [{ id: "movil", name: "Móvil" }, { id: "escritorio", name: "Escritorio" }] },
];

const TREE: JavNode[] = [
  {
    id: "frame",
    type: "frame",
    theme: { modo: "oscuro" },
    children: [
      { id: "hijo", type: "frame", theme: { dispositivo: "escritorio" }, children: [{ id: "nieto", type: "text", text: "x" }] },
      { id: "inst", type: "instance", ref: "comp", theme: { modo: "claro" } },
    ],
  },
  { id: "suelto", type: "instance", ref: "comp" },
  {
    id: "comp",
    type: "frame",
    reusable: true,
    theme: { dispositivo: "escritorio" },
    children: [{ id: "caja", type: "frame", theme: { modo: "oscuro" }, children: [{ id: "label", type: "text", text: "y" }] }],
  },
];

const doc: JavDocument = {
  format: "jav",
  version: 2,
  name: "t",
  variables: {},
  themes: AXES,
  pages: [{ id: "page-1", name: "Página 1", children: TREE }],
  meta: { createdWith: "Jav Design", createdAt: "x", updatedAt: "x" },
};

test("«Heredado»: un nodo de la raíz hereda los predeterminados, sin contar su propio tema", () => {
  assert.deepEqual(inheritedModes(doc, "frame"), { modo: "claro", dispositivo: "movil" });
});

test("«Heredado»: un hijo hereda el tema del padre, sin el suyo", () => {
  assert.deepEqual(inheritedModes(doc, "hijo"), { modo: "oscuro", dispositivo: "movil" });
  assert.deepEqual(inheritedModes(doc, "nieto"), { modo: "oscuro", dispositivo: "escritorio" });
});

test("«Heredado»: una instancia suma el tema de la raíz de su componente a lo del padre", () => {
  assert.deepEqual(inheritedModes(doc, "inst"), { modo: "oscuro", dispositivo: "escritorio" });
  assert.deepEqual(inheritedModes(doc, "suelto"), { modo: "claro", dispositivo: "escritorio" });
});

test("«Heredado»: dentro de una instancia se usan los modos efectivos del padre expandido", () => {
  // La instancia fija Claro sobre el Oscuro del frame; su hijo hereda Claro + Escritorio del componente.
  assert.deepEqual(inheritedModes(doc, "inst/caja"), { modo: "claro", dispositivo: "escritorio" });
  assert.deepEqual(inheritedModes(doc, "inst/label"), { modo: "oscuro", dispositivo: "escritorio" });
});

test("nextTheme: elegir un modo lo fija, «Heredado» quita el eje y sin ejes queda null", () => {
  assert.deepEqual(nextTheme(undefined, "modo", "oscuro"), { modo: "oscuro" });
  assert.deepEqual(nextTheme({ modo: "oscuro", dispositivo: "movil" }, "modo", null), { dispositivo: "movil" });
  assert.equal(nextTheme({ modo: "oscuro" }, "modo", null), null);
  assert.deepEqual(nextTheme({ modo: "claro" }, "modo", "oscuro"), { modo: "oscuro" });
});
