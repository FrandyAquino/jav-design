import assert from "node:assert/strict";
import { test } from "node:test";
import { applyVariablesPatch } from "../../../../src/core/model/themes.ts";
import type { JavDocument, ThemeAxis, Variable } from "../../../../src/core/model/types.ts";
import {
  addLightDarkPatch,
  addModePatch,
  aliasSuggestions,
  cellEdit,
  cellState,
  changeAxisPatch,
  checkThemeName,
  deleteModePatch,
  makeDefaultModePatch,
  newAxisPatch,
  parseCellInput,
  renameAxisPatch,
} from "../../../../src/editor/features/inspector/variablesModel.ts";

const MODO: ThemeAxis = { id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] };

const docOf = (variables: Record<string, Variable>, themes?: ThemeAxis[]): JavDocument => ({
  format: "jav",
  version: 2,
  name: "Doc",
  variables,
  ...(themes ? { themes } : {}),
  pages: [{ id: "p1", name: "Página 1", children: [] }],
  meta: { createdWith: "Jav Design", createdAt: "", updatedAt: "" },
});

test("parseCellInput · color", () => {
  assert.deepEqual(parseCellInput("color", "#14131a"), { value: "#14131A" });
  assert.deepEqual(parseCellInput("color", " 5b4bff "), { value: "#5B4BFF" });
  assert.deepEqual(parseCellInput("color", "rgba(255,255,255,0.1)"), { value: "rgba(255,255,255,0.1)" });
  assert.deepEqual(parseCellInput("color", "$blue.600"), { value: "$blue.600" });
  assert.deepEqual(parseCellInput("color", "azul raro"), { error: "Color en formato #RRGGBB o $variable" });
  assert.deepEqual(parseCellInput("color", "$ nada"), { error: "Color en formato #RRGGBB o $variable" });
});

test("parseCellInput · número", () => {
  assert.deepEqual(parseCellInput("number", "12"), { value: 12 });
  assert.deepEqual(parseCellInput("number", "-4.5px"), { value: -4.5 });
  assert.deepEqual(parseCellInput("number", "-0,8"), { value: -0.8 }); // coma decimal: la tabla muestra «-0,8»
  assert.deepEqual(parseCellInput("number", "$space.md"), { value: "$space.md" });
  assert.deepEqual(parseCellInput("number", "doce"), { error: "Escribe un número o $variable" });
  assert.deepEqual(parseCellInput("number", ""), { error: "Escribe un número o $variable" });
});

test("parseCellInput · texto", () => {
  assert.deepEqual(parseCellInput("string", "Inter"), { value: "Inter" });
  assert.deepEqual(parseCellInput("string", "$font.base"), { value: "$font.base" });
  assert.deepEqual(parseCellInput("string", "a{b}"), { error: "Sin { } < > ` \\ ;" });
  assert.deepEqual(parseCellInput("string", "a;b"), { error: "Sin { } < > ` \\ ;" });
});

const themed = () =>
  docOf(
    {
      "blue.600": { type: "color", value: "#2563EB" },
      "bg": { type: "color", axis: "modo", value: "#FFFFFF", values: { oscuro: "$gray.900" } },
      "gray.900": { type: "color", value: "#111111" },
      "fg": { type: "color", axis: "modo", value: "$blue.600" },
      "rota": { type: "color", value: "$nada" },
      "space": { type: "number", value: 8 },
      "tipo": { type: "color", value: "$space" },
    },
    [MODO],
  );

