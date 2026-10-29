import assert from "node:assert/strict";
import { test } from "node:test";
import { aliasProblem, aliasTarget, applyVariablesPatch, isDarkMode, themeId } from "../../../src/core/model/themes.ts";
import { validateDocument } from "../../../src/core/model/schema.ts";
import type { JavDocument, JavNode, ThemeAxis, Variable } from "../../../src/core/model/types.ts";

const MODO = { name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] };

function doc(children: JavNode[] = [], variables: Record<string, Variable> = {}, themes?: ThemeAxis[]): JavDocument {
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

test("crea un eje y variables con tema en el mismo parche", () => {
  const source = doc();
  const before = structuredClone(source);
  const r = applyVariablesPatch(source, {
    themes: { modo: MODO },
    variables: { bg: { type: "color", axis: "modo", value: "#FFFFFF", values: { oscuro: "#0A0A0A" } } },
  });
  assert.deepEqual(r.doc.themes, [{ id: "modo", ...MODO }]);
  assert.deepEqual(r.doc.variables.bg.values, { oscuro: "#0A0A0A" });
  assert.equal(r.summary, "Variables: bg · Temas: Modo (Claro, Oscuro)");
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(source, before, "el documento de entrada no se muta");
  validateDocument(r.doc);
});

test("alias a una variable creada en el mismo parche", () => {
  const r = applyVariablesPatch(doc(), {
    variables: { "color.primary": { type: "color", value: "$blue.600" }, "blue.600": { type: "color", value: "#2563EB" } },
  });
  assert.equal(r.doc.variables["color.primary"].value, "$blue.600");
});

test("rechaza ciclos, autoalias, tipos distintos y destinos inexistentes", () => {
  const base = doc([], { a: { type: "color", value: "#fff" }, n: { type: "number", value: 4 } });
  assert.throws(
    () => applyVariablesPatch(base, { variables: { a: { type: "color", value: "$b" }, b: { type: "color", value: "$a" } } }),
    /\$a: alias circular: \$a → \$b → \$a/,
  );
  assert.throws(() => applyVariablesPatch(base, { variables: { a: { type: "color", value: "$a" } } }), /\$a: una variable no puede ser alias de sí misma/);
  assert.throws(() => applyVariablesPatch(base, { variables: { c: { type: "color", value: "$n" } } }), /\$c: \$n es de tipo number, no color/);
  assert.throws(() => applyVariablesPatch(base, { variables: { c: { type: "color", value: "$nada" } } }), /\$c: el alias \$nada no existe/);
  // El ciclo también por un modo que no es el primero.
  const themed = doc([], { a: { type: "color", value: "#fff" } }, [{ id: "modo", ...MODO }]);
  assert.throws(
    () => applyVariablesPatch(themed, { variables: { b: { type: "color", value: "$a" }, a: { type: "color", value: "#fff", axis: "modo", values: { oscuro: "$b" } } } }),
    /alias circular/,
  );
});

test("valida eje y values de las variables tocadas", () => {
  const themed = doc([], {}, [{ id: "modo", ...MODO }]);
  assert.throws(() => applyVariablesPatch(themed, { variables: { x: { type: "color", value: "#fff", axis: "tam" } } }), /\$x\.axis: el eje "tam" no existe; ejes: modo/);
  assert.throws(
    () => applyVariablesPatch(themed, { variables: { x: { type: "color", value: "#fff", axis: "modo", values: { claro: "#000" } } } }),
    /\$x\.values\.claro: "claro" es el primer modo de «Modo»: su valor va en value/,
  );
  assert.throws(
    () => applyVariablesPatch(themed, { variables: { x: { type: "color", value: "#fff", axis: "modo", values: { sepia: "#000" } } } }),
    /\$x\.values\.sepia: el modo "sepia" no existe en «Modo»/,
  );
});

test("mensajes de ejes inválidos", () => {
  assert.throws(() => applyVariablesPatch(doc(), { themes: { Modo: MODO } }), /themes\.Modo: id de eje inválido: usa minúsculas, números y guiones \(máx\. 32\), empezando por letra/);
  assert.throws(() => applyVariablesPatch(doc(), { themes: { modo: { name: "Modo", modes: [] } } }), /themes\.modo\.modes: entre 1 y 8 modos/);
  const five = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`e${i}`, { name: `Eje ${i}`, modes: [{ id: "a", name: "A" }] }]));
  assert.throws(() => applyVariablesPatch(doc(), { themes: five }), /themes: máximo 4 ejes/);
  assert.throws(() => applyVariablesPatch(doc(), { themes: { a: MODO, b: MODO } }), /ya existe un eje «Modo»/);
  assert.throws(() => applyVariablesPatch(doc(), { themes: JSON.parse('{"constructor":{"name":"X","modes":[{"id":"a","name":"A"}]}}') }), /reservado/);
});

test("borrar una variable aliada se permite con aviso", () => {
  const r = applyVariablesPatch(doc([], { "blue.600": { type: "color", value: "#2563EB" }, "color.primary": { type: "color", value: "$blue.600" } }), {
    variables: { "blue.600": null },
  });
  assert.equal(r.doc.variables["blue.600"], undefined);
  assert.deepEqual(r.warnings, ["$color.primary apunta a $blue.600, que ya no existe"]);
});

