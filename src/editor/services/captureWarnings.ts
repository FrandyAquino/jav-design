/**
 * Avisos de efectos que html-to-image no puede reproducir (sondeo de la spec 012 · T2): toda la pintura
 * sale igual que en el navegador salvo lo que mezcla con lo que hay DETRÁS del nodo. Al capturar un nodo
 * suelto (context 0) se clona sin su fondo, así que su desenfoque de fondo y su modo de fusión no tienen
 * con qué mezclar. Con contexto o en la página entera el fondo va en la captura y sí salen.
 */

/** Estilo computado mínimo de la raíz capturada (`getComputedStyle`). */
export interface CaptureRootStyle {
  backdropFilter?: string;
  webkitBackdropFilter?: string;
  mixBlendMode?: string;
}

export const BACKDROP_WARNING = "el desenfoque de fondo del nodo no se ve al capturarlo solo (context 0): captúralo con context > 0 o la página entera; en el editor y al exportar sí se ve";
export const BLEND_WARNING = "el modo de fusión del nodo no se ve al capturarlo solo (context 0): captúralo con context > 0 o la página entera; en el editor y al exportar sí se ve";

const active = (v: string | undefined, none: string) => !!v && v.trim() !== "" && v.trim() !== none;

/** Avisos para la captura de un nodo suelto según el estilo computado de su raíz. */
export function isolatedCaptureWarnings(style: CaptureRootStyle): string[] {
  const out: string[] = [];
  if (active(style.backdropFilter, "none") || active(style.webkitBackdropFilter, "none")) out.push(BACKDROP_WARNING);
  if (active(style.mixBlendMode, "normal")) out.push(BLEND_WARNING);
  return out;
}

export const BACKDROP_BLEND_WARNING = "un nodo con desenfoque de fondo y modo de fusión a la vez pierde el desenfoque en la captura; en el editor y al exportar sí se ve";

/** Con contexto o página entera: el desenfoque se pierde si el mismo nodo también mezcla (visto en el sondeo de T9). */
export function combinedCaptureWarnings(styles: readonly CaptureRootStyle[]): string[] {
  const both = styles.some((s) => (active(s.backdropFilter, "none") || active(s.webkitBackdropFilter, "none")) && active(s.mixBlendMode, "normal"));
  return both ? [BACKDROP_BLEND_WARNING] : [];
}

// ── Frames con scroll (spec 017 · D10) ──────────────────────────────────────

/** Sin `expand`: el frame sale en su inicio. Usa el id (validado por el esquema), nunca el nombre. */
export const scrollHiddenWarning = (id: string, px: number) =>
  `el frame "${id}" tiene ${px} px de contenido con scroll que no salen en la captura; repite con expand: true para verlo entero`;

/** Como mucho tres avisos de scroll; el resto se resume en «…y N más». */
export const MAX_SCROLL_WARNINGS = 3;

export function scrollHiddenWarnings(items: readonly { id: string; px: number }[]): string[] {
  const out = items.slice(0, MAX_SCROLL_WARNINGS).map((i) => scrollHiddenWarning(i.id, i.px));
  const rest = items.length - MAX_SCROLL_WARNINGS;
  if (rest > 0) out.push(`…y ${rest} más`);
  return out;
}

/** Con `expand: true`, el contenido desplegado pasaba del tope (`EXPAND_CAP`) por algún eje. */
export const EXPAND_CAPPED = "el contenido desplegado pasaba de 20000 px y se cortó";
