import type { JavDocument, JavNode } from './types.ts';
import { RESPONSIVE_WIDTHS, type ResponsiveProfile } from './responsiveProps.ts';
import { resolveResponsiveTree } from './responsive.ts';
import { walk } from './tree.ts';

/**
 * Comparación de anchos × modos (U6): plan puro de las vistas de solo lectura y las cuentas de contraste y
 * desbordamiento. Nada de aquí escribe en el documento; las raíces que devuelve son copias efímeras.
 */
export const COMPARE_LIMITS = {
  /** Tres perfiles × dos modos. */
  maxCells: 6,
  maxModes: 2,
  /** Capas del árbol resuelto por vista; más, y no se monta. */
  maxNodes: 3000,
  /** Lado máximo de la miniatura (px) y alto CSS máximo que se rasteriza de una raíz. */
  thumbMaxSide: 480,
  maxRasterHeight: 4000,
  /** Tiempo por vista y de la comparación entera. */
  cellTimeoutMs: 8000,
  totalTimeoutMs: 45000,
  /** Elementos medidos por vista y hallazgos que se conservan por tipo. */
  maxMeasured: 4000,
  maxFindings: 40,
} as const;

export const COMPARE_PROFILES: readonly ResponsiveProfile[] = ['desktop', 'tablet', 'mobile'];
export const PROFILE_LABELS: Record<ResponsiveProfile, string> = { desktop: 'Desktop', tablet: 'Tablet', mobile: 'Móvil' };

export interface CompareMode { axisId: string; modeId: string; label: string }
export interface CompareCell {
  key: string;
  profile: ResponsiveProfile;
  /** Ancho de la vista (viewport) en px CSS. */
  width: number;
  mode: CompareMode | null;
}

/** Pares eje:modo del documento, en orden. Sin ejes, la lista está vacía y se compara con los modos actuales. */
export function compareModes(doc: Pick<JavDocument, 'themes'>): CompareMode[] {
  const axes = doc.themes ?? [];
  return axes.flatMap((axis) => axis.modes.map((mode) => ({ axisId: axis.id, modeId: mode.id, label: axes.length > 1 ? `${axis.name} · ${mode.name}` : mode.name })));
}

/** Por defecto, los dos primeros modos del primer eje (claro/oscuro en los kits). */
export function defaultCompareModes(doc: Pick<JavDocument, 'themes'>): CompareMode[] {
  const axis = doc.themes?.[0];
  return axis ? compareModes({ themes: [axis] }).slice(0, COMPARE_LIMITS.maxModes) : [];
}

export const modeKey = (mode: CompareMode | null) => (mode ? `${mode.axisId}:${mode.modeId}` : 'actual');

/** Matriz perfil × modo, como mucho seis vistas. Rechaza modos que el documento no declara. */
export function planComparison(doc: Pick<JavDocument, 'themes'>, modes: readonly CompareMode[]): CompareCell[] {
  if (modes.length > COMPARE_LIMITS.maxModes) throw new Error(`Elige como mucho ${COMPARE_LIMITS.maxModes} modos.`);
  const known = new Set(compareModes(doc).map(modeKey));
  for (const mode of modes) if (!known.has(modeKey(mode))) throw new Error('Ese modo ya no existe en el documento.');
  const list: (CompareMode | null)[] = modes.length ? [...modes] : [null];
  return COMPARE_PROFILES.flatMap((profile) => list.map((mode) => ({ key: `${profile}|${modeKey(mode)}`, profile, width: RESPONSIVE_WIDTHS[profile], mode })));
}

export interface CellRoot {
  root: JavNode;
  responsive: boolean;
  /** Ancho diseñado de una raíz fija (px) o `null` si no es numérico (se mide en el DOM). */
  designedWidth: number | null;
  /** Px de la raíz fija que quedan fuera del viewport según su geometría diseñada. */
  viewportClip: number;
  nodes: number;
  /** Capas con `theme` propio en el eje elegido: conservan su modo y no cambian con la comparación. */
  pinnedTheme: string[];
}

/**
 * Raíz efímera de una vista: la responsive se resuelve con el mismo resolver de siempre al ancho del perfil; la fija
 * conserva su geometría diseñada (nunca se redimensiona) y el recorte del viewport se informa aparte.
 */
export function cellRoot(doc: JavDocument, source: JavNode, cell: CompareCell): CellRoot {
  const responsive = source.responsive?.enabled === true;
  const resolved = responsive ? resolveResponsiveTree(doc, source, cell.width) : source;
  let nodes = 0;
  const pinnedTheme: string[] = [];
  walk([resolved], (node, parent) => {
    nodes++;
    if (parent && cell.mode && node.theme && Object.hasOwn(node.theme, cell.mode.axisId)) pinnedTheme.push(node.name ?? node.id);
  });
  if (nodes > COMPARE_LIMITS.maxNodes) throw new Error(`La raíz tiene ${nodes} capas; la comparación admite como mucho ${COMPARE_LIMITS.maxNodes}.`);
  const theme = cell.mode ? { ...resolved.theme, [cell.mode.axisId]: cell.mode.modeId } : resolved.theme;
  const root: JavNode = { ...resolved, x: 0, y: 0, ...(theme ? { theme } : {}) };
  const designedWidth = !responsive && typeof source.width === 'number' ? source.width : null;
  return { root, responsive, designedWidth, viewportClip: designedWidth === null ? 0 : Math.max(0, designedWidth - cell.width), nodes, pinnedTheme: pinnedTheme.slice(0, 8) };
}

