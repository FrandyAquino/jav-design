/**
 * Indicador de rondas de crítica junto a «Diseñar» (#61): el siguiente envío pide ese trabajo, así que se ve en
 * texto (no solo color o ayuda al pasar el puntero). `short` cabe a 320 px de inspector; `long` cuando hay sitio.
 * null si la crítica no aplica (Crítico, solo lectura): ahí el motivo ya está en el menú.
 */
export interface ReviewBadge { short: string; long: string; label: string }

export function reviewBadge(review: number, reason: string | null): ReviewBadge | null {
  if (reason) return null;
  const long = review === 0 ? "Sin crítica" : `${review} ${review === 1 ? "ronda" : "rondas"}`;
  return { short: `×${review}`, long, label: `Crítica automática: ${review === 0 ? "desactivada" : long}` };
}
