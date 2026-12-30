import type { JavDocument, JavNode } from './types.ts';
import { RESPONSIVE_WIDTHS, type ResponsiveProfile } from './responsiveProps.ts';
import { resolveResponsiveTree } from './responsive.ts';
import { expandInstance, resolveNumber } from '../render/resolve.ts';
import { safeFont } from '../render/style.ts';
import { applyTheme, defaultModes } from '../render/theme.ts';
import { compactFill, paintsOf } from './paints.ts';
import type { ThemeModes } from './types.ts';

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
  /** Textos cuyo contraste se evalúa por vista (cada uno recorre antepasados y hermanas). */
  maxContrastSamples: 200,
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
  /** Árbol efímero ya expandido (instancias incluidas) y sin recursos que haría falta pedir. */
  root: JavNode;
  /** Familias que no estaban cargadas: se pintan con la reserva para no pedir archivos de fuente. */
  fontFallbacks: string[];
  /** Imágenes no `data:` que se omiten para no hacer peticiones nuevas. */
  imagesOmitted: number;
  imageBacked: string[];
  unevaluated: GatedRoot['unevaluated'];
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
export function cellRoot(doc: JavDocument, source: JavNode, cell: CompareCell, fontUsable: FontUsable = () => true): CellRoot {
  const responsive = source.responsive?.enabled === true;
  // Primero el recuento acotado (mismas expansiones que pinta NodeView); solo después se expande de verdad.
  const { nodes, pinnedTheme } = countExpanded(doc, source, cell.mode?.axisId);
  if (nodes > COMPARE_LIMITS.maxNodes) throw new Error(`La raíz tiene más de ${COMPARE_LIMITS.maxNodes} capas al expandir sus instancias; la comparación no la monta.`);
  // La fija se expande sin perfil: conserva su geometría diseñada.
  const resolved = resolveResponsiveTree(doc, source, cell.width, responsive);
  const theme = cell.mode ? { ...resolved.theme, [cell.mode.axisId]: cell.mode.modeId } : resolved.theme;
  const gated = gateResources(doc, { ...resolved, x: 0, y: 0, ...(theme ? { theme } : {}) }, fontUsable);
  const designedWidth = !responsive && typeof source.width === 'number' ? source.width : null;
  return { ...gated, responsive, designedWidth, viewportClip: designedWidth === null ? 0 : Math.max(0, designedWidth - cell.width), nodes, pinnedTheme: pinnedTheme.slice(0, 8) };
}

export const FALLBACK_FONT = 'Jav Reserva';
/**
 * ¿Se pinta ya este texto con esta fuente CSS completa (estilo, peso y la cadena entera de familias, reservas web
 * incluidas) sin descargar nada? Lo decide el editor con `document.fonts.check`, que no carga caras.
 */
export type FontUsable = (font: string, text: string) => boolean;

/** Cadenas exactas que emite el renderer por superficie (style.ts, table.ts, vector.ts, chart.ts). */
const textChain = (family: string) => `"${family}", "Inter Variable", system-ui, sans-serif`;
const tableChain = (family: string) => `"${family}", sans-serif`;
const CHART_CHAIN = 'Inter, sans-serif';
const fontOf = (chain: string, weight: number, italic = false) => `${italic ? 'italic ' : ''}${weight} 16px ${chain}`;

/** Cadenas de un dato (tabla, gráfico) para saber qué rangos Unicode se pintarán; acotado. */
function stringsIn(value: unknown, out: string[] = [], budget = { left: 4000 }): string[] {
  if (budget.left <= 0) return out;
  if (typeof value === 'string') { out.push(value.slice(0, budget.left)); budget.left -= value.length; }
  else if (typeof value === 'number') out.push(String(value));
  else if (Array.isArray(value)) for (const item of value) stringsIn(item, out, budget);
  else if (value && typeof value === 'object') for (const item of Object.values(value)) stringsIn(item, out, budget);
  return out;
}

export type SurfaceKind = 'tabla' | 'gráfico' | 'texto en trazado';
export interface GatedRoot {
  root: JavNode;
  fontFallbacks: string[];
  imagesOmitted: number;
  /** Capas cuyo relleno o imagen se omitió: un texto encima o dentro no tiene fondo conocido. */
  imageBacked: string[];
  /** Superficies con texto cuyo contraste no se mide (se informan como no evaluables). */
  unevaluated: { id: string; name: string; kind: SurfaceKind }[];
}

/**
 * Copia sin peticiones. Cada superficie que pinta texto se comprueba con la fuente CSS exacta del renderer. Si haría
 * falta descargar algo, se prueba la misma cadena empezando por «Jav Reserva» (cara solo `local()`); si tampoco se
 * puede pintar ya, la vista no se monta. El gráfico fija Inter en su SVG y no admite reserva. Las imágenes y rellenos
 * de imagen que no sean `data:` se quitan y su capa queda marcada.
 */
