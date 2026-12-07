/**
 * Zoom para el trazo invisible del hit-test de los vectores (spec 020 · D12): mide 8 px de pantalla a cualquier
 * zoom con `calc(8px / var(--jav-zoom))`.
 *
 * La variable no se pone en el mundo: una propiedad heredada que cambia en cada paso de zoom obliga a recalcular el
 * estilo de todos los nodos montados (1,1 s en 60 pasos con 14.772 nodos, plan de rendimiento 2026-11-28 · C3).
 * Una regla que solo coincide con `[data-jav-hit]` limita la invalidación a esos trazos.
 *
 * Aun así, reescribirla en cada paso recalcula estilo y geometría de miles de trazos (con todo encajado, un tercio
 * del coste del zoom: `docs/perf/LOWZOOM-PAINT.md`). Por eso el zoom se cuantiza por escalones y se redondea hacia
 * abajo: la regla solo cambia al cruzar un escalón y el trazo mide entre 8 px y 8 px × escalón de pantalla. Nunca
 * menos de 8 px, así que un clic que acierta con el ancho exacto también acierta con este.
 */
const SELECTOR = "[data-jav-world] [data-jav-hit]";

/** Escalones por octava: con 2, el trazo mide entre 8 y 8√2 ≈ 11,3 px de pantalla. */
export const HIT_ZOOM_STEPS_PER_OCTAVE = 2;

/**
 * Escalón de zoom inmediatamente por debajo (o igual) de `zoom`: `q ≤ zoom < q × 2^(1/pasos)`. Las dos
 * correcciones absorben el error de coma flotante de `log2` cerca de un escalón exacto.
 */
export function hitZoomStep(zoom: number, stepsPerOctave = HIT_ZOOM_STEPS_PER_OCTAVE): number {
  const step = 2 ** (1 / stepsPerOctave);
  let q = 2 ** (Math.floor(Math.log2(zoom) * stepsPerOctave) / stepsPerOctave);
  if (q > zoom) q /= step;
  else if (q * step <= zoom) q *= step;
  return q;
}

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
  if (!(zoom > 0) || !Number.isFinite(zoom)) return;
  const q = hitZoomStep(zoom);
  if (q === current) return;
  const r = hitRule();
  if (!r) return;
  current = q;
  r.style.setProperty("--jav-zoom", String(q));
}
