import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, SHADOW_FLOATING, small, t } from "../parts.ts";

/** Piezas comunes de los componentes de formularios, acciones y datos de Arc (carpeta `forms/`). */

export type Extra = Partial<JavNode>;

/** Raíz reutilizable de un componente: nombre `Arc/…` y `reusable`. */
export const root = (name: string, extra: Extra = {}): Extra => ({ name: `Arc/${name}`, reusable: true, ...extra });

/** Superficie flotante de Arc (popover, menú, panel): `surface-raised`, borde y `shadow-floating`. */
export const floating = (radius: number | string = "$arc.radius.panel"): Extra => ({ radius, fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_FLOATING });

/** Tarjeta en reposo: superficie con borde fino. */
export const card = (radius: number | string = "$arc.radius.panel"): Extra => ({ radius, fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } });

export const box = (id: string, name: string, w: number | "fill" | "hug", h: number | "fill" | "hug", extra: Extra = {}): JavNode => ({ id, type: "frame", name, width: w, height: h, ...extra });

/** Botón cuadrado de solo icono (fantasma salvo que `extra` diga otra cosa). */
export const iconBtn = (id: string, glyph: string, size = 32, color = "$arc.text-secondary", extra: Extra = {}): JavNode =>
  line(id, 0, [icon(`${id}-i`, glyph, 16, color)], { name: glyph, width: size, height: size, justify: "center", radius: Math.round(size * 0.4), ...extra });

/** Tecla (`Kbd`): borde fino y Geist Mono. */
export const kbd = (id: string, text: string): JavNode =>
  line(id, 0, [t(`${id}-t`, text, { fontFamily: "$arc.font.mono", fontSize: 11, letterSpacing: 0, color: "$arc.text-secondary" })], { name: "Kbd", height: 22, padding: [0, 6], radius: 6, fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1 } });

export const mono = (id: string, text: string, extra: Extra = {}): JavNode => t(id, text, { fontFamily: "$arc.font.mono", letterSpacing: 0, ...extra });
export const muted = (id: string, text: string, extra: Extra = {}): JavNode => t(id, text, { color: "$arc.text-muted", ...extra });
export const secondary = (id: string, text: string, extra: Extra = {}): JavNode => t(id, text, { color: "$arc.text-secondary", ...extra });

/** Opción de una lista desplegable: activa con `surface-muted`, seleccionada con check a la derecha. */
export const option = (id: string, text: string, o: { active?: boolean; selected?: boolean; glyph?: string; meta?: string; lead?: JavNode } = {}): JavNode =>
  line(
    id,
    "$arc.space.2",
    [
      ...(o.lead ? [o.lead] : []),
      ...(o.glyph ? [icon(`${id}-icon`, o.glyph, 16, "$arc.text-secondary")] : []),
      t(`${id}-label`, text, { width: "fill", maxLines: 1 }),
      ...(o.meta ? [small(`${id}-meta`, o.meta)] : []),
      ...(o.selected ? [icon(`${id}-check`, "check", 16, "$arc.foreground")] : []),
    ],
    { name: text, width: "fill", height: 36, padding: [0, 10], radius: 14, ...(o.active ? { fill: "$arc.surface-muted" } : {}) },
  );

/** Lista desplegable abierta bajo un campo. */
export const listbox = (id: string, children: JavNode[], extra: Extra = {}): JavNode => col(id, 2, children, { name: "Lista", width: "fill", padding: 5, ...floating(), ...extra });

/** Separador horizontal o vertical de 1px. */
export const rule = (id: string, vertical = false, color = "$arc.border"): JavNode => box(id, "Divisor", vertical ? 1 : "fill", vertical ? "fill" : 1, { fill: color });

/** Píldora con texto (contadores, etiquetas pequeñas). */
export const pill = (id: string, text: string, fill = "$arc.surface-muted", ink = "$arc.text-secondary", extra: Extra = {}): JavNode =>
  line(id, 4, [small(`${id}-t`, text, { color: ink, fontWeight: "$arc.text.weight.medium" })], { name: text, height: 22, padding: [0, 8], radius: "$arc.radius.pill", fill, ...extra });

/** Avatar de iniciales a cualquier tamaño (los del kit solo tienen tres). */
export const initials = (id: string, text: string, size = 28, fill = "$arc.surface-muted", extra: Extra = {}): JavNode =>
  line(id, 0, [t(`${id}-t`, text, { fontSize: Math.max(10, Math.round(size * 0.36)), fontWeight: "$arc.text.weight.medium", letterSpacing: 0, lineHeight: 1 })], {
    name: "Avatar",
    width: size,
    height: size,
    justify: "center",
    radius: "$arc.radius.pill",
    fill,
    stroke: { color: "$arc.border", width: 1 },
    ...extra,
  });

/** Degradado (el tipo heredado de `fill` es `string`; en ejecución acepta el objeto). */
export const gradient = (from: string, to: string, angle = 135): string => ({ type: "linear", angle, stops: [from, to] }) as unknown as string;

/** Imagen de relleno sin archivo: degradado de marca de Arc con un icono centrado. */
export const picture = (id: string, w: number | "fill", h: number | "fill", glyph = "image", angle = 135, extra: Extra = {}): JavNode =>
  line(id, 0, [icon(`${id}-i`, glyph, 24, "$arc.gradient-foreground")], { name: "Imagen", width: w, height: h, justify: "center", fill: gradient("$arc.gradient-from", "$arc.gradient-to", angle), ...extra });
