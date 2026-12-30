import { isSafeColor } from "../../core/model/safe.ts";

let probe: CanvasRenderingContext2D | null | undefined;

/**
 * Color CSS → RGB pintándolo en un canvas de 1×1 (acepta cualquier formato que entienda el navegador:
 * #hex, rgb(), hsl(), oklch()…). Degradados o valores que no son color: null.
 */
export function cssRgba(color: string): [number, number, number, number] | null {
  if (probe === undefined) probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!probe) return null;
  probe.fillStyle = "#010203";
  probe.fillStyle = color;
  // Si el navegador no lo aceptó, fillStyle sigue siendo el centinela.
  if (probe.fillStyle === "#010203" && color.trim().toLowerCase() !== "#010203") return null;
  probe.clearRect(0, 0, 1, 1);
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
  return [r!, g!, b!, a!];
}

/** Color que además el navegador sabe pintar: `isSafeColor` deja pasar cualquier palabra («nada») y la capa desaparecería. */
export const isPaintableColor = (value: string): boolean =>
  isSafeColor(value) && (value.trim().startsWith("$") || (/gradient\(/i.test(value) ? CSS.supports("background-image", value.replace(/\$[\w.-]+/g, "red")) : cssRgba(value) !== null));

/** ¿Es claro? (luminancia relativa WCAG > 0,4). null si no se puede saber. */
export function isLight(color: string): boolean | null {
  const rgba = cssRgba(color);
  if (!rgba) return null;
  const [r, g, b] = rgba.slice(0, 3).map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! > 0.4;
}

/**
 * Hex #RRGGBB de un color CSS opaco, o null: degradados, inválidos y colores con transparencia
 * (`transparent`, `rgba(…, .5)`), que un hex de 6 cifras convertiría en sólidos.
 */
const hexes = new Map<string, string | null>();
export function toHex(color: string): string | null {
  // Pintar en el canvas cuesta un `getImageData`; un color CSS siempre da el mismo hex.
  const cached = hexes.get(color);
  if (cached !== undefined) return cached;
  const rgba = cssRgba(color);
  const hex = !rgba || rgba[3] < 255 ? null : `#${rgba.slice(0, 3).map((c) => c.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
  if (hexes.size >= 4096) hexes.clear();
  hexes.set(color, hex);
  return hex;
}

/** Color con el que se abre un selector nativo, que solo entiende `#rrggbb`: `#f00`, `teal` o uno con transparencia incluidos. Null si no es un color. */
export function pickerHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (/^#[0-9a-f]{6}$/i.test(value)) return value;
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])[0-9a-f]?$/i.exec(value);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
  return /^#[0-9a-f]{8}$/i.test(value) ? value.slice(0, 7) : toHex(value);
}
