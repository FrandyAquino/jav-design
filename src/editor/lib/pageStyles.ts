import { colorUses, replaceColor } from "../../core/model/paints.ts";
import { isSafeColor } from "../../core/model/safe.ts";
import { locate, walk } from "../../core/model/tree.ts";
import type { JavDocument, JavPage } from "../../core/model/types.ts";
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
  uses: { id: string; prop: ColorProp; value: string }[];
}

export interface PageFont {
  family: string;
  size: number;
  weight: number;
  ids: string[];
}

/** Orden de las props en los usos: el de siempre (relleno, texto, borde) y después la sombra. */
const PROP_ORDER: Record<ColorProp, number> = { fill: 0, color: 1, stroke: 2, shadow: 3 };

/**
 * Colores de relleno (también paradas de degradado), texto, borde y sombra de las capas de la página: primero
 * los sueltos (se pueden convertir en variable) y después los de variables, cada grupo por uso. Los hijos de
 * instancias cuentan en su componente, no aquí.
 */
export function pageColors(doc: RenderResources, page: Pick<JavPage, 'children'>): PageColor[] {
  const byValue = new Map<string, PageColor>();
  const seen = new Set<string>();
  walk(page.children, (n) => {
    const uses = colorUses(n).sort((a, b) => PROP_ORDER[a.prop] - PROP_ORDER[b.prop]);
    for (const use of uses) {
      const raw = use.value;
      if (!raw.trim() || !isSafeColor(raw)) continue;
      const value = raw.trim();
      let entry = byValue.get(value);
      if (!entry) {
        const variable = value.startsWith("$") ? value.slice(1) : null;
        entry = { value, variable, resolved: resolveColor(doc, value) ?? value, uses: [] };
        byValue.set(value, entry);
      }
      // Dos paradas del mismo color en un relleno son un solo uso de la capa.
      const key = JSON.stringify([n.id, use.prop, raw]);
      if (!seen.has(key)) {
        seen.add(key);
        entry.uses.push({ id: n.id, prop: use.prop, value: raw });
      }
    }
  });
  return [...byValue.values()].sort((a, b) => Number(!!a.variable) - Number(!!b.variable) || b.uses.length - a.uses.length);
}

/** Estilos de texto de la página (familia, tamaño y peso resueltos), del más usado al menos. */
export function pageFonts(doc: RenderResources, page: Pick<JavPage, 'children'>): PageFont[] {
  const byKey = new Map<string, PageFont>();
  walk(page.children, (n) => {
    if (n.type !== "text") return;
    const familyValue = n.fontFamily === undefined ? DEFAULT_FONT : resolveValue(doc, n.fontFamily);
    const family = typeof familyValue === "string" && !familyValue.startsWith("$") ? familyValue : DEFAULT_FONT;
    const size = resolveNumber(doc, n.fontSize, 16);
    const weight = resolveNumber(doc, n.fontWeight, 400);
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
    const node = locate(doc, use.id)?.node;
    if (!node) continue;
    const props = byId.get(use.id) ?? {};
    const current = Object.hasOwn(props, use.prop) ? props[use.prop] : (node as unknown as Record<string, unknown>)[use.prop];
    if (current !== undefined) props[use.prop] = replaceColor(current, use.value, ref);
    byId.set(use.id, props);
  }
  return [...byId].filter(([, props]) => Object.keys(props).length > 0).map(([id, props]) => ({ op: "update" as const, id, props }));
}

/** Color con su hex opaco (null: variable, degradado o con transparencia: no se ofrece crear variable). */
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
  // Al unir, un grupo puede haber ganado usos: se reordena dentro de cada bloque (sueltos y variables).
  return out.sort((a, b) => Number(!!a.variable) - Number(!!b.variable) || b.uses.length - a.uses.length);
}
