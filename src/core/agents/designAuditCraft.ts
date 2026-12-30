import { colorUses } from "../model/paints.ts";
import { overflowOf } from "../model/overflow.ts";
import { oneLine } from "../model/text.ts";
import type { JavDocument, JavNode, ThemeModes } from "../model/types.ts";
import { resolveNumber, resolveValue } from "../render/resolve.ts";
import { textFitWarnings } from "./designVariants.ts";
import { typeScaleText } from "./designScale.ts";
import {
  isMonoFamily, nearestSpacing, paddingBox, paddingSides, RADIUS_DISTINCT_MAX, spacingSeverity, SPACING_SCALE, strokeInset, TYPE_LIMITS, type TokenIndex,
} from "./designAuditRules.ts";
import type { AuditFinding } from "./designAudit.ts";

/**
 * Pasadas de oficio de `auditDesign` que agregan por documento o por raíz: desborde de auto layout, estadísticas
 * tipográficas y de radios por raíz y valores sueltos (espaciado, radio y color) frente a los tokens. Puras.
 */

export type Finding = Omit<AuditFinding, "id">;
const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => { const list = map.get(key); if (!list) map.set(key, [value]); else if (!list.includes(value)) list.push(value); };
const isToken = (value: unknown) => typeof value === "string" && value.startsWith("$");
const MAX_LOOSE_COLORS = 128;
const SCALE_SET = new Set<number>(SPACING_SCALE);

/** Hijos de un auto layout de tamaño fijo que no caben en el eje principal: suma de cajas + gaps + padding. */
export function autoLayoutOverflow(doc: JavDocument, node: JavNode, children: readonly JavNode[], modes: ThemeModes): Finding | null {
  if (node.layout !== "horizontal" && node.layout !== "vertical") return null;
  const horizontal = node.layout === "horizontal";
  // Con wrap, los hijos de una fila pasan a la línea siguiente: no desbordan el eje principal.
  if (horizontal && node.wrap === true) return null;
  const size = horizontal ? node.width : node.height;
  if (typeof size !== "number") return null;
  // Ocupan sitio todos los hijos en flujo, también los transparentes (opacity 0); los ocultos y absolutos, no.
  const flow = children.filter((c) => c.visible !== false && !c.absolute);
  if (flow.length === 0) return null;
  const sizes = flow.map((c) => (horizontal ? c.width : c.height));
  if (sizes.some((v) => typeof v !== "number") || flow.some((c) => c.rotation)) return null;
  const pad = paddingBox(doc, node.padding, modes);
  const gap = resolveNumber(doc, node.gap, 0, modes);
  if (!pad) return null;
  const content = (sizes as number[]).reduce((a, b) => a + b, 0) + Math.max(0, gap) * (flow.length - 1) + (horizontal ? pad[1] + pad[3] : pad[0] + pad[2]);
  const excess = Math.round(content - size);
  if (excess <= 1) return null;
  const clipped = overflowOf(node) === "hidden";
  if (overflowOf(node) !== "visible" && !clipped) return null; // con scroll es intencional
  return { kind: "clipped-content", severity: "warning", nodeIds: [node.id], value: excess,
    message: `Los hijos de este auto layout suman ${excess} px más que su ${horizontal ? "ancho" : "alto"} fijo (${size} px)${clipped ? " y el frame los recorta" : " y se salen del frame"}.`,
    suggestion: `Usa hug o fill, reduce gap/padding o el tamaño de los hijos; o añade scroll si debe desplazarse.` };
}

export interface RootStats { id: string; name: string; mobile: boolean; catalog: boolean; sizes: Map<number, string[]>; weights: Set<number>; families: Set<string>; radii: Map<string, string[]> }
export const newRootStats = (id: string, name: string, mobile: boolean, catalog = false): RootStats =>
  ({ id, name, mobile, catalog, sizes: new Map(), weights: new Set(), families: new Set(), radii: new Map() });
export function recordText(root: RootStats, id: string, size: number, weight: number, family: string): void {
  push(root.sizes, size, id); root.weights.add(weight); root.families.add(family);
}
export function recordRadius(root: RootStats, id: string, radius: string): void { push(root.radii, radius, id); }

