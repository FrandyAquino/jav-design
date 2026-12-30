import type { Shader } from "./types.ts";

/** Lado del dibujo de un sombreador (px); la capa lo cubre sin deformarlo. */
export const SHADER_SIDE = 800;
export const MIN_SHADER_COLORS = 2;
export const MAX_SHADER_COLORS = 6;
/** Colores que usa cada dibujo de los que solo tienen fondo y tinta. */
const TWO_TONE: ReadonlySet<Shader> = new Set(["contour", "halftone"]);
/** Los colores que de verdad se ven: en dos tintas, el primero y el que pinta el trazo. */
export const effectiveIndexes = (shader: Shader, count: number): number[] =>
  !TWO_TONE.has(shader) || count <= 2 ? Array.from({ length: count }, (_, i) => i) : [0, shader === "halftone" ? count - 1 : 1];
export const effectiveColors = (shader: Shader, colors: readonly string[]): string[] => effectiveIndexes(shader, colors.length).map((i) => colors[i]!);
export const maxColorsOf = (shader: Shader): number => (TWO_TONE.has(shader) ? 2 : MAX_SHADER_COLORS);
export const MAX_SHADER_SEED = 9999;

/** Paleta de cada sombreador si no se indica otra. */
export const SHADER_DEFAULTS: Readonly<Record<Shader, readonly string[]>> = {
  mesh: ["#ff5c39", "#ffd6a5", "#7a3cff", "#1b1f5e"],
  aurora: ["#04101f", "#0b5c5a", "#4be3a4", "#d7ffe0"],
  smoke: ["#0c0c0e", "#3b3a40", "#b9b4ad", "#f4f0e8"],
  marble: ["#f5f1ea", "#d9cfc0", "#6b5b4b"],
  liquid: ["#0b0c10", "#8d93a1", "#ffffff"],
  silk: ["#2a0a3d", "#a0246a", "#ffb38a"],
  waves: ["#f6efe0", "#e4572e", "#17324d"],
  contour: ["#12231c", "#7fd1a0"],
  caustics: ["#023e58", "#0a8fb0", "#e8fbff"],
  ink: ["#f3ead8", "#e8452c", "#1a1a1a"],
  halftone: ["#fff3d6", "#d7263d"],
  holo: ["#b8f2ff", "#d9b8ff", "#ffc2e2", "#fff6b8"],
};
