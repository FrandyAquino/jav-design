import type { JavDocument, JavNode, Padding, ThemeModes } from "../model/types.ts";
import { resolveValue } from "../render/resolve.ts";
import { BRAND_GUIDE_PREFIX } from "../library/brandStyle.ts";
import { aliasTarget } from "../model/themes.ts";
import { SPACING_SCALE, TOUCH_MIN } from "./designScale.ts";

export { SPACING_SCALE, TOUCH_MIN };

/**
 * Reglas de oficio de `auditDesign` (puras y deterministas): escala de espaciado, valores sueltos que ya son tokens,
 * radios, áreas táctiles, escala tipográfica y casi-alineaciones. Las cifras son las de la guía `ui-craft`.
 */

/** Valores fuera de la escala pero habituales (micro-ajustes): aviso informativo, no advertencia. */
export const SPACING_SOFT = [2, 6, 10, 20, 40] as const;
export const MOBILE_MAX_WIDTH = 480;
export const TYPE_LIMITS = { sizes: 6, weights: 3, families: 2 } as const;
export const RADIUS_DISTINCT_MAX = 4;
export const NEAR_ALIGN = { min: 1, max: 3 } as const;

const SCALE = new Set<number>(SPACING_SCALE);
const SOFT = new Set<number>(SPACING_SOFT);

/** `null` = en la escala (o token, o 0). */
export function spacingSeverity(value: number): "info" | "warning" | null {
  if (!Number.isFinite(value) || value <= 0 || SCALE.has(value)) return null;
  return SOFT.has(value) ? "info" : "warning";
}
export function nearestSpacing(value: number): number {
  return SPACING_SCALE.reduce((best, step) => (Math.abs(step - value) < Math.abs(best - value) ? step : best), SPACING_SCALE[0]);
}

/** Lados de `padding` como lista (literales numéricos o `$token`). */
export function paddingSides(padding: Padding | undefined): unknown[] {
  if (padding === undefined) return [];
  return Array.isArray(padding) ? [...padding] : [padding];
}
/** [arriba, derecha, abajo, izquierda] numéricos; `null` si algún lado no es un número tras resolver. */
export function paddingBox(doc: JavDocument, padding: Padding | undefined, modes: ThemeModes): [number, number, number, number] | null {
  const raw = paddingSides(padding).map((v) => resolveValue(doc, v, modes));
  if (raw.some((v) => typeof v !== "number" || !Number.isFinite(v))) return null;
  const n = raw as number[];
  if (n.length === 0) return [0, 0, 0, 0];
  if (n.length === 1) return [n[0], n[0], n[0], n[0]];
  if (n.length === 2) return [n[0], n[1], n[0], n[1]];
  return [n[0], n[1], n[2], n[3]];
}

const INTERACTIVE_NAME = /(?:^|[^\p{L}])(?:button|btn|bot[oó]n|link|enlace|tab|pestaña|icon[ -]?button|chip|toggle|switch|checkbox|cta)(?:$|[^\p{L}])/iu;
const hasPrototype = (node: JavNode) => Array.isArray(node.prototype) && node.prototype.length > 0;
/** ¿Parece un control tocable? Por enlaces de prototipo o por nombre; un texto suelto solo con enlaces de prototipo. */
export function looksInteractive(node: JavNode): boolean {
  if (hasPrototype(node)) return true;
  if (node.type === "text") return false;
  return typeof node.name === "string" && INTERACTIVE_NAME.test(node.name);
}
const CONTAINER_TYPES = new Set<JavNode["type"]>(["frame", "group", "instance"]);
/**
 * ¿Es la caja táctil de un control? Con enlaces de prototipo, sí. Por nombre, solo si no contiene otros controles:
 * «CTA section» o «Tab bar» con botones/pestañas dentro son contenedores y no deben silenciar a sus hijos.
 */
export function isTouchTarget(node: JavNode): boolean {
  if (hasPrototype(node)) return true;
  if (!looksInteractive(node)) return false;
  const inner = (node.children ?? []).filter((c) => c.visible !== false && looksInteractive(c));
  return !(inner.length >= 2 || inner.some((c) => CONTAINER_TYPES.has(c.type)));
}
/** Capas decorativas (no texto): un recorte suyo suele ser una sangría deliberada. */
const DECORATIVE = new Set<JavNode["type"]>(["rect", "ellipse", "image", "path", "polygon", "star"]);
export function isDecorative(node: JavNode): boolean { return DECORATIVE.has(node.type); }

