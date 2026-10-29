import assert from "node:assert/strict";
import { test } from "node:test";
import { expandInstance, resolveColor, resolveNumber, resolveValue, resolveVariable } from "../../../src/core/render/resolve.ts";
import { nodeStyle } from "../../../src/core/render/style.ts";
import { applyTheme, defaultModes, modesAt, modesKey } from "../../../src/core/render/theme.ts";
import type { JavDocument, JavNode, ThemeAxis, Variable } from "../../../src/core/model/types.ts";

const AXES: ThemeAxis[] = [
  { id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] },
  { id: "dispositivo", name: "Dispositivo", modes: [{ id: "movil", name: "Móvil" }, { id: "escritorio", name: "Escritorio" }] },
];

const VARS: Record<string, Variable> = {
  "gray.50": { type: "color", value: "#FAFAFA" },
  "gray.900": { type: "color", value: "#171717" },
  bg: { type: "color", value: "$gray.50", axis: "modo", values: { oscuro: "$gray.900" } },
  ink: { type: "color", value: "#111111", axis: "modo", values: { oscuro: "#F4F3EF" } },
  pad: { type: "number", value: 12, axis: "dispositivo", values: { escritorio: 24 } },
  gap: { type: "number", value: "$pad" },
  // Alias que cambia con Modo y apunta a una variable de Dispositivo.
  title: { type: "number", value: "$pad", axis: "modo" },
};

function doc(children: JavNode[], variables: Record<string, Variable> = VARS, themes: ThemeAxis[] | null = AXES): JavDocument {
  return {
    format: "jav",
    version: 2,
    name: "t",
    variables,
    ...(themes ? { themes } : {}),
    pages: [{ id: "page-1", name: "Página 1", children }],
    meta: { createdWith: "Jav Design", createdAt: "x", updatedAt: "x" },
  };
}

const TREE: JavNode[] = [
  {
    id: "frame",
    type: "frame",
    theme: { modo: "oscuro" },
    children: [
      { id: "hijo", type: "frame", theme: { dispositivo: "escritorio" }, children: [{ id: "nieto", type: "text", text: "x", color: "$ink" }] },
      { id: "inst", type: "instance", ref: "comp" },
    ],
  },
  { id: "hermano", type: "frame", children: [] },
  {
    id: "comp",
    type: "frame",
    reusable: true,
    theme: { dispositivo: "escritorio" },
    children: [{ id: "label", type: "text", text: "x", color: "$ink" }],
  },
];

test("defaultModes: primer modo de cada eje, misma identidad y vacío sin temas", () => {
  const d = doc([]);
  assert.deepEqual(defaultModes(d), { modo: "claro", dispositivo: "movil" });
  assert.equal(defaultModes(d), defaultModes(d));
  assert.deepEqual(defaultModes(doc([], VARS, null)), {});
});

test("herencia frame → hijo → nieto", () => {
  const d = doc(TREE);
  assert.deepEqual(modesAt(d, "frame"), { modo: "oscuro", dispositivo: "movil" });
  assert.deepEqual(modesAt(d, "hijo"), { modo: "oscuro", dispositivo: "escritorio" });
  assert.deepEqual(modesAt(d, "nieto"), { modo: "oscuro", dispositivo: "escritorio" });
  assert.deepEqual(modesAt(d, "hermano"), { modo: "claro", dispositivo: "movil" });
});

test("la instancia combina su theme por eje con el de la raíz del componente", () => {
  const d = doc(TREE);
  const inst: JavNode = { id: "i2", type: "instance", ref: "comp", theme: { modo: "oscuro" } };
  assert.deepEqual(expandInstance(d, inst)?.theme, { dispositivo: "escritorio", modo: "oscuro" });
  // Sin theme propio conserva el del componente; dentro de un frame oscuro hereda Modo.
  assert.deepEqual(modesAt(d, "inst"), { modo: "oscuro", dispositivo: "escritorio" });
  assert.deepEqual(modesAt(d, "inst/label"), { modo: "oscuro", dispositivo: "escritorio" });
  assert.deepEqual(modesAt(d, "nada/label"), defaultModes(d));
});

