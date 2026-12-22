import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeVariables, renameVariableRefs, sameVariable } from "../../../src/core/library/variableMerge.ts";
import { VARIABLE_NAME } from "../../../src/core/model/schema.ts";
import type { JavDocument, JavNode, ThemeAxis, Variable } from "../../../src/core/model/types.ts";

const MODE: ThemeAxis = { id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] };

function doc(variables: Record<string, Variable>, themes?: ThemeAxis[]): JavDocument {
  return {
    format: "jav",
    version: 2,
    name: "Destino",
    variables,
    ...(themes ? { themes } : {}),
    pages: [{ id: "p1", name: "Página 1", children: [] }],
    meta: { createdWith: "Jav Design", createdAt: "", updatedAt: "" },
  };
}

const color = (value: string): Variable => ({ type: "color", value });

test("sameVariable compara tipo, valor, eje y valores por modo (no la descripción)", () => {
  assert.ok(sameVariable(color("#fff"), { ...color("#fff"), description: "otra" }));
  assert.ok(!sameVariable(color("#fff"), color("#000")));
  assert.ok(!sameVariable(color("#fff"), { type: "string", value: "#fff" }));
  const a: Variable = { type: "color", value: "#fff", axis: "modo", values: { oscuro: "#000", x: "#111" } };
  const b: Variable = { type: "color", value: "#fff", axis: "modo", values: { x: "#111", oscuro: "#000" } };
  assert.ok(sameVariable(a, b));
  assert.ok(!sameVariable(a, { ...b, values: { oscuro: "#000" } }));
});

test("variable nueva se añade; igual no hace nada", () => {
  const target = doc({ "color.bg": color("#fff") });
  const source = { variables: { "color.bg": color("#fff"), "color.fg": color("#111") }, themes: [] };
  const m = mergeVariables(target, source, ["color.bg", "color.fg"], "keep");
  assert.deepEqual(m.variables, { "color.fg": color("#111") });
  assert.deepEqual(m.conflicts, []);
  assert.deepEqual(m.owned, []);
});

test("conflicto con keep, replace y rename", () => {
  const target = doc({ "color.primary": color("#f00"), "color.primary-2": color("#0f0") });
  const source = { variables: { "color.primary": color("#00f"), "color.link": color("$color.primary") }, themes: [] };
  const names = ["color.primary", "color.link"];

  const keep = mergeVariables(target, source, names, "keep");
  assert.equal(keep.conflicts.length, 1);
  assert.equal(keep.conflicts[0].name, "color.primary");
  assert.equal(keep.conflicts[0].renameTo, "color.primary-3", "salta el sufijo ocupado");
  assert.deepEqual(keep.variables, { "color.link": color("$color.primary") });

  const replace = mergeVariables(target, source, names, "replace");
  assert.deepEqual(replace.variables["color.primary"], color("#00f"));

  const rename = mergeVariables(target, source, names, "rename");
  assert.deepEqual(rename.variables["color.primary-3"], color("#00f"));
  assert.equal(rename.variables["color.primary"], undefined);
  assert.deepEqual(rename.variables["color.link"], color("$color.primary-3"), "el alias sigue al renombre");
  assert.equal(rename.renamed.get("color.primary"), "color.primary-3");
  assert.ok(VARIABLE_NAME.test("color.primary-3"));
});

test("rename: un alias igual se copia si su destino se renombra, en cualquier orden (#28)", () => {
  const target = doc({ brand: color("#f00"), semantic: color("$brand"), button: color("$semantic"), other: color("$plain"), plain: color("#eee") });
  const source = { variables: { brand: color("#00f"), semantic: color("$brand"), button: color("$semantic"), other: color("$plain"), plain: color("#eee") }, themes: [] };
  const names = ["brand", "semantic", "button", "other", "plain"];
  for (const order of [names, [...names].reverse()]) {
    const m = mergeVariables(target, source, order, "rename");
    assert.deepEqual(m.variables, { "brand-2": color("#00f"), "semantic-2": color("$brand-2"), "button-2": color("$semantic-2") }, order.join(","));
    assert.deepEqual(Object.fromEntries(m.renamed), { brand: "brand-2", semantic: "semantic-2", button: "button-2" });
    assert.deepEqual(m.conflicts.map((c) => c.name), ["brand"], "solo se pregunta por la que choca de verdad");
    // Sin renombres no hay nada que copiar.
    assert.deepEqual(mergeVariables(target, source, order, "keep").variables, {});
    assert.deepEqual(mergeVariables(target, source, order, "replace").variables, { brand: color("#00f") });
  }
});

