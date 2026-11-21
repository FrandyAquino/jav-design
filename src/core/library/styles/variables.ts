import { fitVariable, mergeKitThemes } from "../kitThemes.ts";
import { MODE_THEMES } from "../starter.ts";
import type { VariablesPatch } from "../../model/themes.ts";
import type { JavDocument, Variable } from "../../model/types.ts";
import { SPACES, STYLE_COLORS, STYLE_PREFIX, TYPE_SIZES, TYPE_WEIGHTS, type JavStyle, type StyleColor } from "./types.ts";

/**
 * Lógica pura de aplicar un estilo (spec 018, D3–D5): qué variables escribe y cómo encajan en el documento.
 * No importa `index.ts` (ni al revés): el servidor une catálogo y plan, y así esta lógica se prueba sin datos.
 */

const ID_VAR = `${STYLE_PREFIX}id`;

const COLOR_DESCRIPTIONS: Record<StyleColor, string> = {
  bg: "Fondo de página",
  surface: "Tarjetas y paneles",
  "surface.alt": "Bloques alternos y zonas hundidas",
  ink: "Texto principal",
  muted: "Texto secundario",
  line: "Bordes y divisores",
  accent: "Acento principal (botones, enlaces)",
  "accent.ink": "Texto sobre el acento",
  "accent.soft": "Fondo suave del acento",
  "accent.2": "Acento secundario (bloques, insignias)",
  "accent.2.ink": "Texto sobre el acento secundario",
  shadow: "Color de sombra",
};
const SIZE_DESCRIPTIONS: Record<(typeof TYPE_SIZES)[number], string> = {
  display: "Título de hero",
  h1: "Título de página",
  h2: "Título de sección",
  h3: "Subsección",
  h4: "Título de tarjeta",
  lg: "Cuerpo destacado",
  body: "Cuerpo",
  sm: "Texto secundario",
  eyebrow: "Antetítulos y etiquetas",
};
const WEIGHT_DESCRIPTIONS: Record<(typeof TYPE_WEIGHTS)[number], string> = {
  display: "Peso de display",
  heading: "Peso de títulos",
  body: "Peso de texto",
  strong: "Peso de énfasis",
};
const SPACE_DESCRIPTIONS: Record<(typeof SPACES)[number], string> = {
  xs: "Espacio mínimo",
  sm: "Espacio pequeño",
  md: "Espacio medio",
  lg: "Espacio grande",
  xl: "Espacio muy grande",
  section: "Separación entre secciones",
};

/** Máximo de avisos de variables sobrantes antes de resumir con «… y N más». */
const MAX_LEFTOVER_WARNINGS = 8;

const color = (claro: string, oscuro: string, description: string): Variable => ({
  type: "color",
  value: claro,
  description,
  axis: "modo",
  values: { oscuro },
});
const num = (value: number, description: string): Variable => ({ type: "number", value, description });
const str = (value: string, description: string): Variable => ({ type: "string", value, description });

/**
 * Variables que escribe un estilo, con los mismos nombres en todos (cambiar de estilo no obliga a tocar
 * nodos). Colores en el eje `modo` de MODE_THEMES: `value` = Claro y `values.oscuro` = Oscuro.
 */
export function styleVariables(style: JavStyle): Record<string, Variable> {
  const p = STYLE_PREFIX;
  const out: Record<string, Variable> = {};
  out[ID_VAR] = str(style.id, "Estilo aplicado (jav_apply_style)");
  for (const k of STYLE_COLORS) out[`${p}${k}`] = color(style.palette.claro[k], style.palette.oscuro[k], COLOR_DESCRIPTIONS[k]);
  for (const [k, c] of Object.entries(style.extraColors ?? {})) out[`${p}${k}`] = color(c.claro, c.oscuro, "Color extra del estilo");
  out[`${p}font.display`] = str(style.fonts.display, "Familia de títulos");
  out[`${p}font.body`] = str(style.fonts.body, "Familia de texto");
  out[`${p}font.mono`] = str(style.fonts.mono, "Familia monoespaciada (código, datos)");
  for (const k of TYPE_SIZES) out[`${p}text.size.${k}`] = num(style.type.size[k], SIZE_DESCRIPTIONS[k]);
  for (const k of TYPE_WEIGHTS) out[`${p}text.weight.${k}`] = num(style.type.weight[k], WEIGHT_DESCRIPTIONS[k]);
  out[`${p}text.leading.tight`] = num(style.type.leading.tight, "Interlineado de títulos");
  out[`${p}text.leading.normal`] = num(style.type.leading.normal, "Interlineado de texto");
  out[`${p}text.leading.relaxed`] = num(style.type.leading.relaxed, "Interlineado de lectura larga");
  out[`${p}text.tracking.display`] = num(style.type.tracking.display, "Espaciado de letras de títulos (px)");
  out[`${p}text.tracking.eyebrow`] = num(style.type.tracking.eyebrow, "Espaciado de letras de antetítulos (px)");
  out[`${p}radius.sm`] = num(style.radius.sm, "Radio pequeño (botones, campos)");
  out[`${p}radius.md`] = num(style.radius.md, "Radio medio (tarjetas)");
  out[`${p}radius.lg`] = num(style.radius.lg, "Radio grande (bloques, imágenes)");
  for (const k of SPACES) out[`${p}space.${k}`] = num(style.space[k], SPACE_DESCRIPTIONS[k]);
  out[`${p}width.content`] = num(style.contentWidth, "Ancho máximo del contenido");
  out[`${p}border.width`] = num(style.borderWidth, "Grosor de borde");
  return out;
}

