import { EXTRA_TOOL_LETTERS, TOOL_KEYS } from "./toolKeys.ts";

/** Forma mínima de un KeyboardEvent: así el filtro es puro y se prueba sin DOM. */
export interface KeyLike {
  key: string;
  code?: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/** Teclas de herramienta (sin modificadores): las mismas que cambian de herramienta fuera de Interactuar. */
const TOOL_LETTERS: ReadonlySet<string> = new Set([...Object.keys(TOOL_KEYS), ...EXTRA_TOOL_LETTERS]);

/**
 * ¿Vale esta tecla con la herramienta Interactuar? La selección sigue ahí pero no se ve, así que todo lo que la
 * edita se ignora sin aviso (spec 017 · D4). Las flechas quedan bloqueadas aquí: las conecta `scrollActiveBy`
 * en App.tsx antes de llamar a este filtro (tarea T10).
 */
export function allowedInInteract(e: KeyLike): boolean {
  const mod = e.metaKey || e.ctrlKey;
  const key = e.key.toLowerCase();
  if (key === "escape") return true;
  if (e.key === "?" && !mod && !e.altKey) return true;
  if (mod) {
    if (e.altKey) return false;
    if (key === "z" || key === "y" || key === "c") return key !== "c" || !e.shiftKey;
    if (key === "=" || key === "+" || key === "-" || key === "0") return !e.shiftKey || key === "+";
    // Por código: la tecla \ cambia de e.key según la distribución del teclado.
    return e.code === "Backslash" && !e.shiftKey;
  }
  if (e.altKey) return false;
  // ⇧0, ⇧1 y ⇧2: zoom al 100 %, ajustar a pantalla y a la selección.
  if (e.shiftKey) return e.code === "Digit0" || e.code === "Digit1" || e.code === "Digit2";
  if (e.key === "PageUp" || e.key === "PageDown") return true;
  return TOOL_LETTERS.has(key);
}
