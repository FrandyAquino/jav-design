import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  listStyles,
  STYLE_IDS,
  STYLES,
  styleById,
  styleDetail,
  styleSummary,
  tagCounts,
} from "../../../../src/core/library/styles/index.ts";
import { STYLE_TAGS, StyleSchema, type JavStyle, type StyleColor, type StyleMode } from "../../../../src/core/library/styles/types.ts";
import { styleVariables } from "../../../../src/core/library/styles/variables.ts";
import { contrastRatio } from "../../../../src/core/render/contrast.ts";
// La prueba sí puede importar el catálogo de fuentes; core/library/styles/** no (ver la última prueba).
import { googleFont } from "../../../../src/core/render/googleFonts.ts";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const STYLES_DIR = join(ROOT, "src/core/library/styles");

const ORDER = ["editorial", "tecnico", "bento", "dashboard", "corporativo", "minimal", "brutalista", "noir", "lujo", "ludico", "organico"];

/** Todas las cadenas de un valor JSON, con su ruta. */
function strings(v: unknown, path = ""): [string, string][] {
  if (typeof v === "string") return [[path, v]];
  if (Array.isArray(v)) return v.flatMap((x, i) => strings(x, `${path}[${i}]`));
  if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => strings(x, path ? `${path}.${k}` : k));
  return [];
}

test("catálogo: 11 estilos en el orden de la spec, ids únicos e iguales al nombre de archivo", () => {
  assert.deepEqual(STYLES.map((s) => s.id), ORDER);
  assert.deepEqual([...STYLE_IDS], ORDER);
  assert.equal(new Set(STYLE_IDS).size, STYLES.length);
  const files = readdirSync(join(STYLES_DIR, "data")).filter((f) => f.endsWith(".ts")).map((f) => f.replace(/\.ts$/, "")).sort();
  assert.deepEqual(files, [...ORDER].sort());
  for (const id of ORDER) {
    const src = readFileSync(join(STYLES_DIR, "data", `${id}.ts`), "utf8");
    assert.match(src, new RegExp(`export const ${id.toUpperCase()}: JavStyle`), `${id}.ts exporta ${id.toUpperCase()}`);
    assert.match(src, new RegExp(`id: "${id}"`), `${id}.ts tiene id "${id}"`);
  }
  assert.equal(STYLES.filter((s) => s.defaultMode === "oscuro").map((s) => s.id).join(), "noir");
});

test("catálogo: cada estilo pasa StyleSchema", () => {
  for (const s of STYLES) {
    const r = StyleSchema.safeParse(s);
    assert.ok(r.success, `${s.id}: ${r.success ? "" : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(" · ")}`);
  }
});

test("catálogo: familias reales de Google Fonts, mono monoespaciada y pesos disponibles", () => {
  for (const s of STYLES) {
    const display = googleFont(s.fonts.display);
    const body = googleFont(s.fonts.body);
    const mono = googleFont(s.fonts.mono);
    assert.ok(display, `${s.id}: «${s.fonts.display}» no está en Google Fonts`);
    assert.ok(body, `${s.id}: «${s.fonts.body}» no está en Google Fonts`);
    assert.ok(mono, `${s.id}: «${s.fonts.mono}» no está en Google Fonts`);
    // Nombre exacto (googleFont no distingue mayúsculas; el documento sí guarda la cadena tal cual).
    assert.equal(display.family, s.fonts.display);
    assert.equal(body.family, s.fonts.body);
    assert.equal(mono.family, s.fonts.mono);
    assert.equal(mono.category, "monospace", `${s.id}: «${s.fonts.mono}» no es monospace`);
    for (const k of ["display", "heading"] as const) {
      assert.ok(display.normalWeights.includes(s.type.weight[k]), `${s.id}: peso ${k} ${s.type.weight[k]} no existe en «${display.family}» (${display.normalWeights.join(", ")})`);
    }
    for (const k of ["body", "strong"] as const) {
      assert.ok(body.normalWeights.includes(s.type.weight[k]), `${s.id}: peso ${k} ${s.type.weight[k]} no existe en «${body.family}» (${body.normalWeights.join(", ")})`);
    }
  }
});

test("catálogo: contraste WCAG con los umbrales de la spec en Claro y Oscuro", () => {
  const rules: [StyleColor, StyleColor, number][] = [
    ["ink", "bg", 7], ["ink", "surface", 7], ["ink", "surface.alt", 7],
    ["muted", "bg", 4.5], ["muted", "surface", 4.5],
    ["accent.ink", "accent", 4.5], ["accent.2.ink", "accent.2", 4.5], ["ink", "accent.soft", 4.5],
    ["accent", "bg", 3],
  ];
  const fails: string[] = [];
  for (const s of STYLES) {
    for (const mode of ["claro", "oscuro"] as StyleMode[]) {
      const p = s.palette[mode];
      for (const [fg, bg, min] of rules) {
        const ratio = contrastRatio(p[fg], p[bg]);
        if (ratio < min) fails.push(`${s.id} · ${mode}: ${fg} ${p[fg]} sobre ${bg} ${p[bg]} = ${ratio.toFixed(2)} (< ${min})`);
      }
    }
  }
  assert.deepEqual(fails, []);
});

