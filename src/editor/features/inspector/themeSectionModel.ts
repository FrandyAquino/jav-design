// ¿Cabe el segmentado de «Tema»? Puro: decide entre segmentado y menú sin medir el DOM.

/** Ancho útil del segmentado con el panel en su mínimo (320): fila de 292 − etiqueta 52 − hueco 6 − canal 6. */
const TRACK = 228;
/** Por opción: 6 de margen y 15 del icono con su hueco (Pen ha4WG · «Theme Segmented»). */
const CHROME = 21;
/** Ancho medio de un carácter a 11 px en Inter Tight, redondeado hacia arriba («Heredado» mide 49). */
const CHAR = 6.1;

/**
 * Si todas las etiquetas caben enteras en su parte del canal a 320 px. Si no, el Inspector usa el menú: nunca un
 * segmentado con opciones recortadas u ocultas (el canal no desplaza, para que se vea el relieve de la activa).
 */
export function themeFitsSegmented(labels: readonly string[]): boolean {
  if (labels.length === 0) return false;
  const chars = Math.floor((TRACK / labels.length - CHROME) / CHAR);
  return labels.every((l) => [...l].length <= chars);
}
