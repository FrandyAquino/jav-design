import { BLEND_MODES, type JavNode } from "../model/types.ts";

/**
 * Decisiones de CSS que comparten el lienzo (`style.ts`, `paint.ts`) y los exportadores (HTML y React + Tailwind):
 * si cambian, cambian a la vez en lo que se ve y en lo que se exporta.
 */

/** Píxeles con dos decimales como mucho. */
export const px = (n: number) => `${Math.round(n * 100) / 100}px`;

const BLENDS: ReadonlySet<string> = new Set(BLEND_MODES);
/** Modo de fusión válido y distinto de "normal" (un documento manipulado no puede colar otra cosa en el CSS ni en una clase). */
export const blendOf = (v: unknown): string | null => (typeof v === "string" && v !== "normal" && BLENDS.has(v) ? v : null);

/**
 * Borde y sombra en su forma de siempre (un objeto cada uno, sin claves nuevas): se pintan y se exportan con el
 * código anterior para que el CSS y el TSX de los documentos existentes no cambien ni un byte.
 */
export function legacyEdges(node: JavNode): boolean {
  const { stroke, shadow } = node as { stroke?: unknown; shadow?: unknown };
  const plain = (v: unknown, keys: string[]) =>
    v === undefined || (!!v && typeof v === "object" && !Array.isArray(v) && !keys.some((k) => Object.hasOwn(v, k)));
  return plain(stroke, ["align", "style", "visible", "boxEdge"]) && plain(shadow, ["inset", "visible"]);
}

/** `fill` en su forma simple (un color, un degradado CSS o `$variable`), o undefined si es una capa o una lista. */
export const simpleFill = (node: JavNode): string | undefined => {
  const fill = (node as { fill?: unknown }).fill;
  return typeof fill === "string" ? fill : undefined;
};

/** Una sombra `box-shadow` interior. */
export const isInset = (shadow: string) => shadow.startsWith("inset ");
