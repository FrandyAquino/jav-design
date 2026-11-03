import type { ComponentPropDef, JavNode, VariantSetAxis } from "../../model/types.ts";

/**
 * Ayudas de los kits propios (Folio, Pulso, Brote · spec 033 · D13). Contrato fijo: Folio y Pulso las importan y
 * no las cambian. Son neutras: no fijan fuente, color ni tamaño propios de un kit (cada kit pasa los suyos en
 * `props` o en `KitVars`), así ningún literal de un kit se cuela en otro.
 */

/**
 * Familia de icono. Mismo conjunto que `IconSetId` de `core/model/types.ts` (spec 033 · D2); se declara aquí
 * para que los kits no dependan del orden en que entra el modelo de iconos. Ausente o "lucide" = Lucide.
 */
export type KitIconSet = "lucide" | "material" | "phosphor";

/** Variables (`$…`) que usan el marco del kit y sus secciones. */
export interface KitVars {
  /** Fondo del marco del kit. */
  bg: string;
  /** Texto principal (título del kit). */
  fg: string;
  /** Texto secundario (título de cada sección). */
  muted: string;
  /** Borde del marco. */
  line: string;
  /** Radio del marco. */
  radius: string;
  /** Separación entre los elementos de una sección. */
  space: string;
  titleFont: string;
  bodyFont: string;
  /** Tamaño del título del kit. */
  titleSize: string;
}

/** Texto: nombre de capa = los 24 primeros caracteres. Fuente, tamaño y color en `props`. */
export const txt = (id: string, text: string, props: Partial<JavNode> = {}): JavNode => ({
  id,
  type: "text",
  name: text.slice(0, 24),
  text,
  ...props,
});

/** Fila con auto layout horizontal, centrada en vertical. `gap` por defecto 8. */
export const row = (id: string, children: JavNode[], gap: number | string = 8, props: Partial<JavNode> = {}): JavNode => ({
  id,
  type: "frame",
  layout: "horizontal",
  align: "center",
  gap,
  children,
  ...props,
});

/** Columna con auto layout vertical. `gap` por defecto 8. */
export const col = (id: string, children: JavNode[], gap: number | string = 8, props: Partial<JavNode> = {}): JavNode => ({
  id,
  type: "frame",
  layout: "vertical",
  gap,
  children,
  ...props,
});

/** Sección del marco del kit: título pequeño en mayúsculas (`<id>-t`) y sus piezas debajo. */
export const section = (id: string, title: string, children: JavNode[], vars: KitVars): JavNode => ({
  id,
  type: "frame",
  name: title,
  width: "fill",
  layout: "vertical",
  gap: vars.space,
  children: [
    txt(`${id}-t`, title, {
      fontFamily: vars.bodyFont,
      fontSize: 12,
      fontWeight: 600,
      letterSpacing: 0.6,
      textTransform: "uppercase",
      color: vars.muted,
    }),
    ...children,
  ],
});

/** Marco raíz del kit en (0, 0): título (`<id>-title`) y secciones. La demo va a su derecha. */
export const kitFrame = (id: string, name: string, width: number, children: JavNode[], vars: KitVars): JavNode => ({
  id,
  type: "frame",
  name,
  x: 0,
  y: 0,
  width,
  height: "hug",
  layout: "vertical",
  gap: 40,
  padding: 40,
  fill: vars.bg,
  radius: vars.radius,
  stroke: { color: vars.line, width: 1 },
  children: [txt(`${id}-title`, name, { fontFamily: vars.titleFont, fontSize: vars.titleSize, fontWeight: 700, color: vars.fg }), ...children],
});

/**
 * Componente de icono para los intercambios (spec 031): frame `reusable` de `size`×`size` con un nodo `icon`
 * (`<id>-glyph`) a tamaño completo, color `color` (en una instancia se cambia con un override de `<id>-glyph`). `set` ausente o "lucide" no escribe `iconSet` (D2: el editor nunca lo escribe).
 */
export const iconComponent = (id: string, name: string, icon: string, set: KitIconSet | undefined, size: number, color: string): JavNode => {
  // `iconSet` se añade por spread: vale igual antes y después de que el modelo declare el campo.
  const family = set && set !== "lucide" ? { iconSet: set } : {};
  return {
    id,
    type: "frame",
    name,
    reusable: true,
    width: size,
    height: size,
    // Auto layout + glifo `fill`: una instancia redimensionada (también la intercambiable) escala el glifo.
    layout: "horizontal",
    children: [{ id: `${id}-glyph`, type: "icon", name: "Glifo", icon, width: "fill", height: "fill", color, ...family }],
  };
};

/**
 * Conjunto de variantes (spec 031 · D1): frame no `reusable` con `variantSet` cuyos hijos son las variantes (la
 * primera es la predeterminada). Las propiedades del conjunto van en `props`. Fila con salto de línea.
 */
export const variantSet = (id: string, name: string, axes: VariantSetAxis[], variants: JavNode[], props?: ComponentPropDef[]): JavNode => ({
  id,
  type: "frame",
  name,
  width: "fill",
  height: "hug",
  layout: "horizontal",
  align: "start",
  wrap: true,
  gap: 16,
  variantSet: { axes },
  ...(props?.length ? { componentProps: props } : {}),
  children: variants,
});

/** Variante de un conjunto: componente con su valor por eje. */
export const variant = (id: string, name: string, values: Record<string, string>, node: Omit<JavNode, "id" | "name" | "reusable" | "variant">): JavNode => ({
  ...node,
  id,
  name,
  reusable: true,
  variant: values,
});
