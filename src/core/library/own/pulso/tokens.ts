import type { JavNode, Variable } from "../../../model/types.ts";
import { txt, type KitVars } from "../parts.ts";

/**
 * Pulso (spec 033 · D13): técnico, denso, preciso. Grafito y lima; Space Grotesk para títulos y controles,
 * JetBrains Mono para datos. Variables `pu.*` en el eje «Modo» (Claro = `value`, Oscuro = `values.oscuro`).
 *
 * Contraste WCAG (Claro · Oscuro), comprobado en tests/core/library/own/pulso.test.ts:
 * | Par                  | Claro | Oscuro |
 * |----------------------|-------|--------|
 * | fg / bg              | 17,1  | 16,1   |
 * | muted / bg           |  5,5  |  6,5   |
 * | muted / surface      |  5,9  |  6,0   |  (D13 dice 6,1: medido 6,047)
 * | on-accent / accent   |  7,1  | 12,9   |
 * | accent / surface     |  7,1  | 12,0   |
 * | ok / surface         |  5,0  | 10,4   |
 * | warn / surface       |  4,9  | 11,8   |
 * | err / surface        |  6,5  |  6,6   |
 * | info / surface       |  6,7  |  7,1   |
 * Reglas de uso: los colores de estado (`ok`, `warn`, `err`, `info`) como texto solo sobre `surface`; sobre
 * `accent` solo `on-accent`. Los iconos (color `fg`) nunca van sobre `accent`: el botón sólido los lleva en una
 * pastilla `surface` (un icono intercambiable no admite color propio · 031 D3).
 */

const color = (value: string, oscuro: string, description: string): Variable => ({ type: "color", value, description, axis: "modo", values: { oscuro } });
const num = (value: number, description?: string): Variable => (description ? { type: "number", value, description } : { type: "number", value });

export const PULSO_VARIABLES: Record<string, Variable> = {
  "pu.bg": color("#F4F6F8", "#0B0D10", "Fondo de la aplicación"),
  "pu.surface": color("#FFFFFF", "#13161B", "Paneles, tarjetas, tablas y campos"),
  "pu.surface-2": color("#EEF1F4", "#1A1E24", "Cabeceras de tabla, elemento activo, teclas"),
  "pu.fg": color("#0F1419", "#E6EAF0", "Texto principal e iconos"),
  "pu.muted": color("#5A6573", "#8B96A5", "Texto secundario, etiquetas y marcadores"),
  "pu.line": color("#DCE1E7", "#262B33", "Bordes y divisores"),
  "pu.accent": color("#3F6212", "#A3E635", "Lima: acción principal y selección"),
  "pu.on-accent": color("#FFFFFF", "#0B0D10", "Texto sobre accent"),
  "pu.ok": color("#15803D", "#4ADE80", "Estado operativo"),
  "pu.warn": color("#A16207", "#FACC15", "Estado degradado o aviso"),
  "pu.err": color("#B91C1C", "#F87171", "Error o caída"),
  "pu.info": color("#1D4ED8", "#60A5FA", "Información"),
  "pu.shadow": color("rgba(0,0,0,0.12)", "rgba(0,0,0,0.5)", "Sombra del toast (0 8 24)"),
  "pu.font.ui": { type: "string", value: "Space Grotesk", description: "Títulos y controles (500/600)" },
  "pu.font.mono": { type: "string", value: "JetBrains Mono", description: "Datos, ids, métricas y etiquetas (400/500)" },
  "pu.text.size.h1": num(28, "Título de pantalla"),
  "pu.text.size.h2": num(20, "Título de sección"),
  "pu.text.size.h3": num(16, "Título de panel"),
  "pu.text.size.body": num(13, "Cuerpo y controles md"),
  "pu.text.size.sm": num(12, "Datos y controles sm"),
  "pu.text.size.xs": num(11, "Solo etiquetas en mayúsculas con tracking y teclas; datos y registro en sm"),
  "pu.text.size.metric": num(24, "Valor de una métrica"),
  "pu.text.leading.tight": num(1.15, "Interlineado de títulos y métricas"),
  "pu.text.leading.normal": num(1.4, "Interlineado de cuerpo"),
  "pu.text.tracking.title": num(-0.3, "Espaciado de títulos (px)"),
  "pu.text.tracking.normal": num(0, "Espaciado normal (px)"),
  "pu.text.tracking.caps": num(0.6, "Espaciado de etiquetas en mayúsculas (px)"),
  "pu.radius.xs": num(2, "Teclas y pastillas de icono"),
  "pu.radius.sm": num(4, "Botones, campos y elementos laterales"),
  "pu.radius.md": num(6, "Tarjetas, paneles y toast"),
  "pu.space.1": num(2),
  "pu.space.2": num(4),
  "pu.space.3": num(8),
  "pu.space.4": num(12),
  "pu.space.5": num(16),
  "pu.space.6": num(24),
};

export const PULSO_VARS: KitVars = {
  bg: "$pu.bg",
  fg: "$pu.fg",
  muted: "$pu.muted",
  line: "$pu.line",
  radius: "$pu.radius.md",
  space: "$pu.space.5",
  titleFont: "$pu.font.ui",
  bodyFont: "$pu.font.ui",
  titleSize: "$pu.text.size.h1",
};

/** Sombra del toast (lo único con sombra en Pulso). */
export const TOAST_SHADOW = { x: 0, y: 8, blur: 24, color: "$pu.shadow" };

/** Texto de interfaz de Pulso (Space Grotesk 13, `fg`). */
export const ut = (id: string, text: string, props: Partial<JavNode> = {}): JavNode =>
  txt(id, text, { fontFamily: "$pu.font.ui", fontSize: "$pu.text.size.body", lineHeight: "$pu.text.leading.normal", color: "$pu.fg", ...props });

/** Dato en mono (JetBrains Mono 12, `fg`). */
export const mt = (id: string, text: string, props: Partial<JavNode> = {}): JavNode =>
  txt(id, text, { fontFamily: "$pu.font.mono", fontSize: "$pu.text.size.sm", lineHeight: "$pu.text.leading.normal", color: "$pu.fg", ...props });

/** Etiqueta mono en mayúsculas (11, tracking caps, `muted`): cabeceras de tabla, rótulos de métricas. */
export const caps = (id: string, text: string, props: Partial<JavNode> = {}): JavNode =>
  mt(id, text, { fontSize: "$pu.text.size.xs", fontWeight: 500, letterSpacing: "$pu.text.tracking.caps", textTransform: "uppercase", color: "$pu.muted", ...props });
