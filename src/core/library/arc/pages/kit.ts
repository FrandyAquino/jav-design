import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_FLOATING, SHADOW_RAISED, small, t } from "../parts.ts";
import { button, heading, use } from "../blocks/shell.ts";

/**
 * Piezas compartidas por los bloques de páginas de Arc (auth, cuenta, desarrollo, facturación, comercio,
 * contenido y soporte). Los bloques se componen con instancias del kit base para no disparar el número de nodos.
 */

export { button, heading, use };

// `fill` aún tiene el tipo heredado de un color; en ejecución acepta capas y degradados (spec 012).
export const paint = (value: unknown): string => value as string;
export const gradient = (from: string, to: string, angle = 100): string => paint({ type: "linear", angle, stops: [from, to] });
export const BRAND = gradient("$arc.gradient-from", "$arc.gradient-to");
export const BRAND_SOFT = gradient("$arc.gradient-soft-from", "$arc.gradient-soft-to", 135);
/** Relleno translúcido (cristal): color con opacidad de capa. */
export const glass = (color = "$arc.surface", opacity = 0.72): string => paint({ type: "solid", color, opacity });

export const display = (id: string, text: string, size = "$arc.text.size.3xl", tracking = -1.08, extra: Partial<JavNode> = {}) =>
  t(id, text, { fontFamily: "$arc.font.display", fontSize: size, fontWeight: "$arc.text.weight.medium", letterSpacing: tracking, lineHeight: "$arc.text.leading.display", ...extra });
export const lead = (id: string, text: string, width: number | "fill" = "fill", extra: Partial<JavNode> = {}) => t(id, text, { color: "$arc.text-secondary", width, ...extra });
export const mono = (id: string, text: string, extra: Partial<JavNode> = {}) => t(id, text, { fontFamily: "$arc.font.mono", fontSize: 13, letterSpacing: 0, ...extra });
export const muted = (id: string, text: string, extra: Partial<JavNode> = {}) => t(id, text, { color: "$arc.text-secondary", ...extra });

/** Tarjeta raíz de un bloque: reutilizable, radio de superficie y borde. */
export const blockCard = (id: string, name: string, width: number, children: JavNode[], extra: Partial<JavNode> = {}): JavNode =>
  col(id, "$arc.space.5", children, { name: `Arc/Block/${name}`, reusable: true, width, padding: "$arc.space.6", radius: "$arc.radius.surface", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RAISED, ...extra });

/** Sección de página (marketing o pantalla completa) de 1200 de ancho sobre el fondo. */
export const pageBlock = (id: string, name: string, children: JavNode[], extra: Partial<JavNode> = {}): JavNode =>
  col(id, "$arc.space.8", children, { name: `Arc/Block/${name}`, reusable: true, width: 1200, padding: [72, 64], fill: "$arc.background", ...extra });

/** Panel interior: superficie con borde y radio de panel. */
export const panel = (id: string, children: JavNode[], extra: Partial<JavNode> = {}): JavNode =>
  col(id, "$arc.space.4", children, { width: "fill", padding: "$arc.space.5", radius: "$arc.radius.panel", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, ...extra });

export const floating = (extra: Partial<JavNode> = {}): Partial<JavNode> => ({ radius: "$arc.radius.panel", fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_FLOATING, ...extra });

/** Título y descripción con acción opcional a la derecha. */
export const head = (id: string, title: string, description: string, ...actions: JavNode[]): JavNode =>
  line(id, "$arc.space.4", [
    col(`${id}-copy`, 4, [heading(`${id}-title`, title), ...(description ? [muted(`${id}-description`, description, { width: "fill" })] : [])], { width: "fill" }),
    ...actions,
  ], { width: "fill", align: "start" });

