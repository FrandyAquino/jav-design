import { colorUses, replaceColor } from "../../core/model/paints.ts";
import { isSafeColor } from "../../core/model/safe.ts";
import { locate, walk } from "../../core/model/tree.ts";
import type { JavDocument, JavNode, JavPage } from "../../core/model/types.ts";
import { DEFAULT_FONT } from "../../core/render/style.ts";
import { resolveColor, resolveNumber, resolveValue } from "../../core/render/resolve.ts";
import type { RenderResources } from "../../core/render/resources.ts";

export type ColorProp = "fill" | "color" | "stroke" | "shadow";

/** Un color usado en la página: el valor tal cual (`$variable` o literal) y dónde aparece. */
export interface PageColor {
  value: string;
  /** Nombre de la variable si el valor es `$nombre`. */
  variable: string | null;
  resolved: string;
  /** Un uso por capa y prop; `value` es el literal tal cual en esa prop (al unir muestras puede ser otro). */
  uses: { id: string; prop: ColorProp; value: string; literal?: true }[];
}

export interface PageFont {
  family: string;
  size: number;
  weight: number;
  ids: string[];
}

/** Orden de las props en los usos: el de siempre (relleno, texto, borde) y después la sombra. */
const PROP_ORDER: Record<ColorProp, number> = { fill: 0, color: 1, stroke: 2, shadow: 3 };

