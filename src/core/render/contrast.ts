/**
 * Contraste WCAG 2.x entre colores hex opacos. Solo #RGB y #RRGGBB: con alfa el resultado dependería del
 * fondo que haya debajo, así que se rechaza en vez de dar un número engañoso.
 */

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

function rgb(hex: string): [number, number, number] {
  if (!HEX.test(hex)) throw new Error(`color "${hex}" inválido para medir contraste: usa un hex opaco #RGB o #RRGGBB`);
  const h = hex.length === 4 ? hex.slice(1).replace(/./g, (c) => c + c) : hex.slice(1);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

/** Canal sRGB (0–255) a lineal, con el umbral 0.04045 de la definición sRGB. */
const linear = (c: number) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

/** Luminancia relativa (0 = negro, 1 = blanco). */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = rgb(hex).map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Razón de contraste (1–21), simétrica: el orden de los colores no importa. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