export const subhead = (id: string, title: string, description = "", ...actions: JavNode[]): JavNode =>
  line(id, "$arc.space.3", [
    col(`${id}-copy`, 2, [medium(`${id}-title`, title, { fontSize: "$arc.text.size.base" }), ...(description ? [small(`${id}-description`, description, { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary", width: "fill" })] : [])], { width: "fill" }),
    ...actions,
  ], { width: "fill" });

export const rule = (id: string, color = "$arc.border-subtle"): JavNode => ({ id, type: "frame", name: "Divisor", width: "fill", height: 1, fill: color });
export const spacer = (id: string): JavNode => ({ id, type: "frame", name: "Hueco", width: "fill", height: 1 });
export const dot = (id: string, color: string, size = 8): JavNode => ({ id, type: "ellipse", name: "Punto", width: size, height: size, fill: color });
export const box = (id: string, name: string, width: number | "fill", height: number | "fill", fill: string, extra: Partial<JavNode> = {}): JavNode => ({ id, type: "frame", name, width, height, fill, ...extra });

/** Divisor con texto en medio («o»). */
export const orRule = (id: string, text = "o"): JavNode =>
  line(id, "$arc.space.3", [rule(`${id}-l`, "$arc.border"), small(`${id}-text`, text), rule(`${id}-r`, "$arc.border")], { width: "fill" });

export const face = (id: string, text: string, size = 32, fill = "$arc.surface-muted"): JavNode => ({
  id,
  type: "frame",
  name: "Avatar",
  width: size,
  height: size,
  layout: "horizontal",
  align: "center",
  justify: "center",
  radius: 999,
  fill,
  stroke: { color: "$arc.border", width: 1 },
  children: [small(`${id}-text`, text, { fontSize: size < 30 ? 10 : size > 48 ? 18 : 12, fontWeight: "$arc.text.weight.medium", color: "$arc.foreground" })],
});

export const iconBox = (id: string, glyph: string, size = 36, fill = "$arc.surface-muted", color = "$arc.foreground"): JavNode => ({
  id,
  type: "frame",
  name: "Icono",
  width: size,
  height: size,
  layout: "horizontal",
  align: "center",
  justify: "center",
  radius: Math.round(size / 3),
  fill,
  children: [icon(`${id}-icon`, glyph, Math.round(size / 2), color)],
});

/** Marca de servicio de terceros: círculo de color con la inicial. */
export const brandMark = (id: string, letter: string, color: string, size = 20): JavNode => ({
  id,
  type: "frame",
  name: "Marca",
  width: size,
  height: size,
  layout: "horizontal",
  align: "center",
  justify: "center",
  radius: Math.round(size * 0.3),
  fill: color,
  children: [t(`${id}-letter`, letter, { fontSize: Math.round(size * 0.5), fontWeight: "$arc.text.weight.medium", letterSpacing: 0, lineHeight: 1, color: "$arc.background" })],
});

export const kbd = (id: string, text: string): JavNode => line(id, 0, [small(`${id}-text`, text, { fontSize: 11 })], { name: "Tecla", height: 20, padding: [0, 6], radius: 6, fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } });

/** Píldora de filtro; activa con relleno inverso suave. */
export const chip = (id: string, text: string, active = false, count?: string): JavNode =>
  line(id, 6, [t(`${id}-label`, text, { color: active ? "$arc.foreground" : "$arc.text-secondary", ...(active ? { fontWeight: "$arc.text.weight.medium" } : {}) }), ...(count ? [small(`${id}-count`, count)] : [])], {
    name: text,
    height: 32,
    padding: [0, 12],
    radius: "$arc.radius.pill",
    ...(active ? { fill: "$arc.surface-muted", stroke: { color: "$arc.border-strong", width: 1 } } : { stroke: { color: "$arc.border", width: 1 } }),
  });

export type Tone = "neutral" | "info" | "success" | "warning" | "danger";
export const badge = (id: string, tone: Tone, text: string): JavNode => {
  const ref = tone === "neutral" ? "arc-badge" : `arc-badge-${tone}`;
  return use(id, ref, { [`${ref}-label`]: { text } });
};

/** Input del kit sin etiqueta ni ayuda; `placeholder` lo pinta apagado. */
export const input = (id: string, value: string, opts: { label?: string; hint?: string; placeholder?: boolean; width?: number | "fill" } = {}): JavNode =>
  use(id, "arc-input", {
    "arc-input-label": opts.label ? { text: opts.label } : { visible: false },
    "arc-input-value": opts.placeholder ? { text: value, color: "$arc.text-muted" } : { text: value },
    "arc-input-hint": opts.hint ? { text: opts.hint } : { visible: false },
  }, { width: opts.width ?? "fill" });

export const select = (id: string, value: string, labelText?: string, width: number | "fill" = "fill"): JavNode =>
  use(id, "arc-select", { "arc-select-label": labelText ? { text: labelText } : { visible: false }, "arc-select-value": { text: value } }, { width });

export const search = (id: string, value: string, width: number | "fill" = "fill", kbdText?: string): JavNode =>
  use(id, "arc-search", { "arc-search-value": { text: value }, "arc-search-kbd": kbdText ? { visible: true } : { visible: false }, ...(kbdText ? { "arc-search-kbd-text": { text: kbdText } } : {}) }, { width });

export const avatar = (id: string, initials: string, size: "sm" | "md" | "lg" = "md"): JavNode => {
  const ref = size === "md" ? "arc-avatar" : `arc-avatar-${size}`;
  return use(id, ref, { [`${ref}-initials`]: { text: initials } });
};

/** Casilla visual pequeña (18×18). */
export const tick = (id: string, on: boolean): JavNode => ({
  id,
  type: "frame",
  name: on ? "Marcada" : "Sin marcar",
  width: 18,
  height: 18,
  layout: "horizontal",
  align: "center",
  justify: "center",
  radius: 5,
  ...(on ? { fill: "$arc.control-fill" } : { fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 } }),
  children: on ? [icon(`${id}-icon`, "check", 12, "$arc.control-glyph")] : [],
});

/** Barra de progreso: pista de ancho fijo y relleno proporcional. */
export const meter = (id: string, width: number, ratio: number, color = "$arc.accent", height = 6): JavNode => ({
  id,
  type: "frame",
  name: "Medidor",
  width,
  height,
  layout: "horizontal",
  radius: 999,
  fill: "$arc.track",
  clip: true,
  children: [box(`${id}-fill`, "Relleno", Math.max(0, Math.round(width * ratio)), "fill", color, { radius: 999 })],
});

/** Fila etiqueta / valor. */
export const kv = (id: string, left: string, right: string, strong = false): JavNode =>
  line(id, "$arc.space.3", [t(`${id}-label`, left, { color: strong ? "$arc.foreground" : "$arc.text-secondary", width: "fill", ...(strong ? { fontWeight: "$arc.text.weight.medium" } : {}) }), t(`${id}-value`, right, strong ? { fontWeight: "$arc.text.weight.medium" } : {})], { name: left, width: "fill" });

/** Fila de lista con divisor arriba (salvo la primera). */
export const listRow = (id: string, name: string, children: JavNode[], first = false, extra: Partial<JavNode> = {}): JavNode =>
  line(id, "$arc.space.3", children, { name, width: "fill", padding: ["$arc.space.3", 0], ...(first ? {} : { stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }), ...extra });

/** Hueco de imagen: degradado suave con un icono centrado (sin imágenes remotas). */
export const photo = (id: string, width: number | "fill", height: number | "fill", fill: string = BRAND, glyph = "image", extra: Partial<JavNode> = {}): JavNode => ({
  id,
  type: "frame",
  name: "Imagen",
  width,
  height,
  layout: "horizontal",
  align: "center",
  justify: "center",
  radius: "$arc.radius.panel",
  fill,
  ...extra,
  children: glyph ? [icon(`${id}-icon`, glyph, 28, "$arc.gradient-foreground")] : [],
});

/** Botón de icono suelto (sin instancia), 32×32. */
export const iconBtn = (id: string, glyph: string, size = 32, color = "$arc.text-secondary", extra: Partial<JavNode> = {}): JavNode => ({
  id,
  type: "frame",
  name: "Botón de icono",
  width: size,
  height: size,
  layout: "horizontal",
  align: "center",
  justify: "center",
  radius: "$arc.radius.control",
  ...extra,
  children: [icon(`${id}-icon`, glyph, 16, color)],
});

/** Barra de botones al pie de una tarjeta, alineada a la derecha. */
export const actions = (id: string, children: JavNode[], leading?: JavNode): JavNode =>
  line(id, "$arc.space.2", [...(leading ? [leading] : []), spacer(`${id}-spacer`), ...children], { width: "fill" });

export const secondary = (id: string, text: string, extra: Partial<JavNode> = {}) => button(id, "arc-button-secondary", text, extra);
export const primary = (id: string, text: string, extra: Partial<JavNode> = {}) => button(id, "arc-button", text, extra);
export const ghost = (id: string, text: string, extra: Partial<JavNode> = {}) => button(id, "arc-button-ghost", text, extra);

/** Botón de proveedor (Google, GitHub) con su marca: marco propio para llevar el logotipo. */
export const providerButton = (id: string, letter: string, color: string, text: string): JavNode =>
  line(id, "$arc.space.2", [brandMark(`${id}-mark`, letter, color, 18), medium(`${id}-label`, text)], { name: text, width: "fill", height: 44, justify: "center", radius: "$arc.radius.control", fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 } });

/** Ranura de un código de un dígito. */
export const slot = (id: string, digit: string, state: "filled" | "active" | "empty" = "filled", size = 48): JavNode => ({
  id,
  type: "frame",
  name: "Dígito",
  width: size,
  height: size + 8,
  layout: "horizontal",
  align: "center",
  justify: "center",
  radius: 14,
  fill: "$arc.surface",
  stroke: state === "active" ? { color: "$arc.accent", width: 2 } : { color: state === "filled" ? "$arc.border-strong" : "$arc.border", width: 1 },
  children: digit ? [t(`${id}-digit`, digit, { fontFamily: "$arc.font.mono", fontSize: "$arc.text.size.xl", letterSpacing: 0 })] : state === "active" ? [box(`${id}-caret`, "Cursor", 2, 22, "$arc.accent")] : [],
});

export const codeSlots = (id: string, digits: string, size = 48): JavNode => {
  const cells = Array.from({ length: 6 }, (_, i) => slot(`${id}-${i}`, digits[i] ?? "", i < digits.length ? "filled" : i === digits.length ? "active" : "empty", size));
  return line(id, "$arc.space.2", [...cells.slice(0, 3), dot(`${id}-sep`, "$arc.border-strong", 6), ...cells.slice(3)], { name: "Código", justify: "center", width: "fill" });
};

/** Casilla del kit con su texto; sin descripción la oculta. */
export const checkbox = (id: string, on: boolean, labelText: string, description?: string): JavNode => {
  const ref = on ? "arc-checkbox" : "arc-checkbox-off";
  return use(id, ref, { [`${ref}-label`]: { text: labelText }, [`${ref}-description`]: description ? { text: description } : { visible: false } });
};

/** Interruptor del kit; sin texto oculta la etiqueta. */
export const toggle = (id: string, on: boolean, labelText?: string): JavNode => {
  const ref = on ? "arc-switch" : "arc-switch-off";
  return use(id, ref, { [`${ref}-label`]: labelText ? { text: labelText } : { visible: false } });
};