test("cellState · propia, heredada, alias y rota", () => {
  const doc = themed();
  const own = cellState(doc, "bg", "claro");
  assert.equal(own.kind, "own");
  assert.equal(own.resolved, "#FFFFFF");
  assert.equal(own.tip, undefined);

  const alias = cellState(doc, "bg", "oscuro");
  assert.equal(alias.kind, "alias");
  assert.equal(alias.display, "$gray.900");
  assert.equal(alias.target, "gray.900");
  assert.equal(alias.resolved, "#111111");
  assert.equal(alias.tip, "Alias de $gray.900 · #111111");

  const inherited = cellState(doc, "fg", "oscuro");
  assert.equal(inherited.kind, "alias"); // hereda un alias: se resuelve igual
  const plain = cellState(docOf({ x: { type: "color", axis: "modo", value: "#000000" } }, [MODO]), "x", "oscuro");
  assert.equal(plain.kind, "inherited");
  assert.equal(plain.tip, "Hereda de «Claro»");
  assert.equal(plain.resolved, "#000000");

  const broken = cellState(doc, "rota", null);
  assert.equal(broken.kind, "broken");
  assert.equal(broken.resolved, undefined);
  assert.equal(broken.tip, "Alias roto: $nada no existe");

  const wrongType = cellState(doc, "tipo", null);
  assert.equal(wrongType.kind, "broken");
  assert.equal(wrongType.tip, "Alias roto: $space es un número, no un color");
});

test("aliasSuggestions · mismo tipo, sin la propia ni ciclos, máx. 8", () => {
  const doc = themed();
  const names = aliasSuggestions(doc, "bg", "color", "").map((s) => s.name);
  assert.ok(!names.includes("bg"));
  assert.ok(!names.includes("space"));
  assert.ok(names.includes("blue.600") && names.includes("gray.900"));
  // `gray.900` -> alias a `bg` crearía ciclo (bg oscuro apunta a gray.900).
  assert.ok(!aliasSuggestions(doc, "gray.900", "color", "").some((s) => s.name === "bg"));
  assert.deepEqual(aliasSuggestions(doc, "bg", "color", "$gray").map((s) => s.name), ["gray.900"]);
  assert.equal(aliasSuggestions(doc, "bg", "color", "gray")[0].resolved, "#111111");

  const many: Record<string, Variable> = { me: { type: "color", value: "#000000" } };
  for (let i = 0; i < 20; i++) many[`c${i}`] = { type: "color", value: "#111111" };
  assert.equal(aliasSuggestions(docOf(many), "me", "color", "").length, 8);
});

test("cellEdit · guardar, heredar y errores", () => {
  const doc = themed();
  const set = cellEdit(doc, "bg", "oscuro", "#0a0a0a");
  assert.ok("patch" in set);
  assert.deepEqual(set.patch.variables?.bg?.values, { oscuro: "#0A0A0A" });
  assert.equal(set.patch.variables?.bg?.value, "#FFFFFF");

  const inherit = cellEdit(doc, "bg", "oscuro", "");
  assert.ok("patch" in inherit);
  assert.equal(inherit.patch.variables?.bg?.values, undefined);

  assert.deepEqual(cellEdit(doc, "bg", "claro", ""), { error: "El modo predeterminado necesita un valor" });
  assert.deepEqual(cellEdit(doc, "bg", "claro", "#ffffff"), { unchanged: true });
  assert.deepEqual(cellEdit(doc, "bg", "oscuro", "$nope"), { error: "$nope no existe" });
  assert.deepEqual(cellEdit(doc, "bg", "oscuro", "$space"), { error: "$space es un número, no un color" });
  assert.deepEqual(cellEdit(doc, "bg", "oscuro", "$bg"), { error: "Una variable no puede ser alias de sí misma" });
  assert.deepEqual(cellEdit(doc, "gray.900", null, "$bg"), { error: "Crearía un ciclo: $gray.900 → $bg → $gray.900" });
  assert.deepEqual(cellEdit(doc, "bg", "claro", "azul raro"), { error: "Color en formato #RRGGBB o $variable" });

  // El parche que sale pasa por el núcleo.
  applyVariablesPatch(doc, set.patch);
});