test("borrar un modo limpia values y el theme de nodos y overrides", () => {
  const axis: ThemeAxis = { id: "modo", ...MODO, modes: [...MODO.modes, { id: "sepia", name: "Sepia" }] };
  const source = doc(
    [
      { id: "f", type: "frame", theme: { modo: "sepia" }, children: [] },
      { id: "g", type: "frame", theme: { modo: "oscuro" }, children: [] },
      { id: "i", type: "instance", ref: "g", overrides: { h: { theme: { modo: "sepia" } } } },
    ],
    { bg: { type: "color", value: "#fff", axis: "modo", values: { oscuro: "#000", sepia: "#f4e" } } },
    [axis],
  );
  const r = applyVariablesPatch(source, { themes: { modo: MODO } });
  assert.deepEqual(r.doc.variables.bg.values, { oscuro: "#000" });
  assert.equal(r.doc.pages[0].children[0].theme, undefined);
  assert.deepEqual(r.doc.pages[0].children[1].theme, { modo: "oscuro" });
  assert.equal(r.doc.pages[0].children[2].overrides, undefined);
  assert.deepEqual(r.changedNodes, ["f", "i"]);
});

test("«Usar como predeterminado» intercambia value y values", () => {
  const source = doc([], {
    bg: { type: "color", value: "#fff", axis: "modo", values: { oscuro: "#000" } },
    ink: { type: "color", value: "#111", axis: "modo" },
  }, [{ id: "modo", ...MODO }]);
  const r = applyVariablesPatch(source, { themes: { modo: { name: "Modo", modes: [MODO.modes[1], MODO.modes[0]] } } });
  assert.deepEqual(r.doc.variables.bg, { type: "color", value: "#000", axis: "modo", values: { claro: "#fff" } });
  // Oscuro heredaba: sigue valiendo lo mismo en los dos modos.
  assert.deepEqual(r.doc.variables.ink, { type: "color", value: "#111", axis: "modo", values: { claro: "#111" } });
  validateDocument(r.doc);
});

test("borrar el eje deja las variables con el valor del primer modo y los frames heredan", () => {
  const source = doc(
    [{ id: "f", type: "frame", theme: { modo: "oscuro" }, children: [] }],
    { bg: { type: "color", value: "#fff", axis: "modo", values: { oscuro: "#000" } } },
    [{ id: "modo", ...MODO }],
  );
  const r = applyVariablesPatch(source, { themes: { modo: null } });
  assert.ok(!("themes" in r.doc));
  assert.deepEqual(r.doc.variables.bg, { type: "color", value: "#fff" });
  assert.equal(r.doc.pages[0].children[0].theme, undefined);
  assert.deepEqual(r.changedNodes, ["f"]);
  assert.equal(r.summary, "Borrado el eje Modo");
  validateDocument(r.doc);
});

test("aliasTarget y aliasProblem (copy del panel)", () => {
  assert.equal(aliasTarget("$a.b"), "a.b");
  assert.equal(aliasTarget("#fff"), null);
  assert.equal(aliasTarget(4), null);
  const vars: Record<string, Variable> = {
    a: { type: "color", value: "$b" },
    b: { type: "color", value: "#fff" },
    n: { type: "number", value: 2 },
  };
  assert.equal(aliasProblem(vars, "a", "color", "a"), "Una variable no puede ser alias de sí misma");
  assert.equal(aliasProblem(vars, "a", "color", "x"), "$x no existe");
  assert.equal(aliasProblem(vars, "a", "color", "n"), "$n es un número, no un color");
  assert.equal(aliasProblem(vars, "b", "color", "a"), "Crearía un ciclo: $b → $a → $b");
  assert.equal(aliasProblem(vars, "c", "color", "b"), null);
});

test("themeId e isDarkMode", () => {
  assert.equal(themeId("Móvil", ["movil"]), "movil-2");
  assert.equal(themeId("Móvil", ["movil", "movil-2"]), "movil-3");
  assert.equal(themeId("Alto contraste", []), "alto-contraste");
  assert.equal(themeId("2 columnas", []), "m-2-columnas");
  assert.equal(themeId("constructor", []), "constructor-2");
  assert.equal(themeId("¡!", []), "modo");
  assert.ok(themeId("x".repeat(60), ["x".repeat(32)]).length <= 32);
  assert.ok(isDarkMode({ id: "oscuro", name: "Oscuro" }));
  assert.ok(isDarkMode({ id: "m-2", name: "Night" }));
  assert.ok(isDarkMode({ id: "dark", name: "Tema" }));
  assert.ok(!isDarkMode({ id: "claro", name: "Claro" }));
});

test("rechaza cadenas de alias más largas de las que se resuelven", () => {
  // a0 → a1 → … → a8 son 8 saltos: el máximo que `resolveVariable` sigue.
  const chain = (n: number): Record<string, Variable> => {
    const vars: Record<string, Variable> = { [`a${n}`]: { type: "color", value: "#000000" } };
    for (let i = 0; i < n; i++) vars[`a${i}`] = { type: "color", value: `$a${i + 1}` };
    return vars;
  };
  assert.doesNotThrow(() => applyVariablesPatch(doc(), { variables: chain(8) }));
  assert.throws(() => applyVariablesPatch(doc(), { variables: chain(9) }), /\$a0: cadena de alias demasiado larga/);
  // Alargar desde abajo también rompe las que ya apuntaban aquí.
  const base = applyVariablesPatch(doc(), { variables: chain(8) }).doc;
  assert.throws(() => applyVariablesPatch(base, { variables: { a8: { type: "color", value: "$z" }, z: { type: "color", value: "#fff" } } }), /cadena de alias demasiado larga/);
  assert.match(aliasProblem(chain(8), "b", "color", "a0") ?? "", /demasiado larga/);
  assert.equal(aliasProblem(chain(8), "b", "color", "a1"), null);
});
