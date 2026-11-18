import assert from "node:assert/strict";
import { test } from "node:test";
import { exportTokens, parseTokens, planTokenImport, tokenSourceFingerprint } from "../../../src/core/handoff/tokenSync.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";

const doc = (): JavDocument => ({
  format: "jav", version: 2, name: "Tokens", pages: [{ id: "p", name: "Página", children: [] }],
  variables: {
    "brand.primary": { type: "color", value: "#AABBCC", description: "Marca", axis: "appearance", values: { dark: "#112233" } },
    "brand-primary": { type: "color", value: "$brand.primary" },
    gap: { type: "number", value: 12 }, font: { type: "string", value: "Inter" },
  },
  themes: [{ id: "appearance", name: "Apariencia", modes: [{ id: "light", name: "Claro" }, { id: "dark", name: "Oscuro" }] }],
  meta: { createdWith: "Jav Design", createdAt: "x", updatedAt: "x" },
});

test('CSS reconoce colores con nombre y conserva los textos entre comillas',()=>{
  const result=parseTokens(':root { --accent: rebeccapurple; --link: navy; --font: "navy"; }','css');
  assert.deepEqual(result.variables.accent,{type:'color',value:'rebeccapurple'});
  assert.deepEqual(result.variables.link,{type:'color',value:'navy'});
  assert.deepEqual(result.variables.font,{type:'string',value:'navy'});
  const source={...doc(),variables:result.variables,themes:[]};
  assert.deepEqual(parseTokens(exportTokens(source,'w3c'),'w3c').variables,result.variables);
});

test('CSS consume colas largas y declaraciones inválidas sin bloquear el editor',()=>{
  const start=performance.now();
  assert.equal(parseTokens(':root { --gap: 8; }'+' '.repeat(60000),'css').variables.gap.value,8);
  assert.ok(performance.now()-start<1500,'una cola sin bloques debe procesarse linealmente');
  const invalidStart=performance.now();
  assert.throws(()=>parseTokens(':root {'+'-'.repeat(60000)+'}','css'),/Declaración CSS/);
  assert.ok(performance.now()-invalidStart<1500,'una declaración inválida debe rechazarse sin búsquedas cuadráticas');
});

for (const format of ["css", "style-dictionary", "w3c"] as const) {
  test(`${format}: ida y vuelta conserva tipos, alias, modos y descripciones`, () => {
    const source = doc();
    const result = parseTokens(exportTokens(source, format), format);
    assert.deepEqual(result.variables, source.variables);
    assert.deepEqual(result.themes, source.themes);
  });
}

test("W3C: grupos, tipos heredados, colores estructurados y alias", () => {
  const result = parseTokens(JSON.stringify({ colors: { $type: "color", red: { $value: { colorSpace: "srgb", components: [1, 0, 0], alpha: 0.5 } }, accent: { $value: "{colors.red}" } }, space: { $type: "number", $value: 8 } }), "w3c");
  assert.equal(result.variables["colors.red"].value, "rgb(255 0 0 / 0.5)");
  assert.equal(result.variables["colors.accent"].value, "$colors.red");
  assert.equal(result.variables.space.value, 8);
});

test("Style Dictionary: importa color, número y alias sin ejecutar", () => {
  const result = parseTokens('{"red":{"type":"color","value":"#f00"},"accent":{"type":"color","value":"{red}"},"gap":{"type":"number","value":4}}', "style-dictionary");
  assert.equal(result.variables.accent.value, "$red");
  assert.equal(result.variables.gap.value, 4);
});

test("nombres de token que coinciden con campos Style Dictionary siguen siendo tokens", () => {
  const source = doc();
  source.variables = { type: { type: "number", value: 1 }, value: { type: "number", value: 2 }, description: { type: "string", value: "token" } };
  assert.deepEqual(parseTokens(exportTokens(source, "style-dictionary"), "style-dictionary").variables, source.variables);
});

test("no acepta alias o modos rotos silenciosamente en la vista previa", () => {
  const source = doc();
  assert.throws(() => planTokenImport(source, parseTokens('{"bad":{"$type":"number","$value":"{missing}"}}', "w3c")), /no existe/);
  const bad = doc();
  bad.variables["brand.primary"].values = { absent: "#ffffff" };
  assert.throws(() => exportTokens(bad, "css"), /modo/i);
});

