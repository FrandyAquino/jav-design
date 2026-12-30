/** ⌘K en Mac, Ctrl+K fuera (la app trata ⌘ y Ctrl igual). Sin ⌥ (⌥⌘K = crear componente) ni ⇧, ni repetición o IME. */
export function isPaletteShortcut(e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; repeat: boolean; isComposing?: boolean }): boolean {
  if (e.repeat || e.isComposing || e.altKey || e.shiftKey) return false;
  return (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k";
}

/** Modos con teclas propias en los que ⌘K no abre la paleta (no interrumpe lo que se está haciendo). */
export function paletteBlocker(s: { crop: unknown; pathEdit: unknown; presenting: unknown; editingText: string | null; contextMenu: unknown; shortcutsOpen: boolean }): string | null {
  if (s.presenting) return "presentando";
  if (s.crop) return "recortando una imagen";
  if (s.pathEdit) return "editando un trazado";
  if (s.editingText) return "editando un texto";
  if (s.contextMenu || s.shortcutsOpen) return "hay otro menú abierto";
  return null;
}