export function gateResources(doc: JavDocument, root: JavNode, fontUsable: FontUsable): GatedRoot {
  const fallbacks = new Set<string>();
  const imageBacked: string[] = [];
  const unevaluated: GatedRoot['unevaluated'] = [];
  let imagesOmitted = 0;
  const inline = (src: unknown) => typeof src === 'string' && src.startsWith('data:image/');
  const refuse = (what: string) => { throw new Error(`${what} necesitaría descargar fuentes; esta vista no se compara.`); };
  /** `null` = se pinta tal cual; `FALLBACK_FONT` = con la reserva; si ninguna, se rechaza la vista. */
  const decide = (family: string, chain: (f: string) => string, uses: { weight: number; italic?: boolean }[], text: string, label: string) => {
    const ok = (f: string) => uses.every((use) => fontUsable(fontOf(chain(f), use.weight, use.italic), text || ' '));
    if (ok(family)) return null;
    if (ok(FALLBACK_FONT)) { fallbacks.add(family); return FALLBACK_FONT; }
    return refuse(`«${label}» (${family})`);
  };
  const visit = (node: JavNode, inherited: ThemeModes): JavNode => {
    // Lo oculto no se pinta ni pide recursos: se copia tal cual y no cuenta como reserva.
    if (node.visible === false) return node;
    const modes = applyTheme(doc, inherited, node.theme);
    const out: JavNode = { ...node };
    const label = node.name ?? node.id;
    if (node.type === 'text') {
      const weight = Math.round(resolveNumber(doc, node.fontWeight, 400, modes));
      const swap = decide(safeFont(doc, node.fontFamily, modes), textChain, [{ weight, italic: node.fontStyle === 'italic' }], node.text ?? '', label);
      if (swap) out.fontFamily = swap;
    }
    if (node.type === 'table') {
      // Celdas 400 y cabecera 600, sin cursiva: los estilos del nodo no llegan a la tabla.
      const uses = node.table?.header ? [{ weight: 400 }, { weight: 600 }] : [{ weight: 400 }];
      const swap = decide(safeFont(doc, node.fontFamily, modes), tableChain, uses, stringsIn(node.table).join(' '), label);
      if (swap) out.fontFamily = swap;
      unevaluated.push({ id: node.id, name: label, kind: 'tabla' });
    }
    if (node.pathText) {
      // El SVG del trazado solo fija la familia: peso y estilo normales.
      const swap = decide(safeFont(doc, node.pathText.font, modes), textChain, [{ weight: 400 }], node.pathText.text, label);
      if (swap) out.pathText = { ...node.pathText, font: swap };
      unevaluated.push({ id: node.id, name: label, kind: 'texto en trazado' });
    }
    if (node.chart) {
      if (!fontUsable(fontOf(CHART_CHAIN, 400), stringsIn(node.chart).join(' ') || ' ')) refuse(`El gráfico «${label}» (Inter)`);
      unevaluated.push({ id: node.id, name: label, kind: 'gráfico' });
    }
    let omitted = 0;
    if (node.type === 'image' && node.src !== undefined && !inline(node.src)) { omitted++; delete out.src; }
    if (node.fill !== undefined) {
      const paints = paintsOf(node.fill);
      const kept = paints.filter((paint) => paint.type !== 'image' || inline(paint.src));
      if (kept.length !== paints.length) { omitted += paints.length - kept.length; const fill = compactFill(kept); if (fill === null) delete out.fill; else Object.assign(out, { fill }); }
    }
    if (omitted) { imagesOmitted += omitted; imageBacked.push(node.id); }
    if (node.children) out.children = node.children.map((child) => visit(child, modes));
    return out;
  };
  const gated = visit(root, defaultModes(doc));
  return { root: gated, fontFallbacks: [...fallbacks].slice(0, 8), imagesOmitted, imageBacked, unevaluated: unevaluated.slice(0, 40) };
}

/**
 * Capas que se pintarán, expandiendo instancias con el expansor acotado de siempre (cadena sin ciclos y tope propio),
 * y se para en cuanto pasa del límite: el trabajo nunca supera `maxNodes` más una expansión.
 */
export function countExpanded(doc: JavDocument, root: JavNode, axisId?: string): { nodes: number; pinnedTheme: string[] } {
  const max = COMPARE_LIMITS.maxNodes;
  let nodes = 0;
  const pinnedTheme: string[] = [];
  const stack: { node: JavNode; top: boolean }[] = [{ node: root, top: true }];
  while (stack.length && nodes <= max) {
    const { node, top } = stack.pop()!;
    nodes++;
    if (!top && axisId && node.theme && Object.hasOwn(node.theme, axisId) && pinnedTheme.length < 8) pinnedTheme.push(node.name ?? node.id);
    const expanded = node.type === 'instance' ? expandInstance(doc, node) : null;
    // La raíz de la expansión es la propia instancia: solo se recorren sus hijos.
    for (const child of (expanded ?? node).children ?? []) stack.push({ node: child, top: false });
  }
  return { nodes, pinnedTheme };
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
  /** Composición que la cuenta no modela (opacidad, fusión, filtro, capa superpuesta): el resultado es no evaluable. */
  unsupported?: string;
}
export type ContrastFinding =
  | { kind: 'fail'; id: string; name: string; ratio: number; required: number }
  | { kind: 'unknown'; id: string; name: string; reason: string };

/** Contraste de un texto sobre la pila de fondos sólidos medida; sin fondo opaco o con imagen, no evaluable. */
export function evaluateContrast(sample: ContrastSample): ContrastFinding | null {
  if (sample.unsupported) return { kind: 'unknown', id: sample.id, name: sample.name, reason: sample.unsupported };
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
