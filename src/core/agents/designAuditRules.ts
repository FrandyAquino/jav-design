import type { JavDocument, JavNode, Padding, ThemeModes } from "../model/types.ts";
import { resolveValue } from "../render/resolve.ts";
import { BRAND_GUIDE_PREFIX } from "../library/brandStyle.ts";
import { aliasTarget } from "../model/themes.ts";
import { overflowOf } from "../model/overflow.ts";
import { paintsOf, shadowsOf, strokesOf } from "../model/paints.ts";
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

/** Por encima de este valor la escala es gruesa (64/96/128): un múltiplo de 8 sigue la rejilla 4/8 de la guía. */
const COARSE_FROM = 48;

function baseSeverity(value: number): "info" | "warning" | null {
  if (!Number.isFinite(value) || value <= 0 || SCALE.has(value)) return null;
  // Por debajo del primer paso (4) no hay ritmo de layout: 1 o 3 px son ajustes ópticos de controles (pista de un
  // switch, segmentos), como el 2 de SOFT. Se informan sin advertir (eval-design: Switch y Tabs de los kits).
  if (value < SPACING_SCALE[0]) return "info";
  // 56/72/80 están en la rejilla de 8 aunque no sean un paso canónico; la guía pide «escala 4/8» (bloques de Arc).
  if (value > COARSE_FROM && value % 8 === 0) return "info";
  return SOFT.has(value) ? "info" : "warning";
}

/**
 * `null` = en la escala (o token, o 0). `inset`: grosor de un trazo interior uniforme del frame; el ojo mide el
 * padding desde la línea visible, así que 5 px con trazo de 1 px se percibe como 4 (controles con borde de Arc).
 */
export function spacingSeverity(value: number, inset = 0): "info" | "warning" | null {
  const own = baseSeverity(value);
  if (!own || !(inset > 0) || value - inset <= 0) return own;
  const seen = SCALE.has(value - inset) ? null : baseSeverity(value - inset);
  return seen === null ? null : seen === "info" || own === "info" ? "info" : "warning";
}