/** Valor de `style.id` si es texto; si no hay o no es texto, `null` (ningún estilo aplicado). */
export function appliedStyleId(doc: JavDocument): string | null {
  const vars = doc.variables ?? {};
  if (!Object.hasOwn(vars, ID_VAR)) return null;
  const value = vars[ID_VAR].value;
  return typeof value === "string" ? value : null;
}

/** `style.id` es dato del usuario: antes de interpolarlo en un mensaje, una sola línea y como mucho 64 caracteres. */
const oneLine = (value: string) => value.replace(/[\r\n\u2028\u2029]+/g, " ").slice(0, 64);

export interface StyleApplyPlan {
  /** `{ variables, themes? }` para applyVariablesPatch. */
  patch: VariablesPatch;
  added: string[];
  replaced: string[];
  skipped: string[];
  /** Ids de eje añadidos o ampliados ("modo"). */
  addedThemes: string[];
  /** Valor de style.id antes de aplicar. */
  previous: string | null;
  warnings: string[];
  /** true = no hay nada que escribir (no se hace commit). */
  unchanged: boolean;
}

export interface StyleApplyOptions {
  overwrite?: boolean;
  /** Nombre legible de un id del catálogo; `undefined` si no está (se muestra el valor crudo). */
  previousName?: (id: string) => string | undefined;
}

/**
 * Plan de aplicar `style` sobre `doc` sin mutarlo. Lanza si el documento ya usa otro estilo y no hay
 * `overwrite`: mezclar dos estilos sin querer da un documento incoherente (D5).
 */
export function planStyleApply(doc: JavDocument, style: JavStyle, opts: StyleApplyOptions = {}): StyleApplyPlan {
  const overwrite = opts.overwrite === true;
  const current = doc.variables ?? {};
  const previous = appliedStyleId(doc);
  if (previous !== null && previous !== style.id && !overwrite) {
    const name = oneLine(opts.previousName?.(previous) ?? previous);
    throw new Error(
      `el documento ya usa el estilo «${name}» (variable style.id); pasa overwrite: true para cambiarlo por «${style.name}» (se reescriben las variables style.*)`,
    );
  }

  const wanted = styleVariables(style);
  const added: string[] = [];
  const replaced: string[] = [];
  const skipped: string[] = [];
  const pending: [string, Variable][] = [];
  for (const [name, v] of Object.entries(wanted)) {
    const exists = Object.hasOwn(current, name);
    if (exists && !overwrite) {
      skipped.push(name);
      continue;
    }
    (exists ? replaced : added).push(name);
    pending.push([name, v]);
  }

  if (pending.length === 0) {
    return { patch: {}, added, replaced, skipped, addedThemes: [], previous, warnings: [], unchanged: true };
  }

  // Mismo encaje de ejes que importKit: añade o amplía «Modo» si cabe y, si no, los colores quedan en Claro.
  const { themes, axes, warnings } = mergeKitThemes(doc.themes ?? [], MODE_THEMES);
  if (style.defaultMode === "oscuro" && !axes.has("modo")) {
    warnings.push(`«${style.name}» prefiere el modo Oscuro, pero el documento no tiene el eje «Modo»: las variables usan los valores de Claro`);
  }
  const variables: Record<string, Variable> = {};
  for (const [name, v] of pending) variables[name] = fitVariable(v, MODE_THEMES, axes);

  if (overwrite) {
    // No se borran (D5): un nodo que las use se quedaría con color de falta. Se avisa y decide la persona.
    const leftovers = Object.keys(current).filter((name) => name.startsWith(STYLE_PREFIX) && !Object.hasOwn(wanted, name));
    for (const name of leftovers.slice(0, MAX_LEFTOVER_WARNINGS)) {
      warnings.push(`«${name}» es del estilo anterior y «${style.name}» no la usa: se deja como está`);
    }
    if (leftovers.length > MAX_LEFTOVER_WARNINGS) warnings.push(`… y ${leftovers.length - MAX_LEFTOVER_WARNINGS} más`);
  }

  const addedThemes = Object.keys(themes);
  return {
    patch: { variables, ...(addedThemes.length ? { themes } : {}) },
    added,
    replaced,
    skipped,
    addedThemes,
    previous,
    warnings,
    unchanged: false,
  };
}