// ── Contraste ──────────────────────────────────────────────────────────────

export type Rgba = { r: number; g: number; b: number; a: number };

/** `rgb(…)`/`rgba(…)` de `getComputedStyle` (con comas o espacios). Otros formatos (color(), oklch()) → `null`. */
export function parseCssColor(value: string): Rgba | null {
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(value.trim());
  if (!m) return value.trim() === 'transparent' ? { r: 0, g: 0, b: 0, a: 0 } : null;
  const alpha = m[4] === undefined ? 1 : m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
  const out = { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: alpha };
  return Object.values(out).every(Number.isFinite) ? out : null;
}

/** `top` sobre `bottom` (alfa de fuente sobre destino). */
export function composite(top: Rgba, bottom: Rgba): Rgba {
  const a = top.a + bottom.a * (1 - top.a);
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const mix = (t: number, b: number) => (t * top.a + b * bottom.a * (1 - top.a)) / a;
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a };
}

const channel = (v: number) => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
export const luminance = (c: Rgba) => 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);

export function contrastRatio(fg: Rgba, bg: Rgba): number {
  const [a, b] = [luminance(fg), luminance(bg)].sort((x, y) => y - x) as [number, number];
  return (a + 0.05) / (b + 0.05);
}

/** WCAG AA: 3:1 para texto grande (≥ 24 px, o ≥ 18,66 px en negrita), 4,5:1 para el resto. */
export const contrastThreshold = (fontSize: number, weight: number) => (fontSize >= 24 || (fontSize >= 18.66 && weight >= 700) ? 3 : 4.5);

export interface ContrastSample {
  id: string;
  name: string;
  color: string;
  fontSize: number;
  fontWeight: number;
  /** Fondos de abajo arriba (el más cercano al texto al final); `null` = imagen, degradado u otro no evaluable. */
  backgrounds: (string | null)[];
}
export type ContrastFinding =
  | { kind: 'fail'; id: string; name: string; ratio: number; required: number }
  | { kind: 'unknown'; id: string; name: string; reason: string };

/** Contraste de un texto sobre la pila de fondos sólidos medida; sin fondo opaco o con imagen, no evaluable. */
export function evaluateContrast(sample: ContrastSample): ContrastFinding | null {
  const fg = parseCssColor(sample.color);
  if (!fg) return { kind: 'unknown', id: sample.id, name: sample.name, reason: 'color de texto no evaluable' };
  let bg: Rgba = { r: 0, g: 0, b: 0, a: 0 };
  for (const layer of sample.backgrounds) {
    if (layer === null) return { kind: 'unknown', id: sample.id, name: sample.name, reason: 'fondo con imagen o degradado' };
    const c = parseCssColor(layer);
    if (!c) return { kind: 'unknown', id: sample.id, name: sample.name, reason: 'color de fondo no evaluable' };
    bg = composite(c, bg);
  }
  if (bg.a < 0.999) return { kind: 'unknown', id: sample.id, name: sample.name, reason: 'sin fondo opaco detrás' };
  const ratio = contrastRatio(composite(fg, bg), bg);
  const required = contrastThreshold(sample.fontSize, sample.fontWeight);
  return ratio + 1e-9 < required ? { kind: 'fail', id: sample.id, name: sample.name, ratio: Math.round(ratio * 100) / 100, required } : null;
}

// ── Desbordamiento ─────────────────────────────────────────────────────────

export interface MeasuredBox { id: string; name: string; left: number; right: number; textOverflow?: boolean }
export type OverflowFinding =
  | { kind: 'viewport'; px: number; source: 'diseño' | 'medido' }
  | { kind: 'outside'; id: string; name: string; px: number }
  | { kind: 'text'; id: string; name: string };

/**
 * Hallazgos horizontales: la raíz más ancha que el viewport, capas que salen de la raíz y textos que no caben en su
 * caja. Las cajas van en px CSS relativas al borde izquierdo de la raíz, de ancho `rootWidth`.
 */
export function classifyOverflow(rootWidth: number, viewport: number, boxes: readonly MeasuredBox[], designedClip = 0): OverflowFinding[] {
  const out: OverflowFinding[] = [];
  const measuredClip = Math.round(rootWidth - viewport);
  if (designedClip > 0) out.push({ kind: 'viewport', px: Math.round(designedClip), source: 'diseño' });
  else if (measuredClip > 1) out.push({ kind: 'viewport', px: measuredClip, source: 'medido' });
  for (const box of boxes) {
    const px = Math.round(Math.max(box.right - rootWidth, -box.left));
    if (px > 1) out.push({ kind: 'outside', id: box.id, name: box.name, px });
    else if (box.textOverflow) out.push({ kind: 'text', id: box.id, name: box.name });
  }
  return out.slice(0, COMPARE_LIMITS.maxFindings + 1);
}

/** Escala de la miniatura: lado máximo `thumbMaxSide`, nunca por encima de 1. */
export function thumbScale(width: number, height: number): number {
  const side = Math.max(width, Math.min(height, COMPARE_LIMITS.maxRasterHeight), 1);
  return Math.min(1, COMPARE_LIMITS.thumbMaxSide / side);
}