/** Escala tipográfica, pesos, familias y radios por raíz; desborde de texto estimado de las capas auditadas. */
export function rootFindings(doc: JavDocument, roots: readonly RootStats[], activeTexts: ReadonlySet<string>, add: (f: Finding) => void): void {
  for (const root of roots) {
    if (root.catalog) { textOverflow(doc, root, activeTexts, add); continue; }
    const sizes = [...root.sizes.keys()].sort((a, b) => a - b);
    if (sizes.length > TYPE_LIMITS.sizes) add({ kind: "type-scale", severity: "warning", nodeIds: [root.id], value: sizes.length, message: `«${root.name}» usa ${sizes.length} tamaños de texto (${sizes.join(", ")} px); más de ${TYPE_LIMITS.sizes} diluye la jerarquía.`, suggestion: `Reduce a 4–${TYPE_LIMITS.sizes} pasos de la escala (${typeScaleText()}) con tokens de tipografía.` });
    if (root.weights.size > TYPE_LIMITS.weights) add({ kind: "type-scale", severity: "info", nodeIds: [root.id], value: root.weights.size, message: `«${root.name}» usa ${root.weights.size} pesos (${[...root.weights].sort((a, b) => a - b).join(", ")}).`, suggestion: `Limita a ${TYPE_LIMITS.weights} pesos (p. ej. 400, 500 y 600/700).` });
    const families = [...root.families].filter((f) => !isMonoFamily(f)).map((f) => oneLine(f, 40));
    if (families.length > TYPE_LIMITS.families) add({ kind: "type-scale", severity: "warning", nodeIds: [root.id], value: families.length, message: `«${root.name}» mezcla ${families.length} familias (${families.join(", ")}).`, suggestion: `Usa como mucho ${TYPE_LIMITS.families} familias (texto y titulares) además de una monoespaciada.` });
    if (root.radii.size > RADIUS_DISTINCT_MAX) add({ kind: "radius-inconsistency", severity: "info", nodeIds: [root.id], value: root.radii.size, message: `«${root.name}» usa ${root.radii.size} radios distintos (${[...root.radii.keys()].join(", ")}).`, suggestion: `Reduce a ${RADIUS_DISTINCT_MAX} o menos (p. ej. pequeño, medio, grande y píldora) con tokens de radio.` });
    textOverflow(doc, root, activeTexts, add);
  }
}

function textOverflow(doc: JavDocument, root: RootStats, activeTexts: ReadonlySet<string>, add: (f: Finding) => void): void {
  if (!activeTexts.size) return;
  try {
    for (const fit of textFitWarnings(doc, root.id)) {
      if (fit.status !== "possible-overflow" || !activeTexts.has(fit.nodeId)) continue;
      add({ kind: "text-overflow", severity: "warning", measurement: "estimated", nodeIds: [fit.nodeId], ...(fit.estimatedLines ? { value: fit.estimatedLines } : {}), message: `Posible texto desbordado en su caja fija (estimación: ~${fit.estimatedLines ?? "?"} líneas).`, suggestion: "Usa altura hug, amplía la caja o acorta el texto; confírmalo con jav_screenshot (es una estimación por caracteres)." });
    }
  } catch { /* raíz sin nodo localizable (no debería ocurrir): sin estimación */ }
}

