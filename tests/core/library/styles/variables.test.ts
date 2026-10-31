import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import type { JavStyle } from "../../../../src/core/library/styles/types.ts";
import { appliedStyleId, planStyleApply, styleVariables } from "../../../../src/core/library/styles/variables.ts";
import { applyVariablesPatch } from "../../../../src/core/model/themes.ts";
import type { JavDocument, ThemeAxis } from "../../../../src/core/model/types.ts";

/** Estilo de prueba (no depende de data/). */
function fixture(over: Partial<JavStyle> = {}): JavStyle {
  return {
    id: "prueba",
    name: "Prueba",
    description: "Estilo de prueba.",
    whenToUse: "Pruebas.",
    avoidWhen: "Producción.",
    tags: ["editorial", "serif", "calido"],
    defaultMode: "claro",
    fonts: { display: "Instrument Serif", body: "Schibsted Grotesk", mono: "IBM Plex Mono" },
    palette: {
      claro: { bg: "#F6F2EA", surface: "#FFFDF8", "surface.alt": "#EDE6D8", ink: "#1A1714", muted: "#5E574E", line: "#D9D0C1", accent: "#B23A1E", "accent.ink": "#FFFFFF", "accent.soft": "#F4DCD2", "accent.2": "#1F3A5F", "accent.2.ink": "#FFFFFF", shadow: "#1A171414" },
      oscuro: { bg: "#14120F", surface: "#1C1915", "surface.alt": "#24201B", ink: "#F2EDE4", muted: "#A79F92", line: "#3A342C", accent: "#E4673F", "accent.ink": "#14120F", "accent.soft": "#3A1F16", "accent.2": "#8FB0D9", "accent.2.ink": "#14120F", shadow: "#00000066" },
    },
    type: {
      size: { display: 88, h1: 56, h2: 40, h3: 28, h4: 22, lg: 20, body: 17, sm: 14, eyebrow: 12 },
      weight: { display: 400, heading: 400, body: 400, strong: 600 },
      leading: { tight: 1.05, normal: 1.5, relaxed: 1.7 },
      tracking: { display: -1.5, eyebrow: 1.5 },
      eyebrowUppercase: true,
    },
    radius: { sm: 0, md: 2, lg: 4 },
    space: { xs: 4, sm: 8, md: 16, lg: 32, xl: 64, section: 128 },
    contentWidth: 1120,
    borderWidth: 1,
    shadows: { sm: [{ x: 0, y: 1, blur: 2, color: "$style.shadow" }], md: [{ x: 0, y: 4, blur: 12, color: "$style.shadow" }], lg: [{ x: 0, y: 12, blur: 32, color: "$style.shadow" }] },
    composition: ["Uno.", "Dos.", "Tres.", "Cuatro."],
    avoid: ["Uno.", "Dos."],
    imagery: { direction: "Fotos.", treatment: "Rectas.", ratios: ["3:2"], prompts: ["Uno", "Dos"] },
    recipes: { button: {}, buttonLabel: {}, card: {}, heading: {}, eyebrow: {}, image: {} },
    ...over,
  };
}

const other = () => fixture({ id: "otro", name: "Otro", extraColors: { "chart.1": { claro: "#2563EB", oscuro: "#5B8DEF" } } });
const names = (style: JavStyle) => Object.keys(styleVariables(style));

/** Documento con el plan ya aplicado (como haría el RPC). */
function applied(doc: JavDocument, style: JavStyle, overwrite = false): JavDocument {
  return applyVariablesPatch(doc, planStyleApply(doc, style, { overwrite }).patch).doc;
}

