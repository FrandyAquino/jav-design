import type { Tool } from "../../state/store.ts";

/**
 * Letra (sin modificadores) → herramienta. La usan los atajos globales (`app/useShortcuts.ts`) y el filtro del modo
 * Interactuar (`interactKeys.ts`), que deja cambiar de herramienta con las mismas letras.
 */
export const TOOL_KEYS: Readonly<Record<string, Tool>> = { v: "select", f: "frame", r: "rect", o: "ellipse", t: "text", p: "pen", k: "scale", i: "interact", h: "hand", z: "zoom" };

/** Letras de herramienta que se resuelven aparte en `useShortcuts` (N = Nota; L = Línea, ⇧L = Flecha, por código). */
export const EXTRA_TOOL_LETTERS = ["n", "l"] as const;
