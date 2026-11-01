import { z } from "zod";
import { reservedSegment, UpdatePropsSchema } from "../../model/schema.ts";
import { isSafeColor, isSafeFont, isSafeText } from "../../model/safe.ts";
import type { Shadow } from "../../model/types.ts";

/**
 * Contrato de los estilos predefinidos (spec 018). Solo tipos, constantes y esquema: los datos viven en
 * `data/<id>.ts` y la lógica de aplicarlos en `variables.ts`. Un estilo es código del repo, pero se valida
 * igual que la entrada de un agente porque sus valores acaban en variables del documento y en props de nodos.
 */

export const STYLE_PREFIX = "style.";
/** Ids de `MODE_THEMES` (eje «Modo» de los documentos nuevos): el primero es el valor base de cada color. */
export const STYLE_MODES = ["claro", "oscuro"] as const;
export type StyleMode = (typeof STYLE_MODES)[number];

/** Vocabulario cerrado de etiquetas (el MCP lo usa como enum). */
export const STYLE_TAGS = [
  "editorial", "tecnico", "docs", "landing", "marketing", "app", "dashboard", "datos", "b2b", "consumo",
  "portfolio", "ecommerce", "premium", "minimal", "atrevido", "ludico", "calido", "oscuro", "serif", "sans", "mono",
] as const;
export type StyleTag = (typeof STYLE_TAGS)[number];

export const STYLE_COLORS = ["bg", "surface", "surface.alt", "ink", "muted", "line", "accent", "accent.ink", "accent.soft", "accent.2", "accent.2.ink", "shadow"] as const;
export type StyleColor = (typeof STYLE_COLORS)[number];
export const TYPE_SIZES = ["display", "h1", "h2", "h3", "h4", "lg", "body", "sm", "eyebrow"] as const;
export type TypeSize = (typeof TYPE_SIZES)[number];
export const TYPE_WEIGHTS = ["display", "heading", "body", "strong"] as const;
export type TypeWeight = (typeof TYPE_WEIGHTS)[number];
export const SPACES = ["xs", "sm", "md", "lg", "xl", "section"] as const;
export type Space = (typeof SPACES)[number];
export const RECIPES = ["button", "buttonLabel", "card", "heading", "eyebrow", "image"] as const;
export type Recipe = (typeof RECIPES)[number];

/** Máximo de colores extra por estilo (D2): con los 45 fijos, un estilo escribe como mucho 53 variables. */
export const MAX_EXTRA_COLORS = 8;

/**
 * Primeros segmentos que ya usan las variables fijas de `styleVariables` (`style.font.body`, `style.radius.sm`…).
 * Un color extra con ese nombre pisaría una variable de otro tipo, así que se rechaza además de los de STYLE_COLORS.
 */
export const RESERVED_EXTRA_HEADS = ["id", "font", "text", "radius", "space", "width", "border"] as const;

export interface JavStyle {
  /** ^[a-z][a-z0-9-]{1,23}$; igual que el nombre del archivo en data/. */
  id: string;
  /** 1–32. */
  name: string;
  /** 1–200: qué es, en una frase. */
  description: string;
  /** 1–200. */
  whenToUse: string;
  /** 1–200. */
  avoidWhen: string;
  /** 3–6, sin repetir. */
  tags: StyleTag[];
  defaultMode: StyleMode;
  /** Nombres exactos de Google Fonts (se comprueban en la prueba del catálogo, no aquí). */
  fonts: { display: string; body: string; mono: string };
  /** Hex opaco #RRGGBB; solo `shadow` puede llevar alfa (#RRGGBBAA). */
  palette: Record<StyleMode, Record<StyleColor, string>>;
  /** Máx. 8; nombre ^[a-z][a-z0-9]*(\.[a-z0-9]+)?$, sin chocar con STYLE_COLORS ni con las variables fijas. Hex de 6 u 8 dígitos. */
  extraColors?: Record<string, Record<StyleMode, string>>;
  type: {
    /** px 8–160. Orden: display > h1 > h2 > h3 > h4 > body, h3 > lg ≥ body, body > sm ≥ eyebrow. */
    size: Record<TypeSize, number>;
    /** 100–900 en centenas. display/heading: pesos de fonts.display; body/strong: de fonts.body. */
    weight: Record<TypeWeight, number>;
    /** 0.8–2.2, tight < normal < relaxed. */
    leading: { tight: number; normal: number; relaxed: number };
    /** px, −6…6. */
    tracking: { display: number; eyebrow: number };
    eyebrowUppercase: boolean;
  };
  /** 0–64, sm ≤ md ≤ lg. */
  radius: { sm: number; md: number; lg: number };
  /** 0–240, estrictamente crecientes. */
  space: Record<Space, number>;
  /** 640–1600. */
  contentWidth: number;
  /** 0–4. */
  borderWidth: number;
  /** 1–3 capas cada una; color = "$style.shadow" u otra $style.*. */
  shadows: { sm: Shadow[]; md: Shadow[]; lg: Shadow[] };
  /** 4–8 reglas, cada una ≤ 160. */
  composition: string[];
  /** 2–6, ≤ 160. */
  avoid: string[];
  /** direction/treatment ≤ 240; ratios "3:2" (1–4); prompts 2–4, cada uno ≤ 240. */
  imagery: { direction: string; treatment: string; ratios: string[]; prompts: string[] };
  /** Props válidas para UpdatePropsSchema (las de `update`), sin `null`. */
  recipes: Record<Recipe, Record<string, unknown>>;
}