test("styleVariables: 45 variables con los nombres y descripciones de D3", () => {
  const vars = styleVariables(fixture());
  assert.equal(Object.keys(vars).length, 45);
  const expected: Record<string, string> = {
    "style.id": "Estilo aplicado (jav_apply_style)",
    "style.bg": "Fondo de página",
    "style.surface": "Tarjetas y paneles",
    "style.surface.alt": "Bloques alternos y zonas hundidas",
    "style.ink": "Texto principal",
    "style.muted": "Texto secundario",
    "style.line": "Bordes y divisores",
    "style.accent": "Acento principal (botones, enlaces)",
    "style.accent.ink": "Texto sobre el acento",
    "style.accent.soft": "Fondo suave del acento",
    "style.accent.2": "Acento secundario (bloques, insignias)",
    "style.accent.2.ink": "Texto sobre el acento secundario",
    "style.shadow": "Color de sombra",
    "style.font.display": "Familia de títulos",
    "style.font.body": "Familia de texto",
    "style.font.mono": "Familia monoespaciada (código, datos)",
    "style.text.size.display": "Título de hero",
    "style.text.size.h1": "Título de página",
    "style.text.size.h2": "Título de sección",
    "style.text.size.h3": "Subsección",
    "style.text.size.h4": "Título de tarjeta",
    "style.text.size.lg": "Cuerpo destacado",
    "style.text.size.body": "Cuerpo",
    "style.text.size.sm": "Texto secundario",
    "style.text.size.eyebrow": "Antetítulos y etiquetas",
    "style.text.weight.display": "Peso de display",
    "style.text.weight.heading": "Peso de títulos",
    "style.text.weight.body": "Peso de texto",
    "style.text.weight.strong": "Peso de énfasis",
    "style.text.leading.tight": "Interlineado de títulos",
    "style.text.leading.normal": "Interlineado de texto",
    "style.text.leading.relaxed": "Interlineado de lectura larga",
    "style.text.tracking.display": "Espaciado de letras de títulos (px)",
    "style.text.tracking.eyebrow": "Espaciado de letras de antetítulos (px)",
    "style.radius.sm": "Radio pequeño (botones, campos)",
    "style.radius.md": "Radio medio (tarjetas)",
    "style.radius.lg": "Radio grande (bloques, imágenes)",
    "style.space.xs": "Espacio mínimo",
    "style.space.sm": "Espacio pequeño",
    "style.space.md": "Espacio medio",
    "style.space.lg": "Espacio grande",
    "style.space.xl": "Espacio muy grande",
    "style.space.section": "Separación entre secciones",
    "style.width.content": "Ancho máximo del contenido",
    "style.border.width": "Grosor de borde",
  };
  assert.deepEqual(Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, v.description])), expected);
  assert.deepEqual(vars["style.id"], { type: "string", value: "prueba", description: "Estilo aplicado (jav_apply_style)" });
  assert.deepEqual(vars["style.font.display"].value, "Instrument Serif");
  assert.deepEqual(vars["style.text.size.h2"], { type: "number", value: 40, description: "Título de sección" });
  assert.equal(vars["style.width.content"].value, 1120);
  assert.equal(vars["style.text.tracking.display"].value, -1.5);
});

test("styleVariables: colores en el eje modo con Claro en value y Oscuro en values.oscuro; extras incluidos", () => {
  const vars = styleVariables(other());
  assert.equal(Object.keys(vars).length, 46);
  assert.deepEqual(vars["style.bg"], { type: "color", value: "#F6F2EA", description: "Fondo de página", axis: "modo", values: { oscuro: "#14120F" } });
  assert.deepEqual(vars["style.chart.1"], { type: "color", value: "#2563EB", description: "Color extra del estilo", axis: "modo", values: { oscuro: "#5B8DEF" } });
  for (const [name, v] of Object.entries(vars)) {
    if (v.type === "color") assert.ok(v.axis === "modo" && v.values?.oscuro, name);
    else assert.equal(v.axis, undefined, name);
  }
});

test("appliedStyleId: style.id de texto o null", () => {
  const doc = blankDocument("x");
  assert.equal(appliedStyleId(doc), null);
  assert.equal(appliedStyleId(applied(doc, fixture())), "prueba");
  doc.variables["style.id"] = { type: "number", value: 3 };
  assert.equal(appliedStyleId(doc), null);
});

