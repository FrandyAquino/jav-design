import type { Variable } from "../../model/types.ts";
import { BENTO } from "./data/bento.ts";
import { BRUTALISTA } from "./data/brutalista.ts";
import { CORPORATIVO } from "./data/corporativo.ts";
import { DASHBOARD } from "./data/dashboard.ts";
import { EDITORIAL } from "./data/editorial.ts";
import { LUDICO } from "./data/ludico.ts";
import { LUJO } from "./data/lujo.ts";
import { MINIMAL } from "./data/minimal.ts";
import { NOIR } from "./data/noir.ts";
import { ORGANICO } from "./data/organico.ts";
import { TECNICO } from "./data/tecnico.ts";
import { STYLE_PREFIX, STYLE_TAGS, type JavStyle, type StyleMode, type StyleTag } from "./types.ts";

/**
 * Catálogo de estilos predefinidos (spec 018). Solo datos y búsqueda: no importa `variables.ts` (el servidor
 * une catálogo y plan) ni el catálogo de Google Fonts (las familias se comprueban en las pruebas).
 */

/** Orden fijo del catálogo: el de la tabla de copy de la spec (también el del mensaje de estilo desconocido). */
export const STYLES: readonly JavStyle[] = [EDITORIAL, TECNICO, BENTO, DASHBOARD, CORPORATIVO, MINIMAL, BRUTALISTA, NOIR, LUJO, LUDICO, ORGANICO];

export const STYLE_IDS: readonly string[] = STYLES.map((s) => s.id);

const BY_ID: Record<string, JavStyle> = Object.fromEntries(STYLES.map((s) => [s.id, s]));

/** Estilo por id exacto; `Object.hasOwn` para que "constructor" o "__proto__" no lleguen al prototipo. */
export function styleById(id: string): JavStyle | undefined {
  return Object.hasOwn(BY_ID, id) ? BY_ID[id] : undefined;
}

export const unknownStyleMessage = (id: string) => `estilo desconocido "${id.slice(0, 64)}"; disponibles: ${STYLE_IDS.join(", ")}`;
export const unknownTagMessage = (tag: string) => `etiqueta desconocida "${tag.slice(0, 64)}"; disponibles: ${STYLE_TAGS.join(", ")}`;

export const isStyleTag = (tag: string): tag is StyleTag => (STYLE_TAGS as readonly string[]).includes(tag);

/** Tope de la búsqueda por texto (igual que el `max(64)` del MCP). */
export const MAX_STYLE_QUERY = 64;

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/**
 * Estilos que cumplen el filtro, en el orden del catálogo. `tag` debe ser de STYLE_TAGS (si no, lanza con el
 * copy de la spec); `query` se recorta a 64 y se busca sin mayúsculas ni acentos en nombre, descripción,
 * uso y etiquetas.
 */
export function listStyles(tag?: string, query?: string): JavStyle[] {
  if (tag !== undefined && !isStyleTag(tag)) throw new Error(unknownTagMessage(tag));
  const q = query === undefined ? "" : fold(query.slice(0, MAX_STYLE_QUERY));
  return STYLES.filter((s) => {
    if (tag !== undefined && !s.tags.includes(tag)) return false;
    if (!q) return true;
    return [s.name, s.description, s.whenToUse, ...s.tags].some((t) => fold(t).includes(q));
  });
}

/** Cuántos estilos del catálogo usan cada etiqueta, en el orden de STYLE_TAGS. */
export function tagCounts(): { tag: StyleTag; count: number }[] {
  return STYLE_TAGS.map((tag) => ({ tag, count: STYLES.filter((s) => s.tags.includes(tag)).length }));
}

export interface StyleSummary {
  id: string;
  name: string;
  description: string;
  whenToUse: string;
  tags: StyleTag[];
  defaultMode: StyleMode;
  fonts: JavStyle["fonts"];
  /** Claro: [bg, ink, accent, accent.2]. */
  swatch: [string, string, string, string];
}

export function styleSummary(s: JavStyle): StyleSummary {
  const p = s.palette.claro;
  return {
    id: s.id,
    name: s.name,
    description: s.description,
    whenToUse: s.whenToUse,
    tags: [...s.tags],
    defaultMode: s.defaultMode,
    fonts: { ...s.fonts },
    swatch: [p.bg, p.ink, p.accent, p["accent.2"]],
  };
}

export interface StyleDetail extends JavStyle {
  /** `{ "$style.bg": "Fondo de página", … }`: qué referencias puede usar el agente en los nodos. */
  tokens: Record<string, string>;
}

/**
 * El estilo entero más `tokens`. Las descripciones salen de las variables que escribe el estilo
 * (`styleVariables`, que pasa el servidor) para no duplicarlas aquí; `style.id` no es un token de nodo.
 */
export function styleDetail(s: JavStyle, variables: Record<string, Variable>): StyleDetail {
  const tokens: Record<string, string> = {};
  for (const [name, v] of Object.entries(variables)) {
    if (name === `${STYLE_PREFIX}id`) continue;
    tokens[`$${name}`] = v.description ?? "";
  }
  return { ...structuredClone(s), tokens };
}
