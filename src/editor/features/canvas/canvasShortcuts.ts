import type { KeyLike } from "./interactKeys.ts";

/**
 * Atajos de las ayudas del lienzo (Sprint 6), puros para probarlos sin DOM. ⌘ y Ctrl valen igual (como en el resto
 * de la app). `'` se mira por `key` y por código: en distribuciones como la española la tecla física cambia.
 */

/** ⌘' / Ctrl+': ajuste a píxeles. Sin ⌥ ni ⇧. */
export const isPixelSnapShortcut = (e: KeyLike): boolean =>
  (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === "'" || e.code === "Quote");

/**
 * Zoom por teclado (#50). ⌘0/Ctrl+0 es el tamaño real, como en el navegador; ⇧0 es el mismo 100 % sin modificador
 * (por código: con ⇧ la tecla cambia según la distribución) y ⇧1 encuadra todo.
 */
export function zoomShortcut(e: KeyLike): "in" | "out" | "actual" | "fit" | null {
  const mod = e.metaKey || e.ctrlKey;
  if (e.altKey) return null;
  if (mod) {
    if (e.key === "=" || e.key === "+") return "in";
    if (e.key === "-") return "out";
    if (e.key === "0" && !e.shiftKey) return "actual";
    return null;
  }
  if (e.shiftKey && e.code === "Digit0") return "actual";
  if (e.shiftKey && e.code === "Digit1") return "fit";
  return null;
}

/**
 * ⌘] y ⌘[ (con ⌥, al frente y al fondo), por código porque ⌥ cambia `e.key` en Mac. En teclados en español esa tecla
 * física escribe «+»: ahí ⌘+ sigue siendo acercar.
 */
export function arrangeShortcut(e: KeyLike): "front" | "back" | "forward" | "backward" | null {
  if (!(e.metaKey || e.ctrlKey) || (e.code !== "BracketRight" && e.code !== "BracketLeft") || zoomShortcut(e)) return null;
  const up = e.code === "BracketRight";
  return e.altKey ? (up ? "front" : "back") : up ? "forward" : "backward";
}

/** ⇧R: reglas y guías. Sin ⌘/Ctrl ni ⌥ (⇧⌘R recarga en el navegador). */
export const isRulersShortcut = (e: KeyLike): boolean => e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && e.code === "KeyR";