test("documento en blanco: todo en added, sin tocar jav.* ni el documento original", () => {
  const doc = blankDocument("x");
  const before = structuredClone(doc);
  const plan = planStyleApply(doc, fixture());
  assert.deepEqual(doc, before, "planStyleApply es puro");
  assert.deepEqual(plan.added, names(fixture()));
  assert.deepEqual([plan.replaced, plan.skipped, plan.addedThemes, plan.warnings], [[], [], [], []]);
  assert.equal(plan.previous, null);
  assert.equal(plan.unchanged, false);
  assert.equal(plan.patch.themes, undefined, "el eje modo ya existe");
  assert.ok(Object.keys(plan.patch.variables!).every((n) => n.startsWith("style.")));
  const result = applyVariablesPatch(doc, plan.patch);
  for (const [name, v] of Object.entries(before.variables)) assert.deepEqual(result.doc.variables[name], v, name);
  assert.deepEqual(result.doc.variables["style.bg"], styleVariables(fixture())["style.bg"]);
});

test("sin overwrite no pisa: style.ink existente va a skipped; borrar una y reaplicar solo la añade a ella", () => {
  const doc = blankDocument("x");
  doc.variables["style.ink"] = { type: "color", value: "#123456" };
  const plan = planStyleApply(doc, fixture());
  assert.deepEqual(plan.skipped, ["style.ink"]);
  assert.equal(plan.added.length, 44);
  assert.ok(!Object.hasOwn(plan.patch.variables!, "style.ink"));

  const full = applied(blankDocument("x"), fixture());
  delete full.variables["style.muted"];
  const again = planStyleApply(full, fixture());
  assert.deepEqual(again.added, ["style.muted"]);
  assert.equal(again.skipped.length, 44);
});

test("mismo estilo completo sin overwrite: unchanged, sin parche", () => {
  const doc = applied(blankDocument("x"), fixture());
  const plan = planStyleApply(doc, fixture());
  assert.equal(plan.unchanged, true);
  assert.deepEqual(plan.added, []);
  assert.deepEqual(plan.patch, {});
  assert.equal(plan.previous, "prueba");
});

test("otro estilo aplicado sin overwrite: error exacto, con nombre del catálogo o el valor crudo recortado", () => {
  const doc = applied(blankDocument("x"), fixture());
  assert.throws(
    () => planStyleApply(doc, other(), { previousName: (id) => (id === "prueba" ? "Prueba" : undefined) }),
    { message: "el documento ya usa el estilo «Prueba» (variable style.id); pasa overwrite: true para cambiarlo por «Otro» (se reescriben las variables style.*)" },
  );
  doc.variables["style.id"] = { type: "string", value: `raro\n${"x".repeat(100)}` };
  assert.throws(() => planStyleApply(doc, other(), { previousName: () => undefined }), (e: Error) => {
    assert.ok(e.message.startsWith(`el documento ya usa el estilo «raro ${"x".repeat(59)}» (variable style.id)`), e.message);
    assert.ok(!e.message.includes("\n"));
    return true;
  });
  // overwrite solo cuenta si es exactamente true.
  assert.throws(() => planStyleApply(doc, other(), { overwrite: "true" as unknown as boolean }));
});

test("con overwrite: replaced + aviso de sobrantes sin borrarlas; nunca toca jav.*", () => {
  const base = applied(blankDocument("x"), other());
  const plan = planStyleApply(base, fixture(), { overwrite: true });
  assert.equal(plan.previous, "otro");
  assert.deepEqual(plan.replaced, names(fixture()));
  assert.deepEqual(plan.added, []);
  assert.deepEqual(plan.warnings, ["«style.chart.1» es del estilo anterior y «Prueba» no la usa: se deja como está"]);
  assert.ok(!Object.hasOwn(plan.patch.variables!, "style.chart.1"));
  assert.ok(Object.keys(plan.patch.variables!).every((n) => n.startsWith("style.")));
  const doc = applyVariablesPatch(base, plan.patch).doc;
  assert.equal(doc.variables["style.id"].value, "prueba");
  assert.ok(doc.variables["style.chart.1"], "la sobrante sigue");
  for (const name of Object.keys(base.variables).filter((n) => n.startsWith("jav."))) assert.deepEqual(doc.variables[name], base.variables[name]);
});