test("resolveValue por modo, heredado y con alias encadenados", () => {
  const d = doc([]);
  const claro = defaultModes(d);
  const oscuro = { ...claro, modo: "oscuro" };
  assert.equal(resolveValue(d, "$bg"), "#FAFAFA");
  assert.equal(resolveValue(d, "$bg", oscuro), "#171717");
  assert.equal(resolveValue(d, "$ink", oscuro), "#F4F3EF");
  // `title` no tiene valor propio en Oscuro: hereda `value` y el alias sigue con los modos activos.
  assert.equal(resolveNumber(d, "$title", 0, { modo: "oscuro", dispositivo: "escritorio" }), 24);
  assert.equal(resolveNumber(d, "$gap", 0, claro), 12);
  assert.equal(resolveValue(d, "#fff", oscuro), "#fff");
  assert.deepEqual(resolveVariable(d, "bg", oscuro), { value: "#171717", chain: ["bg", "gray.900"] });
});

test("ciclos, tipos distintos, destinos inexistentes y profundidad", () => {
  const chain: Record<string, Variable> = { v0: { type: "color", value: "#123456" } };
  for (let i = 1; i <= 9; i++) chain[`v${i}`] = { type: "color", value: `$v${i - 1}` };
  const d = doc([], {
    ...chain,
    a: { type: "color", value: "$b" },
    b: { type: "color", value: "$a" },
    n: { type: "number", value: 2 },
    c: { type: "color", value: "$n" },
    roto: { type: "color", value: "$nada" },
  });
  assert.equal(resolveVariable(d, "a").problem, "cycle");
  assert.equal(resolveVariable(d, "c").problem, "type");
  assert.deepEqual(resolveVariable(d, "roto"), { chain: ["roto", "nada"], problem: "missing" });
  assert.equal(resolveValue(d, "$v8"), "#123456");
  assert.equal(resolveVariable(d, "v9").problem, "depth");
  assert.equal(resolveValue(d, "$v9"), undefined);
  assert.equal(resolveColor(d, "$a"), "#ff2fd6");
});

test("nodeStyle pinta el hijo de un frame oscuro con el valor oscuro", () => {
  const d = doc(TREE);
  const frame = d.pages[0].children[0];
  const inherited = applyTheme(d, defaultModes(d), frame.theme);
  const nieto = frame.children![0].children![0];
  assert.equal(nodeStyle(d, nieto, "none", applyTheme(d, inherited, frame.children![0].theme)).color, "#F4F3EF");
  assert.equal(nodeStyle(d, nieto, "none").color, "#111111");
  // El theme propio del nodo se aplica dentro de nodeStyle.
  assert.equal(nodeStyle(d, { id: "x", type: "text", color: "$ink", theme: { modo: "oscuro" } }, "none").color, "#F4F3EF");
  assert.equal(nodeStyle(d, { id: "x", type: "frame", padding: "$pad", theme: { dispositivo: "escritorio" } }, "none").padding, "24px 24px 24px 24px");
});

test("applyTheme conserva la identidad si no cambia nada e ignora lo desconocido", () => {
  const d = doc([]);
  const base = defaultModes(d);
  assert.equal(applyTheme(d, base), base);
  assert.equal(applyTheme(d, base, { modo: "claro" }), base);
  assert.equal(applyTheme(d, base, { modo: "sepia", tam: "x" }), base);
  const next = applyTheme(d, base, { modo: "oscuro" });
  assert.notEqual(next, base);
  assert.equal(modesKey(next), "dispositivo=movil;modo=oscuro");
  assert.equal(modesKey(applyTheme(d, base, { modo: "oscuro" })), modesKey(next));
});
