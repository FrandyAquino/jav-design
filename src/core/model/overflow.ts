/**
 * Lector y escritor únicos de `overflow` y `clip` (spec 017 · D1). `clip: true` sigue siendo la forma canónica
 * de recortar (los documentos y kits actuales no cambian); el scroll se guarda en `overflow`, que manda sobre
 * `clip` si está. Nadie fuera de aquí debería inspeccionar `clip` ni `overflow` crudos.
 */
import type { NodeProps, NodeType, Overflow } from "./types.ts";

/** Todos los modos, en el orden del Inspector. */
export const OVERFLOWS: readonly Overflow[] = ["visible", "hidden", "scroll-y", "scroll-x", "scroll"];

export type ScrollAxis = "x" | "y" | "both";

/** Lo que leen estas funciones: las props de desbordamiento y, si se sabe, el tipo del nodo. */
export type OverflowSource = Pick<NodeProps, "overflow" | "clip"> & { type?: NodeType };

const MODES: ReadonlySet<unknown> = new Set(OVERFLOWS);

const isScroll = (mode: Overflow) => mode === "scroll" || mode === "scroll-x" || mode === "scroll-y";

/** Solo frames e instancias hacen scroll. Sin tipo (un patch de override) no se rebaja nada. */
const canScroll = (type: NodeType | undefined) => type === undefined || type === "frame" || type === "instance";

/**
 * Modo efectivo: `overflow` (si es válido) > `clip: true` > visible. En un nodo que no es frame ni instancia,
 * los modos de scroll se leen como `"hidden"` (el modelo los acepta, el render no).
 */
export function overflowOf(node: OverflowSource): Overflow {
  const raw = node.overflow;
  const mode: Overflow = MODES.has(raw) ? (raw as Overflow) : node.clip === true ? "hidden" : "visible";
  return isScroll(mode) && !canScroll(node.type) ? "hidden" : mode;
}

/** Eje de scroll, o `null` si el nodo no hace scroll. */
export function scrollAxisOf(node: OverflowSource): ScrollAxis | null {
  switch (overflowOf(node)) {
    case "scroll-x":
      return "x";
    case "scroll-y":
      return "y";
    case "scroll":
      return "both";
    default:
      return null;
  }
}

/** Recorta lo que sobresale: `hidden` o cualquier scroll. */
export function clipsContent(node: OverflowSource): boolean {
  return overflowOf(node) !== "visible";
}

/**
 * Patch para pasar a `mode` en la forma canónica. `inherited` = lo que valdría sin las props propias (la raíz
 * del componente en una instancia, el nodo del componente en un override); por defecto `"visible"`.
 * - visible → `{ overflow: null, clip: null }` (o `{ overflow: "visible" }` si lo heredado no es visible)
 * - hidden → `{ clip: true, overflow: null }` (o `{ overflow: "hidden" }` si lo heredado es un scroll)
 * - scroll* → `{ overflow: mode, clip: null }`
 */
export function overflowPatch(mode: Overflow, inherited: Overflow = "visible"): { overflow: Overflow | null; clip: true | null } {
  if (mode === "visible") return { overflow: inherited === "visible" ? null : "visible", clip: null };
  if (mode === "hidden") return isScroll(inherited) ? { overflow: "hidden", clip: null } : { overflow: null, clip: true };
  return { overflow: mode, clip: null };
}