const ID = /^[a-z][a-z0-9-]{1,23}$/;
const HEX6 = /^#[0-9a-f]{6}$/i;
const HEX6_OR_8 = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;
const EXTRA_NAME = /^[a-z][a-z0-9]*(\.[a-z0-9]+)?$/;
const RATIO = /^[1-9]\d?:[1-9]\d?$/;
const STYLE_REF = /^\$style\.[a-z0-9.]+$/;

/** Texto del catálogo: no vacío, con tope y sin caracteres que rompan CSS o código (va a agentes y a variables). */
const text = (max: number) =>
  z
    .string()
    .min(1, "no puede estar vacío")
    .max(max, `máximo ${max} caracteres`)
    .refine(isSafeText, "texto inválido (sin { } < > ` \\ ;)");

/**
 * Hex opaco en todos los colores de texto y fondo: el contraste solo se puede medir sobre colores opacos
 * (con alfa dependería de lo que haya debajo). isSafeColor sobra con la regex, pero deja explícita la regla común.
 */
const hex = (re: RegExp, message: string) => z.string().regex(re, message).refine(isSafeColor, "color inválido");
const opaque = hex(HEX6, "usa un hex opaco #RRGGBB");
const withAlpha = hex(HEX6_OR_8, "usa un hex #RRGGBB o #RRGGBBAA");

const font = z
  .string()
  .refine((v) => !v.startsWith("$") && isSafeFont(v), "familia inválida: el nombre exacto de Google Fonts (letras, números, espacios, . _ -)");

const px = (min: number, max: number) => z.number().finite().min(min, `entre ${min} y ${max}`).max(max, `entre ${min} y ${max}`);
const weight = z.number().int().min(100, "entre 100 y 900").max(900, "entre 100 y 900").multipleOf(100, "usa centenas (100, 200… 900)");

const paletteMode = z.object(
  Object.fromEntries(STYLE_COLORS.map((k) => [k, k === "shadow" ? withAlpha : opaque])) as Record<StyleColor, typeof opaque>,
).strict();

/**
 * Sombra con las mismas reglas que una prop `shadow` de nodo (la valida UpdatePropsSchema abajo), pero
 * con el color obligatoriamente en `$style.*`: así cambia sola con el modo y con el estilo.
 */
const shadowLayer = z
  .object({
    x: z.number().finite(),
    y: z.number().finite(),
    blur: z.number().finite().min(0),
    spread: z.number().finite().optional(),
    color: z.string().regex(STYLE_REF, "el color de una sombra es una variable $style.* (p. ej. \"$style.shadow\")"),
    inset: z.boolean().optional(),
    visible: z.boolean().optional(),
  })
  .strict();
const shadowList = z
  .array(shadowLayer)
  .min(1, "entre 1 y 3 capas")
  .max(3, "entre 1 y 3 capas")
  .superRefine((list, ctx) => {
    const r = UpdatePropsSchema.safeParse({ shadow: list });
    if (!r.success) for (const i of r.error.issues) ctx.addIssue({ code: "custom", message: i.message, path: i.path.slice(1) });
  });

/** Recipe = props de `update` listas para copiar. Se valida con el mismo esquema que el lote, sin `null` (que borra). */
const recipe = z.record(z.string(), z.unknown()).superRefine((props, ctx) => {
  for (const [k, v] of Object.entries(props)) if (v === null) ctx.addIssue({ code: "custom", path: [k], message: "una recipe no borra props: quita la clave en vez de null" });
  const r = UpdatePropsSchema.safeParse(props);
  if (!r.success) for (const i of r.error.issues) ctx.addIssue({ code: "custom", message: i.message, path: [...i.path] });
});

const typeShape = z
  .object({
    size: z.record(z.enum(TYPE_SIZES), px(8, 160)),
    weight: z.record(z.enum(TYPE_WEIGHTS), weight),
    leading: z.object({ tight: px(0.8, 2.2), normal: px(0.8, 2.2), relaxed: px(0.8, 2.2) }).strict(),
    tracking: z.object({ display: px(-6, 6), eyebrow: px(-6, 6) }).strict(),
    eyebrowUppercase: z.boolean(),
  })
  .strict();