const MONO = /mono|code|courier|consolas|menlo/i;
export function isMonoFamily(family: string): boolean { return MONO.test(family); }

/** Índice de tokens por valor en los modos predeterminados: colores (rgb) y números con pista de rol en el nombre. */
export interface TokenIndex {
  colors: Map<string, string>;
  radius: Map<number, string>;
  spacing: Map<number, string>;
  colorCount: number;
}
const RADIUS_HINT = /radius|radio|rounded|corner|esquina/i;
const SPACING_HINT = /space|spacing|gap|pad|espacio|margin|inset/i;

/** ¿Su valor depende del modo (eje con valores por modo, también a través de alias)? */
function themedVariable(doc: JavDocument, name: string): boolean {
  const seen = new Set<string>();
  const stack = [name];
  while (stack.length && seen.size < 16) {
    const current = stack.pop()!;
    if (seen.has(current) || !Object.hasOwn(doc.variables, current)) continue;
    seen.add(current);
    const variable = doc.variables[current]!;
    if (variable.axis && variable.values && Object.keys(variable.values).length) return true;
    const target = aliasTarget(variable.value);
    if (target !== null) stack.push(target);
  }
  return false;
}

export function tokenIndex(doc: JavDocument, modes: ThemeModes, rgbKey: (value: unknown) => string | null): TokenIndex {
  const index: TokenIndex = { colors: new Map(), radius: new Map(), spacing: new Map(), colorCount: 0 };
  for (const name of Object.keys(doc.variables).sort()) {
    if (name.startsWith(BRAND_GUIDE_PREFIX)) continue;
    const variable = doc.variables[name]!;
    const value = resolveValue(doc, `$${name}`, modes);
    if (variable.type === "color") {
      // Un token que cambia por modo no es sustituto de un literal fijo: coincidir en un modo es casualidad.
      if (themedVariable(doc, name)) continue;
      const key = rgbKey(value);
      if (!key) continue;
      index.colorCount++;
      if (!index.colors.has(key)) index.colors.set(key, name);
    } else if (variable.type === "number" && typeof value === "number" && Number.isFinite(value)) {
      if (RADIUS_HINT.test(name) && !index.radius.has(value)) index.radius.set(value, name);
      if (SPACING_HINT.test(name) && !index.spacing.has(value)) index.spacing.set(value, name);
    }
  }
  return index;
}

/** Caja fija del modelo (sin girar); `null` si no se conoce sin el DOM. */
export function fixedBox(node: JavNode): { x: number; y: number; w: number; h: number } | null {
  if ((node.rotation ?? 0) !== 0 || typeof node.width !== "number" || typeof node.height !== "number") return null;
  return { x: node.x ?? 0, y: node.y ?? 0, w: node.width, h: node.height };
}

/**
 * Rachas de bordes izquierdos casi iguales entre hermanos libres, con su deriva. La racha se mide contra su primer
 * borde (no contra el anterior): una escalera de 3 en 3 px no se encadena en un único grupo de deriva enorme.
 */
export function nearAlignedGroups(siblings: readonly JavNode[]): { ids: string[]; delta: number }[] {
  const lefts = siblings.flatMap((n) => {
    const box = fixedBox(n);
    return box ? [{ id: n.id, x: box.x }] : [];
  }).sort((a, b) => a.x - b.x);
  const groups: { ids: string[]; delta: number }[] = [];
  let run: typeof lefts = [];
  const flush = () => {
    const delta = run.length ? run.at(-1)!.x - run[0]!.x : 0;
    // Por debajo de 1 px es redondeo, no un error visible.
    if (delta >= NEAR_ALIGN.min) groups.push({ ids: run.map((r) => r.id), delta: Math.round(delta * 100) / 100 });
    run = [];
  };
  for (const item of lefts) {
    if (run.length && item.x - run[0]!.x > NEAR_ALIGN.max) flush();
    run.push(item);
  }
  flush();
  return groups;
}

/** Firma de radio comparable (número, lista o `$token`); los frames/rects sin radio cuentan como 0. */
export function radiusKey(node: JavNode): string | null {
  if (!(node.type === "frame" || node.type === "rect" || node.type === "image")) return null;
  const r = node.radius ?? 0;
  if (Array.isArray(r)) return r.every((v) => v === r[0]) ? String(r[0]) : r.join("/");
  return String(r);
}