test("con overwrite: más de 8 sobrantes se resumen", () => {
  const doc = blankDocument("x");
  for (let i = 0; i < 11; i++) doc.variables[`style.extra${i}`] = { type: "number", value: i };
  const plan = planStyleApply(doc, fixture(), { overwrite: true });
  assert.equal(plan.warnings.length, 9);
  assert.equal(plan.warnings[8], "… y 3 más");
});

test("documento sin temas: añade el eje modo", () => {
  const doc = blankDocument("x");
  delete doc.themes;
  const plan = planStyleApply(doc, fixture());
  assert.deepEqual(plan.addedThemes, ["modo"]);
  assert.deepEqual(plan.patch.themes, { modo: { name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] } });
  const result = applyVariablesPatch(doc, plan.patch).doc;
  assert.deepEqual(result.variables["style.bg"].values, { oscuro: "#14120F" });
});

test("documento sin eje modo y con 4 ejes: colores sin axis con los valores de Claro + avisos", () => {
  const doc = blankDocument("x");
  const axis = (id: string): ThemeAxis => ({ id, name: id.toUpperCase(), modes: [{ id: `${id}-a`, name: "A" }, { id: `${id}-b`, name: "B" }] });
  doc.themes = [axis("e1"), axis("e2"), axis("e3"), axis("e4")];
  for (const [name, v] of Object.entries(doc.variables)) if (v.axis) doc.variables[name] = { type: v.type, value: v.value };
  const plan = planStyleApply(doc, fixture({ defaultMode: "oscuro" }));
  assert.deepEqual(plan.addedThemes, []);
  assert.equal(plan.patch.themes, undefined);
  assert.deepEqual(plan.patch.variables!["style.bg"], { type: "color", value: "#F6F2EA", description: "Fondo de página" });
  assert.deepEqual(plan.warnings, [
    "El eje «Modo» del kit no cabe en el documento (máximo 4 ejes): sus variables usan solo el modo «Claro»",
    "«Prueba» prefiere el modo Oscuro, pero el documento no tiene el eje «Modo»: las variables usan los valores de Claro",
  ]);
  assert.doesNotThrow(() => applyVariablesPatch(doc, plan.patch));
});

test("eje modo con un modo extra (sepia): fitVariable encaja y sepia hereda value", () => {
  const doc = blankDocument("x");
  doc.themes = [{ id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }, { id: "sepia", name: "Sepia" }] }];
  const plan = planStyleApply(doc, fixture());
  assert.deepEqual(plan.addedThemes, []);
  assert.deepEqual(plan.patch.variables!["style.ink"], { type: "color", value: "#1A1714", description: "Texto principal", axis: "modo", values: { oscuro: "#F2EDE4" } });
  assert.doesNotThrow(() => applyVariablesPatch(doc, plan.patch));
});

test("eje modo con el Oscuro primero: value pasa a ser el de Oscuro", () => {
  const doc = blankDocument("x");
  doc.themes = [{ id: "modo", name: "Modo", modes: [{ id: "oscuro", name: "Oscuro" }, { id: "claro", name: "Claro" }] }];
  const plan = planStyleApply(doc, fixture());
  assert.deepEqual(plan.patch.variables!["style.bg"], { type: "color", value: "#14120F", description: "Fondo de página", axis: "modo", values: { claro: "#F6F2EA" } });
});

test("eje modo sin el modo oscuro: se amplía y se informa en addedThemes", () => {
  const doc = blankDocument("x");
  doc.themes = [{ id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }] }];
  for (const [name, v] of Object.entries(doc.variables)) if (v.axis) doc.variables[name] = { type: v.type, value: v.value, axis: "modo" };
  const plan = planStyleApply(doc, fixture());
  assert.deepEqual(plan.addedThemes, ["modo"]);
  assert.doesNotThrow(() => applyVariablesPatch(doc, plan.patch));
});

test("applyVariablesPatch acepta el parche en blanco, con overwrite y con extras", () => {
  const doc = blankDocument("x");
  assert.doesNotThrow(() => applied(doc, fixture()));
  const second = applied(applied(doc, fixture()), other(), true);
  assert.equal(appliedStyleId(second), "otro");
  assert.equal(second.variables["style.chart.1"].type, "color");
});
