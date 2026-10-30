import type { JavNode, Shadow } from "../../model/types.ts";

/** Piezas compartidas por los archivos del kit Arc: sombras de `foundation.css` y constructores de nodos. */

// `NodeProps.shadow` aún tiene el tipo heredado de una sola sombra; en ejecución acepta la lista (spec 012).
const layers = (list: Shadow[]): Shadow => list as unknown as Shadow;

export const SHADOW_RESTING: Shadow = { x: 0, y: 1, blur: 2, color: "$arc.shadow.resting" };
export const SHADOW_RAISED = layers([
  { x: 0, y: 6, blur: 18, color: "$arc.shadow.raised" },
  { x: 0, y: 1, blur: 3, color: "$arc.shadow.raised-2" },
]);
export const SHADOW_FLOATING = layers([
  { x: 0, y: 20, blur: 48, color: "$arc.shadow.floating" },
  { x: 0, y: 3, blur: 10, color: "$arc.shadow.floating-2" },
]);
/** `--control-thumb-shadow` sin el anillo de 0.5px, que a escala 1 no se distingue. */
export const SHADOW_THUMB = layers([
  { x: 0, y: 1, blur: 2, color: "$arc.shadow.thumb" },
  { x: 0, y: 2, blur: 6, color: "$arc.shadow.thumb-2" },
]);

export const t = (id: string, text: string, extra: Partial<JavNode> = {}): JavNode => ({
  id,
  type: "text",
  name: text.slice(0, 24),
  text,
  fontFamily: "$arc.font.body",
  fontSize: "$arc.text.size.sm",
  lineHeight: "$arc.text.leading.body",
  letterSpacing: "$arc.text.tracking.body",
  color: "$arc.foreground",
  ...extra,
});

/** Etiqueta de campo (`label` de Input, Select, Textarea…). */
export const label = (id: string, text: string): JavNode => t(id, text, { fontWeight: "$arc.text.weight.medium" });

/** Texto de ayuda bajo un campo; con `error`, en rojo. */
export const hint = (id: string, text: string, error = false): JavNode =>
  t(id, text, { fontSize: "$arc.text.size.xs", letterSpacing: 0, color: error ? "$arc.danger" : "$arc.text-muted", width: "fill" });

export const icon = (id: string, name: string, size = 16, color = "$arc.text-muted"): JavNode => ({ id, type: "icon", icon: name, width: size, height: size, color });

/** Campo vertical: etiqueta, control y ayuda opcional, con `--space-2` entre ellos. */
export const field = (id: string, name: string, width: number, children: JavNode[]): JavNode => ({
  id,
  type: "frame",
  name,
  reusable: true,
  width,
  layout: "vertical",
  gap: "$arc.space.2",
  children,
});

/** Caja de control de una línea: alto `md`, borde fuerte, radio de control y superficie. */
export const shell = (id: string, children: JavNode[], extra: Partial<JavNode> = {}): JavNode => ({
  id,
  type: "frame",
  name: "Control",
  width: "fill",
  height: 44,
  layout: "horizontal",
  align: "center",
  gap: "$arc.space.2",
  padding: [0, "$arc.space.3"],
  radius: "$arc.radius.control",
  fill: "$arc.surface",
  stroke: { color: "$arc.border-strong", width: 1 },
  ...extra,
  children,
});

export const section = (id: string, title: string, children: JavNode[]): JavNode => ({
  id,
  type: "frame",
  name: title,
  width: "fill",
  layout: "vertical",
  gap: "$arc.space.3",
  children: [t(`${id}-t`, title, { fontSize: "$arc.text.size.xs", fontWeight: "$arc.text.weight.medium", letterSpacing: 0, color: "$arc.text-muted" }), ...children],
});

export const row = (id: string, children: JavNode[], gap: number | string = "$arc.space.3"): JavNode => ({ id, type: "frame", layout: "horizontal", align: "center", gap, wrap: true, width: "fill", children });

/** Texto pequeño (`--text-xs`), apagado salvo que se diga otro color. */
export const small = (id: string, text: string, extra: Partial<JavNode> = {}) => t(id, text, { fontSize: "$arc.text.size.xs", letterSpacing: 0, color: "$arc.text-muted", ...extra });
export const medium = (id: string, text: string, extra: Partial<JavNode> = {}) => t(id, text, { fontWeight: "$arc.text.weight.medium", ...extra });
export const col = (id: string, gap: number | string, children: JavNode[], extra: Partial<JavNode> = {}): JavNode => ({ id, type: "frame", layout: "vertical", gap, children, ...extra });
export const line = (id: string, gap: number | string, children: JavNode[], extra: Partial<JavNode> = {}): JavNode => ({ id, type: "frame", layout: "horizontal", align: "center", gap, children, ...extra });