test("addLightDarkPatch pasa los colores sin eje al eje nuevo", () => {
  const doc = docOf({
    a: { type: "color", value: "#111111" },
    b: { type: "color", value: "$a" },
    n: { type: "number", value: 4 },
  });
  const patch = addLightDarkPatch(doc);
  assert.deepEqual(patch.themes?.modo, { name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] });
  assert.deepEqual(Object.keys(patch.variables ?? {}), ["a", "b"]);
  assert.equal(patch.variables?.a?.axis, "modo");
  assert.equal(patch.variables?.a?.values, undefined);
  const { doc: next } = applyVariablesPatch(doc, patch);
  assert.equal(next.themes?.[0].id, "modo");
  assert.equal(next.variables.n.axis, undefined);

  // Con un eje «Modo» ya existente no choca con el nombre ni el id.
  const again = addLightDarkPatch(next);
  assert.deepEqual(Object.keys(again.themes ?? {}), ["modo-2"]);
  assert.equal(again.themes?.["modo-2"]?.name, "Modo 2");
  applyVariablesPatch(next, again);
});

test("newAxisPatch · addModePatch · renombrar · predeterminado · borrar", () => {
  const doc = docOf({ c: { type: "color", axis: "modo", value: "#111111", values: { oscuro: "#222222" } } }, [MODO]);
  const { patch, axisId } = newAxisPatch(doc);
  assert.equal(axisId, "eje-2");
  assert.equal(patch.themes?.[axisId]?.name, "Eje 2");
  assert.deepEqual(patch.themes?.[axisId]?.modes.map((m) => m.name), ["Modo 1", "Modo 2"]);
  applyVariablesPatch(doc, patch);

  const added = addModePatch(MODO)!;
  assert.equal(added.modeId, "modo-3");
  assert.deepEqual(added.patch.themes?.modo?.modes.map((m) => m.name), ["Claro", "Oscuro", "Modo 3"]);
  const eight: ThemeAxis = { id: "x", name: "X", modes: Array.from({ length: 8 }, (_, i) => ({ id: `m${i}`, name: `M${i}` })) };
  assert.equal(addModePatch(eight), null);

  assert.equal(renameAxisPatch(MODO, "  Tema ").themes?.modo?.name, "Tema");

  const def = applyVariablesPatch(doc, makeDefaultModePatch(MODO, "oscuro")).doc;
  assert.equal(def.variables.c.value, "#222222");
  assert.deepEqual(def.variables.c.values, { claro: "#111111" });

  const del = applyVariablesPatch(doc, deleteModePatch(MODO, "claro")!).doc;
  assert.equal(del.themes?.[0].modes[0].id, "oscuro");
  assert.equal(del.variables.c.value, "#222222");
  assert.equal(deleteModePatch({ id: "a", name: "A", modes: [{ id: "u", name: "U" }] }, "u"), null);
});

test("changeAxisPatch conserva value y descarta values", () => {
  const doc = docOf({ c: { type: "color", axis: "modo", value: "#111111", values: { oscuro: "#222222" } } }, [MODO]);
  const none = changeAxisPatch(doc, "c", null)!;
  assert.deepEqual(none.variables?.c, { type: "color", value: "#111111" });
  assert.equal(changeAxisPatch(doc, "c", "modo"), null);
  applyVariablesPatch(doc, none);
});

test("checkThemeName", () => {
  assert.deepEqual(checkThemeName("axis", "   ", []), { error: "El nombre no puede estar vacío" });
  assert.deepEqual(checkThemeName("axis", "x".repeat(33), []), { error: "Máximo 32 caracteres" });
  assert.deepEqual(checkThemeName("axis", "a<b", []), { error: "Sin < > { } ` \\" });
  assert.deepEqual(checkThemeName("axis", "modo", ["Modo"]), { error: "Ya existe un eje «modo»" });
  assert.deepEqual(checkThemeName("mode", "Oscuro", ["Claro", "Oscuro"]), { error: "Ya existe un modo «Oscuro» en este eje" });
  assert.deepEqual(checkThemeName("mode", " Sepia ", ["Claro"]), { name: "Sepia" });
});
