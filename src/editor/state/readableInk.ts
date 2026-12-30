import { contrastRatio } from "../../core/render/contrast.ts";
import { resolveValue } from "../../core/render/resolve.ts";
import { defaultModes, modesAt } from "../../core/render/theme.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { nodeEl } from "../lib/dom.ts";

const INK = "#14131A";
const LIGHT_INK = "#FFFFFF";

/**
 * Color que se ve con esos fondos CSS calculados (`rgb()`/`rgba()`) uno sobre otro, el de arriba primero: se mezclan hasta
 * el primero opaco. null si ninguno lo es o alguno visible no se entiende.
 */
export function cssHex(...layers: string[]): string | null {
  const seen = [0, 0, 0];
  let left = 1;
  for (const css of layers) {
    const parts = /^rgba?\(([^)]+)\)$/.exec(css.trim())?.[1]?.split(/[\s,/]+/).filter(Boolean).map(Number);
    if (!parts || parts.length < 3 || parts.some((n) => !Number.isFinite(n))) return null;
    const alpha = Math.min(1, Math.max(0, parts[3] ?? 1));
    for (let i = 0; i < 3; i++) seen[i]! += parts[i]! * alpha * left;
    left *= 1 - alpha;
    if (left === 0) return `#${seen.map((n) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0")).join("")}`;
  }
  return null;
}

/** La tinta del documento sirve si, en el tema del destino, contrasta con el fondo; si no, negro o blanco. */
export function inkOver(doc: JavDocument, parent: string | null, background: string): string {
  const value = resolveValue(doc, "$jav.ink", parent ? modesAt(doc, parent) : defaultModes(doc));
  try {
    if (typeof value === "string" && contrastRatio(value, background) >= 4.5) return "$jav.ink";
  } catch { /* no es un hex opaco: no se compara */ }
  return contrastRatio(LIGHT_INK, background) > contrastRatio(INK, background) ? LIGHT_INK : INK;
}

/** Color de un texto nuevo que se lee sobre lo que hay debajo. */
export function readableInk(doc: JavDocument, parent: string | null): string {
  const ink = doc.variables["jav.ink"] ? "$jav.ink" : INK;
  if (typeof document === "undefined") return ink;
  const layers: string[] = [];
  for (let el: Element | null = (parent && nodeEl(parent)) || document.querySelector("[data-jav-viewport]"); el; el = el.parentElement) {
    const style = getComputedStyle(el);
    // Sobre una imagen o un degradado no se adivina.
    if (style.backgroundImage !== "none" && el.hasAttribute("data-jav-id")) return ink;
    layers.push(style.backgroundColor);
    const background = cssHex(...layers);
    if (background) return inkOver(doc, parent, background);
  }
  return ink;
}