test("rename: también cuenta el alias de un valor por modo (#28)", () => {
  const themed: Variable = { type: "color", value: "#fff", axis: "modo", values: { oscuro: "$brand" } };
  const target = doc({ brand: color("#f00"), surface: themed }, [MODE]);
  const m = mergeVariables(target, { variables: { surface: themed, brand: color("#00f") }, themes: [MODE] }, ["surface", "brand"], "rename");
  assert.deepEqual(m.variables, { "brand-2": color("#00f"), "surface-2": { ...themed, values: { oscuro: "$brand-2" } } });
});

test("rename con vínculo: un alias propio igual se actualiza en su sitio y uno ajeno se copia (#28)", () => {
  const source = { variables: { brand: color("#00f"), semantic: color("$brand") }, themes: [] };
  const target = doc({ brand: color("#f00"), semantic: color("$brand") });
  const mine = mergeVariables(target, source, ["semantic", "brand"], "rename", { owned: ["semantic"] });
  assert.deepEqual(mine.variables, { "brand-2": color("#00f"), semantic: color("$brand-2") });
  assert.equal(mine.renamed.has("semantic"), false);
  const foreign = mergeVariables(target, source, ["semantic", "brand"], "rename", { owned: [] });
  assert.deepEqual(foreign.variables, { "brand-2": color("#00f"), "semantic-2": color("$brand-2") });
  assert.deepEqual(new Set(foreign.owned), new Set(["brand-2", "semantic-2"]));
});

test("rename con vínculo: un alias renombrado en otra pasada sigue a un renombre nuevo (#28)", () => {
  const target = doc({ brand: color("#f00"), semantic: color("#0f0"), "semantic-2": color("$brand") });
  const source = { variables: { brand: color("#00f"), semantic: color("$brand") }, themes: [] };
  const link = { owned: ["semantic-2"], renamed: { semantic: "semantic-2" } };
  for (const names of [["semantic", "brand"], ["brand", "semantic"]]) {
    const m = mergeVariables(target, source, names, "rename", link);
    assert.deepEqual(m.variables, { "brand-2": color("#00f"), "semantic-2": color("$brand-2") }, names.join(","));
  }
  assert.deepEqual(mergeVariables(target, source, ["semantic", "brand"], "keep", link).variables, {});
});

test("rename: una nueva del origen no pisa a la recién renombrada (en ambos órdenes)", () => {
  const target = doc({ x: color("#f00") });
  const source = { variables: { x: color("#00f"), "x-2": color("#0f0") }, themes: [] };
  for (const names of [["x", "x-2"], ["x-2", "x"]]) {
    const m = mergeVariables(target, source, names, "rename");
    assert.deepEqual(m.variables, { "x-2": color("#0f0"), "x-3": color("#00f") }, names.join(","));
    assert.equal(m.conflicts[0].renameTo, "x-3");
    assert.equal(m.renamed.get("x"), "x-3");
  }
});

test("con vínculo: una nueva que choca con un renombre previo toma otro nombre", () => {
  const source = { variables: { y: color("#222"), "y-2": color("#333") }, themes: [] };
  const m = mergeVariables(doc({ y: color("#f00") }), source, ["y", "y-2"], "rename", { owned: ["y-2"], renamed: { y: "y-2" } });
  assert.deepEqual(m.variables, { "y-2": color("#222"), "y-2-2": color("#333") });
  assert.equal(m.renamed.get("y-2"), "y-2-2");
});