/** Usos de color propios de un nodo, ya filtrados y ordenados. Los nodos son inmutables: caché por identidad. */
type NodeColorUse = { prop: ColorProp; raw: string; value: string; key: string; literal?: true };
const nodeColorUses = new WeakMap<JavNode, NodeColorUse[]>();
function colorUsesOf(n: JavNode): NodeColorUse[] {
  const cached = nodeColorUses.get(n);
  if (cached) return cached;
  const out: NodeColorUse[] = [];
  const seen = new Set<string>();
  for (const use of colorUses(n).sort((a, b) => PROP_ORDER[a.prop] - PROP_ORDER[b.prop])) {
    const raw = use.value;
    if (!raw.trim() || !isSafeColor(raw)) continue;
    // Dos paradas del mismo color en un relleno son un solo uso de la capa.
    const key = `${use.prop}\u0000${raw}${use.literal ? "\u0000literal" : ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ prop: use.prop, raw, value: raw.trim(), key, ...(use.literal && { literal: true }) });
  }
  nodeColorUses.set(n, out);
  return out;
}

/**
 * Colores de relleno (también paradas de degradado), texto, borde y sombra de las capas de la página: primero
 * los sueltos (se pueden convertir en variable) y después los de variables, cada grupo por uso. Los hijos de
 * instancias cuentan en su componente, no aquí.
 * Se recalcula en cada commit del documento con el panel de página abierto: lo caro por nodo va en caché.
 */
export function pageColors(doc: RenderResources, page: Pick<JavPage, 'children'>): PageColor[] {
  const byValue = new Map<string, PageColor>();
  // Los ids son únicos en un documento válido; si uno se repite, sus usos no se cuentan dos veces. El conjunto de
  // claves solo se construye para un id repetido: el caso normal no crea una cadena por uso.
  const firstById = new Map<string, JavNode>();
  const keysById = new Map<string, Set<string>>();
  walk(page.children, (n) => {
    const first = firstById.get(n.id);
    let keys: Set<string> | undefined;
    if (first) {
      keys = keysById.get(n.id);
      if (!keys) keysById.set(n.id, (keys = new Set(colorUsesOf(first).map((u) => u.key))));
    } else firstById.set(n.id, n);
    for (const use of colorUsesOf(n)) {
      if (keys) {
        if (keys.has(use.key)) continue;
        keys.add(use.key);
      }
      let entry = byValue.get(use.value);
      if (!entry) {
        const variable = use.value.startsWith("$") ? use.value.slice(1) : null;
        entry = { value: use.value, variable, resolved: resolveColor(doc, use.value) ?? use.value, uses: [] };
        byValue.set(use.value, entry);
      }
      entry.uses.push({ id: n.id, prop: use.prop, value: use.raw, ...(use.literal && { literal: true }) });
    }
  });
  return [...byValue.values()].sort((a, b) => Number(!!a.variable) - Number(!!b.variable) || b.uses.length - a.uses.length);
}

/** Clave familia|tamaño|peso de un texto; depende de las variables, así que la caché va por recursos. */
const fontKeys = new WeakMap<RenderResources, WeakMap<JavNode, PageFont>>();
function fontOf(doc: RenderResources, n: JavNode): PageFont {
  let byNode = fontKeys.get(doc);
  if (!byNode) fontKeys.set(doc, (byNode = new WeakMap()));
  const cached = byNode.get(n);
  if (cached) return cached;
  const familyValue = n.fontFamily === undefined ? DEFAULT_FONT : resolveValue(doc, n.fontFamily);
  const family = typeof familyValue === "string" && !familyValue.startsWith("$") ? familyValue : DEFAULT_FONT;
  const font = { family, size: resolveNumber(doc, n.fontSize, 16), weight: resolveNumber(doc, n.fontWeight, 400), ids: [] };
  byNode.set(n, font);
  return font;
}

/** Estilos de texto de la página (familia, tamaño y peso resueltos), del más usado al menos. */
export function pageFonts(doc: RenderResources, page: Pick<JavPage, 'children'>): PageFont[] {
  const byKey = new Map<string, PageFont>();
  walk(page.children, (n) => {
    if (n.type !== "text") return;
    const { family, size, weight } = fontOf(doc, n);
    const key = `${family}|${size}|${weight}`;
    const entry = byKey.get(key) ?? { family, size, weight, ids: [] };
    entry.ids.push(n.id);
    byKey.set(key, entry);
  });
  return [...byKey.values()].sort((a, b) => b.ids.length - a.ids.length || b.size - a.size);
}

/** Nombre libre para una variable de color creada desde un literal: `color.f4f3ef`, `color.f4f3ef-2`… */
export function colorVariableName(doc: JavDocument, hex: string): string {
  const base = `color.${hex.replace(/^#/, "").toLowerCase()}`;
  let name = base;
  for (let i = 2; Object.hasOwn(doc.variables, name); i++) name = `${base}-${i}`;
  return name;
}

/** Ops que cambian cada uso de un color suelto por `$variable`: la prop entera se reescribe cambiando solo ese literal. */
export function replaceColorOps(doc: JavDocument, color: PageColor, variable: string) {
  const ref = `$${variable}`;
  const byId = new Map<string, Record<string, unknown>>();
  for (const use of color.uses) {
    if (use.literal) continue;
    const node = locate(doc, use.id)?.node;
    if (!node) continue;
    const props = byId.get(use.id) ?? {};
    const current = Object.hasOwn(props, use.prop) ? props[use.prop] : (node as unknown as Record<string, unknown>)[use.prop];
    if (current !== undefined) props[use.prop] = replaceColor(current, use.value, ref);
    byId.set(use.id, props);
  }
  return [...byId].filter(([, props]) => Object.keys(props).length > 0).map(([id, props]) => ({ op: "update" as const, id, props }));
}

/** Color con su hex opaco (null: variable, degradado, con transparencia o solo en sombreadores: no se ofrece crear variable). */
export type PageSwatch = PageColor & { hex: string | null };

/**
 * Une los literales que son el mismo color escrito distinto (`#fff`, `#FFFFFF`, `white`) usando `hexOf`,
 * que en el editor pinta el color en un canvas. Las variables no se tocan. Mantiene el orden de `pageColors`.
 */
export function mergeSwatches(colors: PageColor[], hexOf: (css: string) => string | null): PageSwatch[] {
  const out: PageSwatch[] = [];
  const byHex = new Map<string, PageSwatch>();
  for (const c of colors) {
    const hex = c.variable ? null : hexOf(c.resolved);
    const same = hex ? byHex.get(hex) : undefined;
    if (same) {
      same.uses.push(...c.uses);
      continue;
    }
    const swatch = { ...c, uses: [...c.uses], hex };
    if (hex) byHex.set(hex, swatch);
    out.push(swatch);
  }
  for (const s of out) if (s.uses.every((u) => u.literal)) s.hex = null;
  // Al unir, un grupo puede haber ganado usos: se reordena dentro de cada bloque (sueltos y variables).
  return out.sort((a, b) => Number(!!a.variable) - Number(!!b.variable) || b.uses.length - a.uses.length);
}
