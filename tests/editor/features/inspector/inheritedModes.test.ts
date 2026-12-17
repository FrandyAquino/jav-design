import assert from "node:assert/strict";
import { test } from "node:test";
import { inheritedModes, inheritedTheme, nextTheme } from "../../../../src/editor/features/inspector/inheritedModes.ts";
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

test("inheritedTheme: el modo y quién lo fija salen del mismo recorrido; nadie → documento («de la página»)", () => {
  const from = (id: string, axis: string) => inheritedTheme(doc, id).from[axis]?.id;
  assert.equal(from("nieto", "modo"), "frame");
  assert.equal(from("nieto", "dispositivo"), "hijo");
  assert.equal(from("frame", "modo"), undefined);
  assert.equal(from("suelto", "modo"), undefined);
  assert.equal(from("suelto", "dispositivo"), "comp");
  assert.equal(from("no-existe", "modo"), undefined);
});

test("inheritedTheme: dentro de una instancia la procedencia es la del árbol expandido, no la del físico", () => {
  // «inst/label» hereda Oscuro de la caja del componente (no «de la página», aunque no esté en el árbol físico).
  const label = inheritedTheme(doc, "inst/label");
  assert.equal(label.modes.modo, "oscuro");
  assert.equal(label.from.modo?.id, "inst/caja");
  // «inst/caja» hereda Claro de la propia instancia expandida.
  const caja = inheritedTheme(doc, "inst/caja");
  assert.equal(caja.modes.modo, "claro");
  assert.equal(caja.from.modo?.id, "inst");
});