test("salida W3C usa jerarquía real y no ignora colores editados en el repo", () => {
  const source = doc();
  const json = JSON.parse(exportTokens(source, "w3c"));
  assert.equal(json.brand.primary.$value.colorSpace, "srgb");
  json.brand.primary.$value.components = [1, 0, 0];
  assert.equal(parseTokens(JSON.stringify(json), "w3c").variables["brand.primary"].value, "rgb(255 0 0 / 1)");
});

test("CSS: custom properties de root y modo oscuro, sin confundir var con texto", () => {
  const result = parseTokens(':root { --background: #ffffff; --accent: var(--background); --gap: 8; --font: "Inter"; } .dark { --background: #000000; } body { color: var(--background); }', "css");
  assert.equal(result.variables.background.value, "#ffffff");
  assert.equal(result.variables.background.values?.dark, "#000000");
  assert.equal(result.variables.accent.value, "$background");
  assert.equal(result.variables.gap.type, "number");
  assert.equal(result.variables.font.type, "string");
});

test("CSS: normaliza píxeles con aviso y no degrada unidades relativas a texto", () => {
  const result = parseTokens(":root { --gap: 8px; }", "css");
  assert.deepEqual(result.variables.gap, { type: "number", value: 8 });
  assert.match(result.warnings.join(), /sin unidad/);
  assert.throws(() => parseTokens(":root { --radius: 0.5rem; }", "css"), /Unidad CSS/);
  assert.equal(parseTokens(':root { --label: "0.5rem"; }', "css").variables.label.type, "string");
});

test("CSS ignora @import sin cargar red y sigue leyendo root", () => {
  const result = parseTokens('@import "tailwindcss";\n:root { --gap: 8px; }', "css");
  assert.equal(result.variables.gap.value, 8);
  assert.match(result.warnings.join(), /@import no se cargan/);
});

test("CSS: comillas, apóstrofes, saltos y comentario literal conservan texto exacto", () => {
  const source = doc();
  source.variables = { font: { type: "string", value: `"Font's Name", Inter\n/* literal */` } };
  assert.deepEqual(parseTokens(exportTokens(source, "css"), "css").variables, source.variables);
  source.variables = {};
  assert.deepEqual(parseTokens(exportTokens(source, "css"), "css").variables, {});
});

test("una edición externa de CSS o JSON gana sobre metadatos de roundtrip", () => {
  const source = doc();
  const css = exportTokens(source, "css").replace("--gap: 12", "--gap: 16");
  assert.equal(parseTokens(css, "css").variables.gap.value, 16);
  const json = JSON.parse(exportTokens(source, "w3c"));
  json.gap.$value = 20;
  assert.equal(parseTokens(JSON.stringify(json), "w3c").variables.gap.value, 20);
});

test("preview identifica nuevos/conflictos, conserva ajenos y rechaza cambio de tipos que rompe alias", () => {
  const source = doc();
  const plan = planTokenImport(source, parseTokens('{"gap":{"type":"number","value":32},"radius":{"type":"number","value":4}}', "style-dictionary"));
  assert.deepEqual(plan.added, ["radius"]);
  assert.deepEqual(plan.changed, ["gap"]);
  assert.equal(plan.patch.variables?.gap?.value, 32);
  assert.equal(plan.patch.variables?.font, undefined);
  assert.equal(plan.expected, tokenSourceFingerprint(source));
  assert.throws(() => planTokenImport(source, parseTokens('{"brand.primary":{"type":"number","value":3}}', "style-dictionary")), /alias|tipo/i);
});

test("rechaza datos hostiles, formatos no representables y ciclos", () => {
  for (const input of [
    '{"__proto__":{"type":"color","value":"#fff"}}',
    '{"x":{"type":"shadow","value":{}}}',
    '{"x":{"type":"number","value":"{y}"},"y":{"type":"number","value":"{x}"}}',
  ]) assert.throws(() => parseTokens(input, "style-dictionary"));
  assert.throws(() => parseTokens('{"x":{"$type":"color","$value":{"colorSpace":"srgb","components":[4,0,0]}}}', "w3c"), /color/i);
  assert.throws(() => parseTokens(':root { --x: url(file:///etc/passwd); }', "css"), /valor|CSS/i);
  assert.throws(() => parseTokens(':root { --x: 1; --x: 2; }', "css"), /repetid/i);
  assert.throws(() => parseTokens(" ".repeat(1024 * 1024 + 1), "css"), /límite/i);
});