const BaseStyleSchema = z
  .object({
    id: z.string().regex(ID, "id inválido: minúsculas, números y guiones (2–24), empezando por letra"),
    name: text(32),
    description: text(200),
    whenToUse: text(200),
    avoidWhen: text(200),
    tags: z
      .array(z.enum(STYLE_TAGS, { error: `etiqueta desconocida; usa una de: ${STYLE_TAGS.join(", ")}` }))
      .min(3, "entre 3 y 6 etiquetas")
      .max(6, "entre 3 y 6 etiquetas")
      .refine((t) => new Set(t).size === t.length, "etiquetas repetidas"),
    defaultMode: z.enum(STYLE_MODES),
    fonts: z.object({ display: font, body: font, mono: font }).strict(),
    palette: z.object({ claro: paletteMode, oscuro: paletteMode }).strict(),
    // El nombre se valida en superRefine: zod resume una clave de registro inválida como «Invalid key in record».
    extraColors: z.record(z.string(), z.object({ claro: withAlpha, oscuro: withAlpha }).strict()).optional(),
    type: typeShape,
    radius: z.object({ sm: px(0, 64), md: px(0, 64), lg: px(0, 64) }).strict(),
    space: z.record(z.enum(SPACES), px(0, 240)),
    contentWidth: px(640, 1600),
    borderWidth: px(0, 4),
    shadows: z.object({ sm: shadowList, md: shadowList, lg: shadowList }).strict(),
    composition: z.array(text(160)).min(4, "entre 4 y 8 reglas").max(8, "entre 4 y 8 reglas"),
    avoid: z.array(text(160)).min(2, "entre 2 y 6 reglas").max(6, "entre 2 y 6 reglas"),
    imagery: z
      .object({
        direction: text(240),
        treatment: text(240),
        ratios: z.array(z.string().regex(RATIO, "proporción inválida: usa ancho:alto (3:2)")).min(1, "entre 1 y 4 proporciones").max(4, "entre 1 y 4 proporciones"),
        prompts: z.array(text(240)).min(2, "entre 2 y 4 prompts").max(4, "entre 2 y 4 prompts"),
      })
      .strict(),
    recipes: z.record(z.enum(RECIPES), recipe),
  })
  .strict();

type Ctx = z.RefinementCtx;

/** `a` op `b` en el orden de la lista; un mensaje por pareja que falla, con el id del estilo delante. */
function ordered<K extends string>(ctx: Ctx, where: string, values: Record<K, number>, pairs: [K, K, "<" | "<="][]) {
  for (const [a, b, op] of pairs) {
    const ok = op === "<" ? values[a] < values[b] : values[a] <= values[b];
    if (!ok) ctx.addIssue({ code: "custom", path: where.split(".").slice(1), message: `${where}: ${a} ${op === "<" ? "debe ser menor que" : "no puede ser mayor que"} ${b}` });
  }
}

/**
 * Esquema de un estilo. Las restricciones de orden (tamaños, espacios, radios, interlineados) y las de
 * colores extra van en superRefine porque comparan campos entre sí; sus mensajes empiezan por el id del
 * estilo para que la prueba del catálogo diga cuál falla.
 */
export const StyleSchema: z.ZodType<JavStyle> = BaseStyleSchema.superRefine((s, ctx) => {
  const id = s.id;
  const sz = s.type.size;
  // h4 ≥ lg no se exige (desviación de la spec): Dashboard usa h4 14 y lg 15, y lg es cuerpo, no título.
  ordered(ctx, `${id}.type.size`, sz, [
    ["h1", "display", "<"], ["h2", "h1", "<"], ["h3", "h2", "<"], ["h4", "h3", "<"], ["body", "h4", "<"],
    ["lg", "h3", "<"], ["body", "lg", "<="], ["sm", "body", "<"], ["eyebrow", "sm", "<="],
  ]);
  ordered(ctx, `${id}.type.leading`, s.type.leading, [["tight", "normal", "<"], ["normal", "relaxed", "<"]]);
  ordered(ctx, `${id}.radius`, s.radius, [["sm", "md", "<="], ["md", "lg", "<="]]);
  ordered(ctx, `${id}.space`, s.space, SPACES.slice(1).map((k, i) => [SPACES[i], k, "<"] as [Space, Space, "<"]));

  const extras = Object.keys(s.extraColors ?? {});
  if (extras.length > MAX_EXTRA_COLORS) {
    ctx.addIssue({ code: "custom", path: ["extraColors"], message: `${id}.extraColors: máximo ${MAX_EXTRA_COLORS} colores` });
  }
  for (const name of extras) {
    const head = name.split(".")[0];
    // reservedSegment: «constructor» o «prototype» pasan la regex pero no pueden ser nombre de variable.
    if (!EXTRA_NAME.test(name) || reservedSegment(name) !== undefined) {
      ctx.addIssue({ code: "custom", path: ["extraColors", name], message: `${id}.extraColors: nombre de color extra inválido «${name}»: minúsculas y números, con un punto como mucho (chart.1)` });
    } else if ((STYLE_COLORS as readonly string[]).includes(name) || (RESERVED_EXTRA_HEADS as readonly string[]).includes(head)) {
      ctx.addIssue({ code: "custom", path: ["extraColors", name], message: `${id}.extraColors: «${name}» choca con una variable fija del estilo` });
    }
  }
});
