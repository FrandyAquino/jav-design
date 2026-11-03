import type { JavNode, Variable } from "../../../model/types.ts";
import { txt, type KitVars } from "../parts.ts";

/**
 * Brote (spec 033 · D13): amable, redondeado, para móvil. Variables `br.*` en el eje «Modo» (Claro = `value`,
 * Oscuro = `values.oscuro`).
 *
 * Contraste WCAG (Claro · Oscuro), comprobado en tests/core/library/own/brote.test.ts:
 * | Par                      | Claro | Oscuro |
 * |--------------------------|-------|--------|
 * | fg / bg                  | 14,1  | 16,5   |
 * | muted / bg               |  5,3  |  8,4   |
 * | muted / surface          |  5,6  |  7,6   |
 * | on-primary / primary     |  6,4  |  9,8   |
 * | primary / surface        |  6,4  |  9,2   |
 * | primary / primary-soft   |  5,4  |  6,8   |
 * | on-peach / peach         |  9,1  |  8,0   |
 * | danger / surface         |  6,6  |  7,4   |
 * Reglas de uso: sobre `peach` y `sun` solo `on-peach`; sobre `primary` solo `on-primary`. Los iconos (color `fg`)
 * van sobre `surface` o `primary-soft`, nunca sobre `primary`: el botón primario los lleva en una insignia clara.
 */

const color = (value: string, oscuro: string, description: string): Variable => ({ type: "color", value, description, axis: "modo", values: { oscuro } });
const num = (value: number, description?: string): Variable => (description ? { type: "number", value, description } : { type: "number", value });

export const BROTE_VARIABLES: Record<string, Variable> = {
  "br.bg": color("#FFF8EF", "#101613", "Fondo de pantallas (crema)"),
  "br.surface": color("#FFFFFF", "#18201C", "Tarjetas, campos y barras"),
  "br.fg": color("#1F2A24", "#EEF5EF", "Texto principal e iconos"),
  "br.muted": color("#5C6B62", "#A3B3A8", "Texto secundario y bordes de controles"),
  "br.line": color("#EFE4D3", "#2A3630", "Divisores y bordes decorativos"),
  "br.primary": color("#1E6B4F", "#6FD3A8", "Verde bosque: acción principal"),
  "br.on-primary": color("#FFFFFF", "#0D1A14", "Texto sobre primary"),
  "br.primary-soft": color("#DDF1E7", "#1D3A2E", "Fondo suave de marca"),
  "br.peach": color("#FFB38A", "#E8956B", "Melocotón: insignias y avatares"),
  "br.on-peach": color("#3A1A08", "#1F0E04", "Texto sobre peach y sun"),
  "br.sun": color("#FFD66B", "#E8B94A", "Sol: logros"),
  "br.danger": color("#B42318", "#FF8C80", "Errores"),
  "br.shadow": color("rgba(31,42,36,0.08)", "rgba(0,0,0,0.4)", "Sombra suave de tarjetas (0 8 24)"),
  "br.font.display": { type: "string", value: "Bricolage Grotesque", description: "Títulos (700/800)" },
  "br.font.body": { type: "string", value: "Figtree", description: "Texto y controles (400/500/600)" },
  "br.text.size.display": num(40, "Título de bienvenida"),
  "br.text.size.h1": num(32, "Título de pantalla"),
  "br.text.size.h2": num(24, "Título de sección"),
  "br.text.size.h3": num(20, "Título de tarjeta"),
  "br.text.size.body": num(16, "Cuerpo y controles"),
  "br.text.size.sm": num(14, "Texto secundario"),
  "br.text.size.xs": num(12, "Etiquetas y antetítulos"),
  "br.text.leading.tight": num(1.1, "Interlineado de títulos grandes"),
  "br.text.leading.snug": num(1.3, "Interlineado de títulos de tarjeta"),
  "br.text.leading.normal": num(1.5, "Interlineado de cuerpo"),
  "br.text.tracking.display": num(-0.8, "Espaciado de títulos grandes (px)"),
  "br.text.tracking.normal": num(0, "Espaciado normal (px)"),
  "br.radius.md": num(12, "Casillas, campos pequeños"),
  "br.radius.lg": num(20, "Tarjetas y paneles"),
  "br.radius.pill": num(999, "Botones, chips y pastillas"),
  "br.space.1": num(4),
  "br.space.2": num(8),
  "br.space.3": num(12),
  "br.space.4": num(16),
  "br.space.5": num(24),
  "br.space.6": num(32),
};

export const BROTE_VARS: KitVars = {
  bg: "$br.bg",
  fg: "$br.fg",
  muted: "$br.muted",
  line: "$br.line",
  radius: "$br.radius.lg",
  space: "$br.space.4",
  titleFont: "$br.font.display",
  bodyFont: "$br.font.body",
  titleSize: "$br.text.size.h1",
};

/** Sombra suave de tarjetas y barras. */
export const SOFT_SHADOW = { x: 0, y: 8, blur: 24, color: "$br.shadow" };

/** Texto de cuerpo de Brote (Figtree 16, `fg`). */
export const bt = (id: string, text: string, props: Partial<JavNode> = {}): JavNode =>
  txt(id, text, { fontFamily: "$br.font.body", fontSize: "$br.text.size.body", lineHeight: "$br.text.leading.normal", color: "$br.fg", ...props });

/** Título de Brote (Bricolage Grotesque 700, `fg`). */
export const bh = (id: string, text: string, size: string, props: Partial<JavNode> = {}): JavNode =>
  txt(id, text, { fontFamily: "$br.font.display", fontSize: size, fontWeight: 700, lineHeight: "$br.text.leading.snug", color: "$br.fg", ...props });
