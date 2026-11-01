import assert from "node:assert/strict";
import { test } from "node:test";
import { STYLE_COLORS, STYLE_TAGS, StyleSchema, type JavStyle } from "../../../../src/core/library/styles/types.ts";

/** Estilo mínimo válido (no depende de data/): mismos tokens que Editorial, recetas con las reglas comunes. */
function fixture(): JavStyle {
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
    shadows: {
      sm: [{ x: 0, y: 1, blur: 2, color: "$style.shadow" }],
      md: [{ x: 0, y: 4, blur: 12, color: "$style.shadow" }],
      lg: [{ x: 0, y: 12, blur: 32, spread: -4, color: "$style.shadow" }],
    },
    composition: ["Regla uno.", "Regla dos.", "Regla tres.", "Regla cuatro."],
    avoid: ["Evitar uno.", "Evitar dos."],
    imagery: { direction: "Fotografía documental.", treatment: "Esquinas rectas.", ratios: ["3:2", "4:5"], prompts: ["Prompt uno, 3:2", "Prompt dos, 4:5"] },
    recipes: {
      button: { layout: "horizontal", gap: "$style.space.sm", padding: ["$style.space.sm", "$style.space.md"], align: "center", justify: "center", radius: "$style.radius.sm", fill: "$style.accent" },
      buttonLabel: { fontFamily: "$style.font.body", fontSize: "$style.text.size.sm", fontWeight: "$style.text.weight.strong", color: "$style.accent.ink" },
      card: { layout: "vertical", gap: "$style.space.sm", padding: "$style.space.lg", radius: "$style.radius.md", fill: "$style.surface", stroke: { color: "$style.line", width: "$style.border.width" } },
      heading: { fontFamily: "$style.font.display", fontSize: "$style.text.size.h2", fontWeight: "$style.text.weight.heading", lineHeight: "$style.text.leading.tight", letterSpacing: "$style.text.tracking.display", color: "$style.ink" },
      eyebrow: { fontFamily: "$style.font.body", fontSize: "$style.text.size.eyebrow", fontWeight: "$style.text.weight.strong", letterSpacing: "$style.text.tracking.eyebrow", color: "$style.muted", textTransform: "uppercase" },
      image: { radius: "$style.radius.lg", clip: true, fill: { type: "linear", angle: 135, stops: ["$style.accent.soft", "$style.surface.alt"] } },
    },
  };
}

/** Mensajes del primer fallo del esquema, unidos, para comprobar el texto. */
function messages(value: unknown): string {
  const r = StyleSchema.safeParse(value);
  assert.equal(r.success, false, "debería fallar");
  return r.error!.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n");
}

test("el fixture mínimo es válido y el parseo no cambia nada", () => {
  const s = fixture();
  assert.deepEqual(StyleSchema.parse(s), s);
  const withExtras = { ...s, extraColors: { "chart.1": { claro: "#2563EB", oscuro: "#5B8DEF" }, glow: { claro: "#6D28D933", oscuro: "#A78BFA40" } } };
  assert.deepEqual(StyleSchema.parse(withExtras), withExtras);
});

test("rechaza etiquetas fuera de STYLE_TAGS, repetidas o en número inválido", () => {
  assert.match(messages({ ...fixture(), tags: ["editorial", "serif", "retro"] }), /etiqueta desconocida/);
  assert.match(messages({ ...fixture(), tags: ["editorial", "serif", "serif"] }), /repetidas/);
  assert.match(messages({ ...fixture(), tags: ["editorial", "serif"] }), /entre 3 y 6/);
  assert.equal(STYLE_TAGS.length, 21);
});

test("rechaza tamaños, espacios, radios e interlineados desordenados con el id en el mensaje", () => {
  const s = fixture();
  assert.match(messages({ ...s, type: { ...s.type, size: { ...s.type.size, h2: 60 } } }), /prueba\.type\.size: h2 debe ser menor que h1/);
  assert.match(messages({ ...s, type: { ...s.type, size: { ...s.type.size, eyebrow: 15 } } }), /prueba\.type\.size: eyebrow no puede ser mayor que sm/);
  assert.match(messages({ ...s, type: { ...s.type, leading: { tight: 1.5, normal: 1.5, relaxed: 1.7 } } }), /prueba\.type\.leading: tight debe ser menor que normal/);
  assert.match(messages({ ...s, space: { ...s.space, lg: 16 } }), /prueba\.space: md debe ser menor que lg/);
  assert.match(messages({ ...s, radius: { sm: 8, md: 4, lg: 12 } }), /prueba\.radius: sm no puede ser mayor que md/);
  // lg puede pasar a h4 (Dashboard: h4 14, lg 15), pero no a h3 ni quedar por debajo de body.
  assert.ok(StyleSchema.safeParse({ ...s, type: { ...s.type, size: { ...s.type.size, h4: 19, lg: 20, body: 17 } } }).success);
  assert.match(messages({ ...s, type: { ...s.type, size: { ...s.type.size, lg: 16 } } }), /body no puede ser mayor que lg/);
});