test("con vínculo: owned crece, se actualiza siempre y renamed persiste", () => {
  const target = doc({ "color.primary": color("#f00"), "brand.a": color("#aaa"), "brand.b-2": color("#b00") });
  const source = { variables: { "color.primary": color("#00f"), "brand.a": color("#abc"), "brand.b": color("#bbb"), "brand.c": color("#ccc") }, themes: [] };
  const link = { owned: ["brand.a", "brand.b-2"], renamed: { "brand.b": "brand.b-2" } };
  const m = mergeVariables(target, source, ["color.primary", "brand.a", "brand.b", "brand.c"], "rename", link);
  assert.deepEqual(m.variables["brand.a"], color("#abc"), "poseída: se actualiza sin conflicto");
  assert.deepEqual(m.variables["brand.b-2"], color("#bbb"), "renombrada antes: se actualiza con su nombre");
  assert.deepEqual(m.variables["brand.c"], color("#ccc"));
  assert.deepEqual(m.variables["color.primary-2"], color("#00f"));
  assert.equal(m.conflicts.length, 1);
  assert.deepEqual(new Set(m.owned), new Set(["brand.a", "brand.b-2", "brand.c", "color.primary-2"]));
  assert.equal(m.renamed.get("brand.b"), "brand.b-2");
  assert.equal(m.renamed.get("color.primary"), "color.primary-2");

  const replace = mergeVariables(target, source, ["color.primary"], "replace", { owned: [] });
  assert.deepEqual(replace.owned, ["color.primary"]);
  const keep = mergeVariables(target, source, ["color.primary"], "keep", { owned: [] });
  assert.deepEqual(keep.owned, []);
});

test("ejes: se añaden si caben; si no, droppedAxes, aviso y la variable sin eje", () => {
  const full: ThemeAxis[] = ["a", "b", "c", "d"].map((id) => ({ id, name: id.toUpperCase(), modes: [{ id: `${id}1`, name: "Uno" }] }));
  const themed: Variable = { type: "color", value: "#fff", axis: "modo", values: { oscuro: "#000" } };
  const fits = mergeVariables(doc({}), { variables: { bg: themed }, themes: [MODE] }, ["bg"], "keep");
  assert.deepEqual(Object.keys(fits.themes), ["modo"]);
  assert.deepEqual(fits.variables.bg, themed);
  assert.deepEqual(fits.droppedAxes, []);

  const none = mergeVariables(doc({}, full), { variables: { bg: themed }, themes: [MODE] }, ["bg"], "keep");
  assert.deepEqual(none.droppedAxes, ["modo"]);
  assert.equal(none.warnings.length, 1);
  assert.deepEqual(none.variables.bg, { type: "color", value: "#fff" });
});

test("nombres hostiles o ajenos se ignoran", () => {
  const source = { variables: JSON.parse('{"__proto__": {"type":"color","value":"#fff"}, "ok": {"type":"color","value":"#fff"}}') as Record<string, Variable>, themes: [] };
  const m = mergeVariables(doc({}), source, ["__proto__", "no existe", "ok", "ok"], "keep");
  assert.deepEqual(Object.keys(m.variables), ["ok"]);
});

test("renameVariableRefs: profundo, solo cadenas exactas", () => {
  const node: JavNode = {
    id: "card",
    type: "frame",
    fill: [{ type: "solid", color: "$color.primary" }, "$color.primaryX"] as unknown as string,
    overrides: { "a/b": { color: "$color.primary", text: "$color.primary es rojo" } },
    children: [{ id: "t", type: "text", color: "$color.primary", text: "color.primary" }],
  };
  const out = renameVariableRefs(node, new Map([["color.primary", "color.primary-2"]]));
  const fill = out.fill as unknown as [{ color: string }, string];
  assert.equal(fill[0].color, "$color.primary-2");
  assert.equal(fill[1], "$color.primaryX");
  assert.equal(out.overrides?.["a/b"].color, "$color.primary-2");
  assert.equal(out.overrides?.["a/b"].text, "$color.primary es rojo");
  assert.equal(out.children?.[0].color, "$color.primary-2");
  assert.equal(out.children?.[0].text, "color.primary");
  assert.equal((node.children?.[0].color), "$color.primary", "no muta la entrada");
});