/** Grosor del trazo interior, uniforme y visible de un nodo (0 si no hay o depende de un token/lado). */
export function strokeInset(node: JavNode): number {
  const strokes = strokesOf(node.stroke).filter((s) => s.visible !== false);
  if (strokes.length !== 1) return 0;
  const s = strokes[0]! as { width?: unknown; align?: unknown; sides?: unknown };
  return (s.align ?? "inside") === "inside" && s.sides === undefined && typeof s.width === "number" && s.width > 0 ? s.width : 0;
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
/**
 * Capas decorativas (no texto): un recorte suyo suele ser una sangría deliberada. Un frame sin hijos visibles es una
 * forma pintada más (manchas, brillos y paneles de ImageReveal/SemanticZoom en los kits de Arc).
 */
const DECORATIVE = new Set<JavNode["type"]>(["rect", "ellipse", "image", "path", "polygon", "star"]);
export function isDecorative(node: JavNode): boolean {
  if (DECORATIVE.has(node.type)) return true;
  return node.type === "frame" && !node.code && !(node.children ?? []).some((c) => c.visible !== false);
}

/**
 * Texto de glifo (iniciales de avatar, teclas como «⌘K», flechas, contadores): ≤ 3 caracteres sin espacios. Se lee
 * como un símbolo, no como texto corrido; el aviso de texto pequeño pasa a informativo (avatares y kbd de los kits).
 */
export function isGlyphLabel(text: string): boolean {
  const chars = [...text.trim()];
  return chars.length > 0 && chars.length <= 3 && !chars.some((c) => /\s/.test(c));
}

const KEYCAP_NAME = /^(?:kbd|tecla|key|keycap)$/i;
/**
 * Rótulo compacto de ≥ 10 px: mayúsculas con tracking positivo (antetítulos y cabeceras de tabla, token xs de Pulso)
 * o el texto de una tecla (frame «Kbd»/«Tecla», como «Intro» o «Esc»). La versal espaciada se lee por su altura de
 * mayúscula y una tecla es un símbolo; el aviso de texto pequeño pasa a informativo. El texto corrido sigue advirtiendo.
 */
export function isCompactLabel(node: JavNode, parent: JavNode | null, size: number, tracking: number): boolean {
  if (node.type !== "text" || size < 10) return false;
  if (node.textTransform === "uppercase" && tracking > 0) return true;
  return !!parent?.name && KEYCAP_NAME.test(parent.name.trim()) && [...(node.text ?? "").trim()].length <= 12;
}

/** ¿El radio se ve? Hace falta pintura (relleno, trazo, sombra, imagen) o un recorte de hijos. */
export function radiusVisible(node: JavNode): boolean {
  return node.type === "image" || paintsOf(node.fill).some((p) => p.visible !== false) ||
    strokesOf(node.stroke).some((s) => s.visible !== false) || shadowsOf(node.shadow).some((s) => s.visible !== false) ||
    (overflowOf(node) === "hidden" && (node.children?.length ?? 0) > 0);
}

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
/** Marcadores (puntos de una gráfica, indicadores): su x es un dato, no el borde de una columna. */
const MARKER_MAX = 12;
const overlaps = (a: { x: number; y: number; w: number; h: number }, b: typeof a) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

export function nearAlignedGroups(siblings: readonly JavNode[]): { ids: string[]; delta: number }[] {
  const lefts = siblings.flatMap((n) => {
    const box = fixedBox(n);
    return box && (box.w > MARKER_MAX || box.h > MARKER_MAX) ? [{ id: n.id, x: box.x, box }] : [];
  }).sort((a, b) => a.x - b.x);
  const groups: { ids: string[]; delta: number }[] = [];
  let run: typeof lefts = [];
  const flush = () => {
    // Capas superpuestas (insignia sobre un avatar, pista/relleno/tirador de un slider) se colocan una respecto de
    // otra, no en columna: solo cuentan las que no pisan a otra de la racha.
    run = run.filter((r) => !run.some((o) => o !== r && overlaps(r.box, o.box)));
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

/**
 * Firma de radio comparable de una capa cuyo radio se ve (`radiusVisible`); los frames/rects sin radio cuentan como
 * 0. Los tokens se resuelven (`$arc.radius.pill` y 999 son el mismo radio) y una lista de esquinas se compara con
 * sus reflejos: las dos mitades de un control partido (10/0/0/10 y 0/10/10/0) tienen la misma forma. Con caja fija,
 * un radio ≥ la mitad del lado menor es «pill»: el render lo recorta igual, 999 y 9999 se ven idénticos.
 */
export function radiusKey(doc: JavDocument, node: JavNode, modes: ThemeModes): string | null {
  if (!(node.type === "frame" || node.type === "rect" || node.type === "image") || !radiusVisible(node)) return null;
  const half = typeof node.width === "number" && typeof node.height === "number" ? Math.min(node.width, node.height) / 2 : Infinity;
  const value = (v: unknown) => {
    const r = resolveValue(doc, v, modes);
    return typeof r !== "number" ? String(v) : r > 0 && r >= half ? "pill" : String(r);
  };
  const r = node.radius ?? 0;
  if (!Array.isArray(r)) return value(r);
  const [tl, tr, br, bl] = [0, 1, 2, 3].map((i) => value(r[i] ?? r[0]));
  if (tl === tr && tr === br && br === bl) return tl!;
  return [[tl, tr, br, bl], [tr, tl, bl, br], [bl, br, tr, tl], [br, bl, tl, tr]].map((c) => c.join("/")).sort()[0]!;
}

/** Con más hermanos fuera de flujo, las superposiciones se dan por inciertas: mantiene acotado el análisis. */
export const MAX_OVERLAP_SIBLINGS = 200;

/**
 * Extensión en cada eje: un tamaño hug/fill deja el final abierto (∞) pero el inicio se conoce, así que dos raíces
 * separadas en X no se tocan aunque una crezca en alto. Las sombras exteriores amplían la caja de quien la proyecta.
 */
function extent(node: JavNode, withShadow: boolean): [[number, number], [number, number]] | null {
  if ((node.rotation ?? 0) !== 0) return null;
  const x = node.x ?? 0, y = node.y ?? 0;
  let grow = 0;
  if (withShadow) for (const s of shadowsOf(node.shadow)) {
    if (s.visible === false || s.inset) continue;
    grow = Math.max(grow, Math.abs(s.x) + Math.abs(s.y) + Math.max(0, s.blur) + Math.max(0, s.spread ?? 0));
  }
  if (!Number.isFinite(grow)) return null;
  const end = (start: number, size: JavNode["width"]) => typeof size === "number" ? start + size : Infinity;
  return [[x - grow, end(x, node.width) + grow], [y - grow, end(y, node.height) + grow]];
}
export function overlappingSibling(node: JavNode, visible: JavNode[], flowSeparated: boolean): boolean {
  if (visible.length <= 1 || flowSeparated) return false;
  if (visible.length > MAX_OVERLAP_SIBLINGS) return true;
  const own = extent(node, false);
  return visible.some((peer) => {
    if (peer === node) return false;
    const other = extent(peer, true);
    if (!own || !other) return true;
    return own[0][0] < other[0][1] && own[0][1] > other[0][0] && own[1][0] < other[1][1] && own[1][1] > other[1][0];
  });
}