test("rechaza límites: tamaño fuera de 8–160, pesos raros, colores con alfa o no hex", () => {
  const s = fixture();
  assert.match(messages({ ...s, type: { ...s.type, size: { ...s.type.size, display: 200 } } }), /entre 8 y 160/);
  assert.match(messages({ ...s, type: { ...s.type, weight: { ...s.type.weight, body: 450 } } }), /centenas/);
  assert.match(messages({ ...s, palette: { ...s.palette, claro: { ...s.palette.claro, ink: "#1A171480" } } }), /hex opaco/);
  assert.match(messages({ ...s, palette: { ...s.palette, claro: { ...s.palette.claro, ink: "black" } } }), /hex opaco/);
  const { shadow: _shadow, ...noShadow } = s.palette.claro;
  assert.ok(!StyleSchema.safeParse({ ...s, palette: { ...s.palette, claro: noShadow } }).success, "faltan colores");
  assert.equal(STYLE_COLORS.length, 12);
});

test("rechaza extraColors que chocan con colores o variables fijas, o que son demasiados", () => {
  const s = fixture();
  const c = { claro: "#000000", oscuro: "#FFFFFF" };
  assert.match(messages({ ...s, extraColors: { "accent.soft": c } }), /prueba\.extraColors: «accent\.soft» choca/);
  assert.match(messages({ ...s, extraColors: { "font.body": c } }), /«font\.body» choca/);
  assert.match(messages({ ...s, extraColors: { "Chart.1": c } }), /prueba\.extraColors: nombre de color extra inválido «Chart\.1»/);
  assert.match(messages({ ...s, extraColors: { constructor: c } }), /nombre de color extra inválido/);
  const many = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`x${i}`, c]));
  assert.match(messages({ ...s, extraColors: many }), /máximo 8 colores/);
});

test("rechaza recipes con props desconocidas, inválidas, con null o que faltan", () => {
  const s = fixture();
  assert.ok(!StyleSchema.safeParse({ ...s, recipes: { ...s.recipes, button: { ...s.recipes.button, glow: true } } }).success);
  assert.ok(!StyleSchema.safeParse({ ...s, recipes: { ...s.recipes, card: { ...s.recipes.card, fill: "url(x)" } } }).success);
  assert.match(messages({ ...s, recipes: { ...s.recipes, card: { ...s.recipes.card, shadow: null } } }), /no borra props/);
  const { image: _image, ...missing } = s.recipes;
  assert.ok(!StyleSchema.safeParse({ ...s, recipes: missing }).success);
  assert.ok(!StyleSchema.safeParse({ ...s, recipes: { ...s.recipes, hero: {} } }).success);
});

test("rechaza sombras sin blur, sin capas, con más de 3 o con color fuera de $style.*", () => {
  const s = fixture();
  const layer = s.shadows.sm[0];
  const { blur: _blur, ...noBlur } = layer;
  assert.ok(!StyleSchema.safeParse({ ...s, shadows: { ...s.shadows, sm: [noBlur] } }).success);
  assert.match(messages({ ...s, shadows: { ...s.shadows, md: [] } }), /entre 1 y 3 capas/);
  assert.match(messages({ ...s, shadows: { ...s.shadows, lg: [layer, layer, layer, layer] } }), /entre 1 y 3 capas/);
  assert.match(messages({ ...s, shadows: { ...s.shadows, sm: [{ ...layer, color: "#000000" }] } }), /\$style\.\*/);
});

test("rechaza claves extra, ids inválidos, textos vacíos o con caracteres peligrosos y ratios mal escritos", () => {
  const s = fixture();
  assert.ok(!StyleSchema.safeParse({ ...s, extra: 1 }).success);
  assert.ok(!StyleSchema.safeParse({ ...s, fonts: { ...s.fonts, extra: "Inter" } }).success);
  assert.match(messages({ ...s, id: "Prueba" }), /id inválido/);
  assert.match(messages({ ...s, name: "" }), /vacío/);
  assert.match(messages({ ...s, description: "a <script>" }), /texto inválido/);
  assert.match(messages({ ...s, fonts: { ...s.fonts, display: "$style.font.body" } }), /familia inválida/);
  assert.match(messages({ ...s, imagery: { ...s.imagery, ratios: ["3x2"] } }), /proporción inválida/);
  assert.match(messages({ ...s, composition: ["a", "b", "c"] }), /entre 4 y 8/);
});
