import type { JavNode, Variable } from "../../model/types.ts";
import { JAV_VARIABLES } from "../starter.ts";

/**
 * Piezas de las composiciones de referencia (kit «Referencias»): solo tokens `$jav.*` y dos `$ref.*` con valor
 * claro y oscuro donde Jav no tiene el rol con contraste AA (texto de variación positiva y negativa). Espaciado de la escala
 * canónica (`designScale.ts`): 4/8/12/16/24/32/48/64/96/128, sin `$jav.space.lg` (28, fuera de la escala).
 */

export const REF_VARIABLES: Record<string, Variable> = {
  ...JAV_VARIABLES,
  "ref.positive": { type: "color", value: "#0E7C5B", description: "Texto de una variación positiva (AA sobre superficie)", axis: "modo", values: { oscuro: "#2BD49E" } },
  "ref.negative": { type: "color", value: "#C2410C", description: "Texto de una variación negativa (AA sobre superficie)", axis: "modo", values: { oscuro: "#FF8A5C" } },
};

export const C = {
  ink: "$jav.ink",
  paper: "$jav.paper",
  surface: "$jav.surface",
  accent: "$jav.violet",
  accentSoft: "$jav.violet.soft",
  muted: "$jav.muted",
  line: "$jav.line",
  /** Sobre el acento: el papel cumple AA en Claro (5,1:1) y en Oscuro (5,5:1); el blanco no en Oscuro. */
  onAccent: "$jav.paper",
  positive: "$ref.positive",
  negative: "$ref.negative",
  warm: "$jav.coral",
} as const;

export const S = {
  display: "$jav.text.size.display",
  h1: "$jav.text.size.h1",
  h2: "$jav.text.size.h2",
  h3: "$jav.text.size.h3",
  h4: "$jav.text.size.h4",
  lg: "$jav.text.size.lg",
  body: "$jav.text.size.body",
  xs: "$jav.text.size.eyebrow",
} as const;

export const W = {
  regular: "$jav.text.weight.regular",

  semibold: "$jav.text.weight.semibold",
  bold: "$jav.text.weight.bold",
} as const;

export const R = { sm: "$jav.radius.sm", md: "$jav.radius.md", lg: "$jav.radius.lg", pill: 999 } as const;

export const LEADING = { tight: "$jav.text.leading.tight", snug: "$jav.text.leading.snug", relaxed: "$jav.text.leading.relaxed" } as const;
export const TRACKING = { tight: "$jav.text.tracking.tight", wide: "$jav.text.tracking.wide" } as const;

/** Texto con el nombre de capa explícito; cuerpo de 14 en tinta por defecto. */
export const t = (id: string, text: string, name: string, props: Partial<JavNode> = {}): JavNode => ({
  id,
  type: "text",
  name,
  text,
  fontSize: S.body,
  color: C.ink,
  ...props,
});

/** Título: semibold con tracking negativo a partir de 24. */
export const title = (id: string, text: string, size: string, name: string, props: Partial<JavNode> = {}): JavNode =>
  t(id, text, name, { fontSize: size, fontWeight: W.bold, letterSpacing: TRACKING.tight, lineHeight: LEADING.tight, ...props });

export const muted = (id: string, text: string, name: string, props: Partial<JavNode> = {}): JavNode =>
  t(id, text, name, { color: C.muted, ...props });

export const row = (id: string, name: string, children: JavNode[], props: Partial<JavNode> = {}): JavNode => ({
  id,
  type: "frame",
  name,
  layout: "horizontal",
  align: "center",
  children,
  ...props,
});

export const col = (id: string, name: string, children: JavNode[], props: Partial<JavNode> = {}): JavNode => ({
  id,
  type: "frame",
  name,
  layout: "vertical",
  children,
  ...props,
});

export const icon = (id: string, glyph: string, size: number, color: string, name = "Icono"): JavNode => ({
  id,
  type: "icon",
  name,
  icon: glyph,
  width: size,
  height: size,
  color,
});

export const divider = (id: string): JavNode => ({ id, type: "frame", name: "Separador", width: "fill", height: 1, fill: C.line });

export type ButtonKind = "primary" | "secondary" | "ghost";

/** Botón con alto fijo (40 escritorio, ≥ 44 móvil) y padding horizontal de 16. */
export function button(id: string, label: string, kind: ButtonKind, opts: { height?: number; icon?: string; width?: "fill"; trailing?: string } = {}): JavNode {
  const fg = kind === "primary" ? C.onAccent : C.ink;
  const lead = opts.icon ? [icon(`${id}-icon`, opts.icon, 16, fg)] : [];
  const trail = opts.trailing ? [icon(`${id}-trailing`, opts.trailing, 16, kind === "primary" ? fg : C.muted)] : [];
  return row(id, `Botón · ${label}`, [...lead, t(`${id}-label`, label, "Etiqueta", { color: fg, fontWeight: W.semibold }), ...trail], {
    height: opts.height ?? 40,
    ...(opts.width ? { width: opts.width } : {}),
    justify: "center",
    gap: 8,
    padding: [0, 16],
    radius: R.sm,
    ...(kind === "primary" ? { fill: C.accent } : kind === "secondary" ? { fill: C.surface, stroke: { color: C.line, width: 1 } } : {}),
  });
}

/** Campo con etiqueta visible encima, caja de 40 (o `height`) y ayuda opcional debajo. */
export function field(id: string, label: string, value: string, opts: { height?: number; placeholder?: boolean; help?: string; leading?: string; trailing?: JavNode; prefix?: string; bare?: boolean } = {}): JavNode {
  const multiline = (opts.height ?? 40) > 56;
  const box: JavNode[] = [
    ...(opts.leading ? [icon(`${id}-lead`, opts.leading, 16, C.muted)] : []),
    ...(opts.prefix ? [muted(`${id}-prefix`, opts.prefix, "Prefijo")] : []),
    t(`${id}-value`, value, opts.placeholder ? "Marcador" : "Valor", { width: "fill", ...(multiline ? { lineHeight: LEADING.relaxed } : {}), ...(opts.placeholder ? { color: C.muted } : {}) }),
    ...(opts.trailing ? [opts.trailing] : []),
  ];
  return col(`${id}`, `Campo · ${label}`, [
    // `bare`: sin etiqueta visible (búsqueda con icono); el nombre de capa conserva la etiqueta para el código.
    ...(opts.bare ? [] : [t(`${id}-label`, label, "Etiqueta", { fontWeight: W.semibold })]),
    row(`${id}-box`, "Caja", box, {
      width: "fill",
      height: opts.height ?? 40,
      gap: 8,
      // Un botón dentro de la caja (44 de alto) pega al borde; un icono suelto respeta el padding del texto.
      padding: multiline ? 12 : opts.trailing && opts.trailing.type !== "icon" ? [0, 4, 0, 12] : [0, 12],
      ...(multiline ? { align: "start" as const } : {}),
      radius: R.sm,
      fill: C.surface,
      stroke: { color: C.line, width: 1 },
    }),
    ...(opts.help ? [muted(`${id}-help`, opts.help, "Ayuda", { fontSize: S.xs })] : []),
  ], { width: "fill", gap: 8 });
}
