/**
 * Zoom para el trazo invisible del hit-test de los vectores (spec 020 · D12): mide 8 px de pantalla a cualquier
 * zoom con `calc(8px / var(--jav-zoom))`.
 *
 * La variable no se pone en el mundo: una propiedad heredada que cambia en cada paso de zoom obliga a recalcular el
 * estilo de todos los nodos montados (1,1 s en 60 pasos con 14.772 nodos, plan de rendimiento 2026-11-28 · C3).
 * Una regla que solo coincide con `[data-jav-hit]` limita la invalidación a esos trazos.
 */
const SELECTOR = "[data-jav-world] [data-jav-hit]";

let rule: CSSStyleRule | null = null;
let current = NaN;

function hitRule(): CSSStyleRule | null {
  if (rule) return rule;
  if (typeof document === "undefined") return null;
  const style = document.createElement("style");
  style.setAttribute("data-jav-hit-zoom", "");
  document.head.appendChild(style);
  const sheet = style.sheet;
  if (!sheet) return null;
  sheet.insertRule(`${SELECTOR} { --jav-zoom: 1; }`, 0);
  rule = sheet.cssRules[0] as CSSStyleRule;
  return rule;
}

export function setHitZoom(zoom: number): void {
  if (!(zoom > 0) || zoom === current) return;
  const r = hitRule();
  if (!r) return;
  current = zoom;
  r.style.setProperty("--jav-zoom", String(zoom));
}
