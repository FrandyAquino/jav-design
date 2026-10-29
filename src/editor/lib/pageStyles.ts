import { isSafeColor } from "../../core/model/safe.ts";
import { locate, walk } from "../../core/model/tree.ts";
import type { JavDocument, JavPage, NodeProps } from "../../core/model/types.ts";
import { DEFAULT_FONT } from "../../core/render/style.ts";
import { resolveColor, resolveNumber, resolveValue } from "../../core/render/resolve.ts";

export type ColorProp = "fill" | "color" | "stroke";

/** Un color usado en la página: el valor tal cual (`$variable` o literal) y dónde aparece. */
export interface PageColor {
  value: string;
  /** Nombre de la variable si el valor es `$nombre`. */
  variable: string | null;
  /** Lo que se pinta (resuelto). */
  resolved: string;
  uses: { id: string; prop: ColorProp }[];
}

export interface PageFont {
  family: string;
  size: number;
  weight: number;
  ids: string[];
}

const colorOf = (node: NodeProps, prop: ColorProp) => (prop === "stroke" ? node.stroke?.color : node[prop]);

/**
 * Colores de relleno, texto y borde de las capas de la página: primero los sueltos (se pueden convertir en
 * variable) y después los de variables, cada grupo por uso. Los hijos de instancias cuentan en su componente, no aquí.
 */
export function pageColors(doc: JavDocument, page: JavPage): PageColor[] {
  const byValue = new Map<string, PageColor>();
  walk(page.children, (n) => {
    for (const prop of ["fill", "color", "stroke"] as const) {
      const raw = colorOf(n, prop);
      if (typeof raw !== "string" || !raw.trim() || !isSafeColor(raw)) continue;
      const value = raw.trim();
      let entry = byValue.get(value);
      if (!entry) {
        const variable = value.startsWith("$") ? value.slice(1) : null;
        entry = { value, variable, resolved: resolveColor(doc, value) ?? value, uses: [] };
        byValue.set(value, entry);
      }
      entry.uses.push({ id: n.id, prop });
    }
  });
  return [...byValue.values()].sort((a, b) => Number(!!a.variable) - Number(!!b.variable) || b.uses.length - a.uses.length);
}

/** Estilos de texto de la página (familia, tamaño y peso resueltos), del más usado al menos. */
export function pageFonts(doc: JavDocument, page: JavPage): PageFont[] {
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

/** Ops que cambian cada uso de un color suelto por `$variable`. */
export function replaceColorOps(doc: JavDocument, color: PageColor, variable: string) {
  const ref = `$${variable}`;
  const byId = new Map<string, Record<string, unknown>>();
  for (const use of color.uses) {
    const props = byId.get(use.id) ?? {};
    if (use.prop === "stroke") {
      // El borde es un objeto: se reescribe entero con el color nuevo.
      const stroke = locate(doc, use.id)?.node.stroke;
      if (stroke) props.stroke = { ...stroke, color: ref };
    } else props[use.prop] = ref;
    byId.set(use.id, props);
  }
  return [...byId].map(([id, props]) => ({ op: "update" as const, id, props }));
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
