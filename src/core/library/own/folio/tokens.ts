import type { JavNode, Variable } from "../../../model/types.ts";
import { txt, type KitVars } from "../parts.ts";

/**
 * Folio (spec 033 · D13): editorial, papel y tinta, sereno. Variables `fo.*` en el eje «Modo» (Claro = `value`,
 * Oscuro = `values.oscuro`).
 *
 * Contraste WCAG (Claro · Oscuro), comprobado en tests/core/library/own/folio.test.ts:
 * | Par                      | Claro | Oscuro |
 * |--------------------------|-------|--------|
 * | ink / paper              | 15,5  | 15,8   |
 * | muted / paper            |  5,4  |  7,9   |
 * | muted / surface          |  5,9  |  7,3   | (la spec dice 6,0; medido 5,95)
 * | on-accent / accent       |  6,4  |  6,9   |
 * | accent / surface         |  6,2  |  6,8   | (la spec dice 6,3; medido 6,25)
 * | accent / accent-soft     |  5,1  |  5,7   |
 * | danger / surface         |  7,2  |  7,6   | (la spec dice 7,3; medido 7,25)
 * | olive / surface          |  6,9  |  9,1   | (la spec dice 7,0; medido 6,95)
 * | accent / paper           |  5,7  |  7,3   |
 * | paper / olive            |  6,3  |  9,8   |
 * | paper / ink              | 15,5  | 15,8   |
 * | danger / paper           |  6,6  |  8,2   |
 * Reglas de uso: sobre `accent` solo `on-accent`; los iconos (color `ink`) nunca van sobre `accent`: el botón
 * primario los lleva en una caja `surface` (una instancia intercambiable no admite color propio · 031 D3).
 */

const color = (value: string, oscuro: string, description: string): Variable => ({ type: "color", value, description, axis: "modo", values: { oscuro } });
const num = (value: number, description?: string): Variable => (description ? { type: "number", value, description } : { type: "number", value });

export const FOLIO_VARIABLES: Record<string, Variable> = {
  "fo.paper": color("#F7F2E8", "#16130F", "Fondo (papel)"),
  "fo.surface": color("#FFFDF8", "#1F1B16", "Tarjetas, campos y bloques"),
  "fo.ink": color("#1E1A15", "#F3ECE0", "Texto principal e iconos (tinta)"),
  "fo.muted": color("#6B6157", "#B3A898", "Texto secundario"),
  "fo.line": color("#E4DACA", "#3A332B", "Bordes y divisores"),
  "fo.accent": color("#A63D1C", "#F0875C", "Terracota: acción principal y antetítulos"),
  "fo.on-accent": color("#FFFFFF", "#1E1A15", "Texto sobre accent"),
  "fo.accent-soft": color("#F6E2D6", "#3B2419", "Fondo suave de terracota e imágenes"),
  "fo.olive": color("#4F5E2E", "#B5C47E", "Oliva: éxito, etiquetas y avatares"),
  "fo.danger": color("#A3242F", "#FF8A8F", "Errores"),
  "fo.font.display": { type: "string", value: "Fraunces", description: "Títulos (600; cita en cursiva 400)" },
  "fo.font.body": { type: "string", value: "Instrument Sans", description: "Texto y UI (400/500/600)" },
  "fo.text.size.display": num(56, "Título de portada"),
  "fo.text.size.h1": num(40, "Título de página"),
  "fo.text.size.h2": num(30, "Título de sección"),
  "fo.text.size.h3": num(22, "Título de tarjeta y marca"),
  "fo.text.size.lg": num(18, "Entradilla"),
  "fo.text.size.body": num(16, "Cuerpo y controles"),
  "fo.text.size.sm": num(14, "Texto secundario"),
  "fo.text.size.xs": num(12, "Antetítulos y etiquetas"),
  "fo.text.leading.display": num(1.05, "Interlineado de portada"),
  "fo.text.leading.tight": num(1.2, "Interlineado de títulos"),
  "fo.text.leading.normal": num(1.45, "Interlineado de UI"),
  "fo.text.leading.relaxed": num(1.65, "Interlineado de lectura"),
  "fo.text.tracking.display": num(-1.2, "Espaciado de portada (px)"),
  "fo.text.tracking.title": num(-0.4, "Espaciado de títulos (px)"),
  "fo.text.tracking.normal": num(0, "Espaciado normal (px)"),
  "fo.text.tracking.caps": num(1.2, "Espaciado de antetítulos en mayúsculas (px)"),
  "fo.radius.sm": num(3, "Etiquetas y cajas pequeñas"),
  "fo.radius.md": num(6, "Botones y campos"),
  "fo.radius.lg": num(10, "Tarjetas y bloques"),
  "fo.space.1": num(4),
  "fo.space.2": num(8),
  "fo.space.3": num(12),
  "fo.space.4": num(16),
  "fo.space.5": num(24),
  "fo.space.6": num(32),
  "fo.space.7": num(48),
};

export const FOLIO_VARS: KitVars = {
  bg: "$fo.paper",
  fg: "$fo.ink",
  muted: "$fo.muted",
  line: "$fo.line",
  radius: "$fo.radius.lg",
  space: "$fo.space.4",
  titleFont: "$fo.font.display",
  bodyFont: "$fo.font.body",
  titleSize: "$fo.text.size.h2",
};

/** Texto de Folio (Instrument Sans 16, `ink`). */
export const ft = (id: string, text: string, props: Partial<JavNode> = {}): JavNode =>
  txt(id, text, { fontFamily: "$fo.font.body", fontSize: "$fo.text.size.body", lineHeight: "$fo.text.leading.normal", color: "$fo.ink", ...props });

/** Título de Folio (Fraunces 600, `ink`, tracking de título). */
export const fh = (id: string, text: string, size: string, props: Partial<JavNode> = {}): JavNode =>
  txt(id, text, {
    fontFamily: "$fo.font.display",
    fontSize: size,
    fontWeight: 600,
    lineHeight: "$fo.text.leading.tight",
    letterSpacing: "$fo.text.tracking.title",
    color: "$fo.ink",
    ...props,
  });

/** Antetítulo: Instrument Sans 12 en mayúsculas, tracking `caps`, terracota. */
export const eyebrow = (id: string, text: string, props: Partial<JavNode> = {}): JavNode =>
  ft(id, text, {
    name: "Antetítulo",
    fontSize: "$fo.text.size.xs",
    fontWeight: 600,
    lineHeight: 1.3,
    letterSpacing: "$fo.text.tracking.caps",
    textTransform: "uppercase",
    color: "$fo.accent",
    ...props,
  });
