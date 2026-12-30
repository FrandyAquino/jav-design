/**
 * Foco al salir de Inicio. Tras abrir o crear va al lienzo: en el botón de Inicio, Espacio (la mano) volvería a Inicio.
 * «Volver al editor» y Esc lo devuelven a ese botón. Solo se mueve si quedó libre: si otro control ya lo tomó, es suyo.
 * La primera vez el destino aún se está montando; se espera unos fotogramas.
 */
export function focusEditor(returning: boolean, frames = 60): void {
  if (document.activeElement && document.activeElement !== document.body) return;
  const target = document.querySelector<HTMLElement>(returning ? "[data-jav-home-trigger]" : "[data-jav-viewport]");
  if (target) return target.focus({ preventScroll: true });
  if (frames > 0) requestAnimationFrame(() => focusEditor(returning, frames - 1));
}
