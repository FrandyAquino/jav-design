import type { JavNode, Shadow, Stroke } from "../../../model/types.ts";
import { line, small, t } from "../parts.ts";

/**
 * Piezas de los «pósteres» de los componentes especiales de Arc: Jav no anima ni dibuja trazados, así que cada
 * pieza es un fotograma fijo hecho con degradados, elipses, desenfoque, sombras en capas y rotaciones.
 */

type Stop = string | { color: string; position: number };

// `fill`, `stroke` y `shadow` aún tienen el tipo heredado de una sola capa; en ejecución aceptan capas y degradados (spec 012).
export const lin = (stops: Stop[], angle = 135): string => ({ type: "linear", angle, stops }) as unknown as string;
export const rad = (stops: Stop[], center: [number, number] = [0.5, 0.5], size: [number, number] = [0.5, 0.5]): string => ({ type: "radial", stops, center, size }) as unknown as string;
export const con = (stops: Stop[], angle = 0): string => ({ type: "angular", angle, stops }) as unknown as string;
export const layers = (...fills: string[]): string => fills as unknown as string;
export const shadows = (...list: Shadow[]): Shadow => list as unknown as Shadow;
export const strokes = (...list: Stroke[]): Stroke => list as unknown as Stroke;

/** Parada dura: el mismo color de `a` a `b` (sectores de ruletas y anillos). */
export const band = (color: string, a: number, b: number): Stop[] => [{ color, position: a }, { color, position: b }];

/** Anillo de progreso: el color hasta `p` (0–1) y la pista después. */
export const sweep = (color: string, p: number, track: string): string => con([...band(color, 0, p), ...band(track, p, 1)]);

const PHOTOS: [string[], number][] = [
  [["#FAD7A0", "#F08A7E", "#7E5BB5"], 165],
  [["#BDEBEA", "#3F8FCB", "#1B3A6B"], 170],
  [["#E1EDB8", "#73AD6C", "#2A563F"], 170],
  [["#FCE6C4", "#E3A266", "#94553A"], 170],
  [["#D7CBF6", "#7465D2", "#28214F"], 170],
  [["#FFF3C2", "#FFC25C", "#EE7448"], 150],
  [["#FBD3E1", "#E0779E", "#6E2E5B"], 160],
  [["#D6E4F0", "#8DA9C4", "#3B4F66"], 175],
];

/** «Foto» decorativa: degradado de paisaje con un brillo suave arriba a la izquierda. Sin imágenes remotas. */
export const photo = (i: number): string => {
  const [stops, angle] = PHOTOS[i % PHOTOS.length];
  return layers(rad(["rgba(255,255,255,0.5)", "rgba(255,255,255,0)"], [0.28, 0.2], [0.55, 0.45]), lin(stops, angle));
};

/** Fondo de escena colorido para el vidrio: manchas radiales sobre un degradado. */
export const SCENE = layers(
  rad(["rgba(255,170,120,0.9)", "rgba(255,170,120,0)"], [0.15, 0.85], [0.55, 0.6]),
  rad(["rgba(120,200,255,0.85)", "rgba(120,200,255,0)"], [0.85, 0.2], [0.6, 0.6]),
  lin(["#7F6BD8", "#C77DB8", "#F3A683"], 150),
);

/** Superficie con opacidad: se adapta a Claro/Oscuro y deja ver el fondo desenfocado. */
export const veil = (color: string, opacity: number): string => ({ type: "solid", color, opacity }) as unknown as string;

export const GLASS: Partial<JavNode> = {
  fill: veil("$arc.surface", 0.62),
  backdropBlur: 24,
  stroke: { color: "rgba(255,255,255,0.45)", width: 1 },
  shadow: shadows({ x: 0, y: 12, blur: 32, color: "rgba(20,10,40,0.22)" }, { x: 0, y: 1, blur: 0, color: "rgba(255,255,255,0.5)", inset: true }),
};

export const CARD: Partial<JavNode> = { radius: "$arc.radius.panel", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } };

/** Frame posicionado (dentro de un padre con `layout: "none"`). */
export const box = (id: string, x: number, y: number, width: number, height: number, extra: Partial<JavNode> = {}): JavNode => ({ id, type: "frame", name: "Capa", x, y, width, height, ...extra });
export const oval = (id: string, x: number, y: number, width: number, height: number, fill: string, extra: Partial<JavNode> = {}): JavNode => ({ id, type: "ellipse", name: "Óvalo", x, y, width, height, fill, ...extra });
/** Lienzo libre reutilizable: el póster de cada componente. */
export const stage = (id: string, name: string, width: number, height: number, children: JavNode[], extra: Partial<JavNode> = {}): JavNode => ({ id, type: "frame", name, reusable: true, width, height, layout: "none", clip: true, children, ...extra });
/** Texto posicionado. */
export const at = (node: JavNode, x: number, y: number): JavNode => ({ ...node, x, y });

export const mono = (id: string, text: string, extra: Partial<JavNode> = {}) => t(id, text, { fontFamily: "$arc.font.mono", fontSize: 12, letterSpacing: 0, ...extra });
export const display = (id: string, text: string, size: number | string, extra: Partial<JavNode> = {}) =>
  t(id, text, { fontFamily: "$arc.font.display", fontSize: size, fontWeight: "$arc.text.weight.medium", letterSpacing: -0.6, lineHeight: "$arc.text.leading.display", ...extra });
export const pill = (id: string, text: string, extra: Partial<JavNode> = {}, ink = "$arc.foreground"): JavNode =>
  line(id, 0, [small(`${id}-t`, text, { fontWeight: "$arc.text.weight.medium", color: ink })], { name: text, height: 24, padding: [0, 10], radius: 999, fill: "$arc.surface-muted", ...extra });
export const button = (id: string, ref: string, text: string, extra: Partial<JavNode> = {}): JavNode => ({ id, type: "instance", ref, overrides: { [`${ref}-label`]: { text } }, ...extra });
export const spacer = (id: string): JavNode => ({ id, type: "frame", name: "Hueco", width: "fill", height: 1 });
/** Círculo con un icono centrado. */
export const disc = (id: string, size: number, fill: string, glyph: string, ink: string, extra: Partial<JavNode> = {}): JavNode => ({
  id, type: "frame", name: glyph, width: size, height: size, layout: "horizontal", align: "center", justify: "center", radius: 999, fill,
  children: [{ id: `${id}-icon`, type: "icon", icon: glyph, width: Math.round(size * 0.45), height: Math.round(size * 0.45), color: ink }],
  ...extra,
});
export const monogram = (id: string, letter: string, fill: string, size = 28, ink = "#FFFFFF", radius: number = 999): JavNode => ({
  id, type: "frame", name: "Marca", width: size, height: size, layout: "horizontal", align: "center", justify: "center", radius, fill,
  children: [t(`${id}-l`, letter, { fontSize: Math.round(size * 0.46), fontWeight: "$arc.text.weight.medium", letterSpacing: 0, lineHeight: 1, color: ink })],
});
