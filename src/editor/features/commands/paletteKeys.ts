/** Modos con teclas propias en los que ⌘K no abre la paleta (no interrumpe lo que se está haciendo). */
export function paletteBlocker(s: { crop: unknown; pathEdit: unknown; presenting: unknown; editingText: string | null; contextMenu: unknown; shortcutsOpen: boolean }): string | null {
  if (s.presenting) return "presentando";
  if (s.crop) return "recortando una imagen";
  if (s.pathEdit) return "editando un trazado";
  if (s.editingText) return "editando un texto";
  if (s.contextMenu || s.shortcutsOpen) return "hay otro menú abierto";
  return null;
}
