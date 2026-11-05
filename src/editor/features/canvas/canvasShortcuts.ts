import type { KeyLike } from "./interactKeys.ts";

/**
 * Atajos de las ayudas del lienzo (Sprint 6), puros para probarlos sin DOM. ⌘ y Ctrl valen igual (como en el resto
 * de la app). `'` se mira por `key` y por código: en distribuciones como la española la tecla física cambia.
 */

/** ⌘' / Ctrl+': ajuste a píxeles. Sin ⌥ ni ⇧. */
export const isPixelSnapShortcut = (e: KeyLike): boolean =>
  (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === "'" || e.code === "Quote");

/** ⇧R: reglas y guías. Sin ⌘/Ctrl ni ⌥ (⇧⌘R recarga en el navegador). */
export const isRulersShortcut = (e: KeyLike): boolean => e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && e.code === "KeyR";