/** Valores sueltos de espaciado, radio y color de capas concretas, agregados por valor o por token. */
export function createLiteralCollector(doc: JavDocument, tokens: TokenIndex, rgbKey: (value: unknown) => string | null) {
  const spacing = new Map<string, { value: number; severity: "info" | "warning"; ids: string[] }>();
  const literalTokens = new Map<string, string[]>();
  // La guía acepta «tokens o la escala»: un literal en la escala que coincide con un token de espaciado es informativo.
  const literalScaleTokens = new Map<string, string[]>();
  const literalColorTokens = new Map<string, string[]>();
  const looseColors = new Map<string, { value: string; ids: string[] }>();
  const collect = (node: JavNode, modes: ThemeModes) => {
    if (node.layout && node.layout !== "none") {
      const inset = strokeInset(node);
      for (const [i, value] of [node.gap, ...paddingSides(node.padding)].entries()) {
        if (typeof value !== "number") continue;
        const token = tokens.spacing.get(value);
        if (token) push(SCALE_SET.has(value) ? literalScaleTokens : literalTokens, `$${token}`, node.id);
        else {
          // El trazo solo compensa el padding (i > 0), nunca el gap entre hijos.
          const severity = spacingSeverity(value, i > 0 ? inset : 0);
          if (!severity) continue;
          const key = `${value}|${severity}`;
          const entry = spacing.get(key) ?? { value, severity, ids: [] };
          if (!entry.ids.includes(node.id)) entry.ids.push(node.id);
          spacing.set(key, entry);
        }
      }
    }
    const radii = Array.isArray(node.radius) ? node.radius : node.radius === undefined ? [] : [node.radius];
    // Un radio de media caja redondea del todo (mando de 12×12 con 6): es un círculo, no el rol del token que coincide.
    const side = typeof node.width === "number" && typeof node.height === "number" ? Math.min(node.width, node.height) : Infinity;
    for (const value of radii) if (typeof value === "number" && value > 0 && value * 2 < side) { const token = tokens.radius.get(value); if (token) push(literalTokens, `$${token}`, node.id); }
    for (const use of colorUses(node)) {
      if (isToken(use.value) || use.literal) continue;
      const key = rgbKey(resolveValue(doc, use.value, modes));
      if (!key) continue;
      const token = tokens.colors.get(key);
      if (token) push(literalColorTokens, `$${token}`, node.id);
      else if (tokens.colorCount >= 3) {
        const entry = looseColors.get(key) ?? { value: oneLine(use.value, 40), ids: [] };
        if (!entry.ids.includes(node.id)) entry.ids.push(node.id);
        if (looseColors.has(key) || looseColors.size < MAX_LOOSE_COLORS) looseColors.set(key, entry);
      }
    }
  };
  const report = (add: (f: Finding) => void) => {
    for (const { value, severity, ids: nodeIds } of [...spacing.values()].sort((a, b) => b.ids.length - a.ids.length)) {
      add({ kind: "spacing-off-scale", severity, nodeIds, value, message: `Espaciado de ${value} px (gap o padding) fuera de la escala en ${nodeIds.length} capa${nodeIds.length === 1 ? "" : "s"}.`, suggestion: `Usa ${nearestSpacing(value)} px (escala ${SPACING_SCALE.join("/")}) o un token de espaciado.` });
    }
    for (const [token, nodeIds] of literalScaleTokens) {
      add({ kind: "literal-instead-of-token", severity: "info", nodeIds, variable: token.slice(1), value: token, message: `Espaciado suelto en la escala, igual a «${token}», en ${nodeIds.length} capa${nodeIds.length === 1 ? "" : "s"}.`, suggestion: `Está en la escala; referencia «${token}» si quieres que siga al sistema.` });
    }
    for (const [token, nodeIds] of literalTokens) {
      add({ kind: "literal-instead-of-token", severity: "warning", nodeIds, variable: token.slice(1), value: token, message: `Valor suelto idéntico a «${token}» en ${nodeIds.length} capa${nodeIds.length === 1 ? "" : "s"}.`, suggestion: `Referencia «${token}» en lugar del literal: así seguirá al tema y a los cambios del sistema.` });
    }
    // Un color igual a un token puede ser casualidad (#FFFFFF y $surface): cambiarlo sin mirar el rol rompería el tema oscuro.
    for (const [token, nodeIds] of literalColorTokens) {
      add({ kind: "literal-instead-of-token", severity: "info", nodeIds, variable: token.slice(1), value: token, message: `Color suelto con el mismo valor que «${token}» en ${nodeIds.length} capa${nodeIds.length === 1 ? "" : "s"}.`, suggestion: `Si cumple el rol de «${token}», referéncialo; si solo coincide el valor, deja el literal o crea un token propio.` });
    }
    for (const entry of [...looseColors.values()].sort((a, b) => b.ids.length - a.ids.length)) {
      add({ kind: "literal-instead-of-token", severity: "info", nodeIds: entry.ids, value: entry.value, message: `Color suelto ${entry.value} fuera de la paleta de tokens del documento.`, suggestion: "Comprueba si corresponde a un token existente (o crea uno); un color fuera del sistema suele romper el tema oscuro." });
    }
  };
  return { collect, report };
}
