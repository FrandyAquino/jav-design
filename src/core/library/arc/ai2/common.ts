import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, small, t } from "../parts.ts";

/** Piezas compartidas por los widgets y bloques de IA del segundo lote (ai2). */

export const card = (radius: number | string = "$arc.radius.panel"): Partial<JavNode> => ({ radius, fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } });
export const mono = (id: string, text: string, extra: Partial<JavNode> = {}) => t(id, text, { fontFamily: "$arc.font.mono", fontSize: 12, letterSpacing: 0, ...extra });
export const bar = (id: string, width: number | "fill", height: number, fill: string, radius = 999, extra: Partial<JavNode> = {}): JavNode => ({ id, type: "frame", name: "Barra", width, height, radius, fill, ...extra });
export const spacer = (id: string): JavNode => ({ id, type: "frame", name: "Hueco", width: "fill", height: 1 });
export const dot = (id: string, size: number, fill: string, extra: Partial<JavNode> = {}): JavNode => ({ id, type: "ellipse", name: "Punto", width: size, height: size, fill, ...extra });
export const para = (id: string, text: string, extra: Partial<JavNode> = {}) => t(id, text, { width: "fill", lineHeight: 1.55, ...extra });
export const title = (id: string, text: string, extra: Partial<JavNode> = {}) => medium(id, text, { fontSize: "$arc.text.size.base", ...extra });

type Tone = "muted" | "accent" | "success" | "warning" | "danger" | "outline";
const TONES: Record<Tone, [string | null, string, string | null]> = {
  muted: ["$arc.surface-muted", "$arc.text-secondary", null],
  accent: ["$arc.accent-subtle", "$arc.accent-strong", null],
  success: ["$arc.success-subtle", "$arc.success", null],
  warning: ["$arc.warning-subtle", "$arc.warning", null],
  danger: ["$arc.danger-subtle", "$arc.danger", null],
  outline: [null, "$arc.text-secondary", "$arc.border"],
};

/** Píldora pequeña con texto e icono opcional. */
export const chip = (id: string, text: string, tone: Tone = "muted", glyph?: string, height = 24): JavNode => {
  const [fill, ink, border] = TONES[tone];
  return line(id, 4, [...(glyph ? [icon(`${id}-icon`, glyph, 12, ink)] : []), small(`${id}-text`, text, { color: ink, fontWeight: "$arc.text.weight.medium" })], {
    name: text,
    height,
    padding: [0, 8],
    radius: "$arc.radius.pill",
    ...(fill ? { fill } : {}),
    ...(border ? { stroke: { color: border, width: 1 } } : {}),
  });
};

/** Caja cuadrada redondeada con un icono centrado. */
export const iconBox = (id: string, glyph: string, size = 28, fill = "$arc.surface-muted", ink = "$arc.foreground", radius = 9): JavNode => ({
  id,
  type: "frame",
  name: glyph,
  width: size,
  height: size,
  layout: "horizontal",
  align: "center",
  justify: "center",
  radius,
  fill,
  children: [icon(`${id}-icon`, glyph, Math.round(size * 0.55), ink)],
});

/** Botón redondo solo con icono. */
export const roundButton = (id: string, glyph: string, fill = "$arc.surface-muted", ink = "$arc.foreground", size = 32): JavNode => iconBox(id, glyph, size, fill, ink, 999);

/** Cabecera de tarjeta: título, subtítulo opcional y lo que vaya a la derecha. */
export const head = (id: string, text: string, sub: string | null, trailing: JavNode[] = []): JavNode =>
  line(id, "$arc.space.3", [col(`${id}-copy`, 2, [title(`${id}-title`, text), ...(sub ? [small(`${id}-sub`, sub, { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary", width: "fill" })] : [])], { width: "fill" }), ...trailing], { width: "fill" });

export const hr = (id: string): JavNode => ({ id, type: "frame", name: "Separador", width: "fill", height: 1, fill: "$arc.border-subtle" });

// Piezas para diagramas con layout "none": cajas posicionadas y conectores ortogonales finos.
export const at = (node: JavNode, x: number, y: number): JavNode => ({ ...node, x, y });
export const hline = (id: string, x: number, y: number, width: number, fill = "$arc.border-strong", height = 1.5): JavNode => ({ id, type: "frame", name: "Conector", x, y, width, height, fill });
export const vline = (id: string, x: number, y: number, height: number, fill = "$arc.border-strong", width = 1.5): JavNode => ({ id, type: "frame", name: "Conector", x, y, width, height, fill });
export const stage = (id: string, width: number, height: number, children: JavNode[], extra: Partial<JavNode> = {}): JavNode => ({ id, type: "frame", name: "Escena", width, height, layout: "none", children, ...extra });

/** Nodo de diagrama: caja con icono y nombre, de ancho fijo. */
export const nodeBox = (id: string, glyph: string, text: string, width: number, extra: Partial<JavNode> = {}, ink = "$arc.text-secondary"): JavNode =>
  line(id, 6, [icon(`${id}-icon`, glyph, 14, ink), small(`${id}-text`, text, { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" })], { name: text, width, height: 32, padding: [0, 10], radius: 10, ...card(10), ...extra });

/** Raíz de un componente: tarjeta vertical reutilizable. */
export const component = (id: string, name: string, width: number, children: JavNode[], extra: Partial<JavNode> = {}): JavNode =>
  col(id, "$arc.space.4", children, { name, reusable: true, width, padding: "$arc.space.5", ...card(), ...extra });