test("catálogo: cada $style.* de recipes y shadows existe en las variables del estilo", () => {
  for (const s of STYLES) {
    const vars = styleVariables(s);
    for (const [path, value] of strings({ recipes: s.recipes, shadows: s.shadows })) {
      for (const ref of value.match(/\$[a-z0-9.]+/gi) ?? []) {
        assert.ok(ref.startsWith("$style."), `${s.id}.${path}: «${ref}» no es una variable $style.*`);
        assert.ok(Object.hasOwn(vars, ref.slice(1)), `${s.id}.${path}: «${ref}» no existe en styleVariables`);
      }
    }
    assert.deepEqual(Object.keys(s.recipes).sort(), ["button", "buttonLabel", "card", "eyebrow", "heading", "image"]);
  }
});

test("catálogo: ninguna cadena con URLs (http, //, url(, data:)", () => {
  for (const s of STYLES) {
    for (const [path, value] of strings(s)) {
      assert.doesNotMatch(value, /http|\/\/|url\(|data:/i, `${s.id}.${path}: «${value}»`);
    }
  }
});

test("catálogo: cada etiqueta de STYLE_TAGS la usa al menos un estilo", () => {
  const counts = tagCounts();
  assert.deepEqual(counts.map((c) => c.tag), [...STYLE_TAGS]);
  for (const { tag, count } of counts) assert.ok(count >= 1, `nadie usa la etiqueta «${tag}»`);
});

test("listStyles: sin filtros, por etiqueta, por texto sin acentos ni mayúsculas, sin resultados y etiqueta inválida", () => {
  assert.equal(listStyles().length, 11);
  const dash = listStyles("dashboard").map((s) => s.id);
  assert.ok(dash.includes("dashboard"));
  for (const s of listStyles("dashboard")) assert.ok(s.tags.includes("dashboard"));
  assert.deepEqual(listStyles(undefined, "EDITORIÁL").map((s) => s.id).slice(0, 1), ["editorial"]);
  assert.ok(listStyles(undefined, "  revista  ").some((s) => s.id === "editorial"), "busca en description");
  assert.ok(listStyles(undefined, "tecnico").some((s) => s.id === "tecnico"), "busca en tags");
  assert.ok(listStyles(undefined, "técnico").some((s) => s.id === "tecnico"), "quita acentos de la consulta");
  assert.deepEqual(listStyles(undefined, "zzz"), []);
  assert.deepEqual(listStyles("oscuro", "editorial"), []);
  assert.throws(() => listStyles("nada"), { message: `etiqueta desconocida "nada"; disponibles: ${STYLE_TAGS.join(", ")}` });
  // El orden es siempre el del catálogo.
  const landing = listStyles("landing").map((s) => s.id);
  assert.deepEqual(landing, ORDER.filter((id) => landing.includes(id)));
});

test("styleById: exacto y sin prototipo", () => {
  assert.equal(styleById("noir")?.name, "Noir");
  assert.equal(styleById("constructor"), undefined);
  assert.equal(styleById("__proto__"), undefined);
  assert.equal(styleById("toString"), undefined);
  assert.equal(styleById("Noir"), undefined);
});

test("styleSummary y styleDetail: muestra de Claro, tokens con descripción y sin mutar el catálogo", () => {
  const ed = styleById("editorial") as JavStyle;
  const sum = styleSummary(ed);
  assert.deepEqual(Object.keys(sum).sort(), ["defaultMode", "description", "fonts", "id", "name", "swatch", "tags", "whenToUse"]);
  assert.deepEqual(sum.swatch, [ed.palette.claro.bg, ed.palette.claro.ink, ed.palette.claro.accent, ed.palette.claro["accent.2"]]);
  const vars = styleVariables(ed);
  const detail = styleDetail(ed, vars);
  assert.equal(detail.tokens["$style.bg"], "Fondo de página");
  assert.equal(detail.tokens["$style.font.display"], "Familia de títulos");
  assert.equal(detail.tokens["$style.id"], undefined);
  assert.equal(Object.keys(detail.tokens).length, Object.keys(vars).length - 1);
  assert.equal(detail.composition.length, ed.composition.length);
  detail.composition.push("x");
  assert.notEqual(detail.composition.length, ed.composition.length, "styleDetail devuelve una copia");
  // Noir lleva su color extra como token.
  const noir = styleById("noir") as JavStyle;
  assert.equal(styleDetail(noir, styleVariables(noir)).tokens["$style.glow"], "Color extra del estilo");
});

test("core/library/styles/** no importa el catálogo de Google Fonts", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".ts")) files.push(p);
    }
  };
  walk(STYLES_DIR);
  assert.ok(files.length >= 14);
  for (const f of files) assert.doesNotMatch(readFileSync(f, "utf8"), /googleFonts/, f);
});
