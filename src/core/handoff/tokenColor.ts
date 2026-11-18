/** DTCG color es un objeto, no una cadena CSS. Los espacios no representables se rechazan explícitamente. */
import { parseSvgColor } from '../operations/svgStyle.ts';
export interface DtcgColor { colorSpace: string; components: number[]; alpha?: number }
const SPACES = new Set(["srgb", "srgb-linear", "display-p3", "a98-rgb", "prophoto-rgb", "rec2020", "xyz-d50", "xyz-d65"]);

export function readDtcgColor(raw: unknown): string {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Color W3C: se esperaba un objeto colorSpace/components");
  const c = raw as Record<string, unknown>;
  if (typeof c.colorSpace !== "string" || !SPACES.has(c.colorSpace) || !Array.isArray(c.components) || c.components.length !== 3 || c.components.some(n => typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 1)) throw new Error("Color W3C no representable: espacio o componentes inválidos");
  const alpha = c.alpha ?? 1;
  if (typeof alpha !== "number" || !Number.isFinite(alpha) || alpha < 0 || alpha > 1) throw new Error("Color W3C: alpha inválido");
  const components = c.components as number[];
  return c.colorSpace === "srgb" ? `rgb(${components.map(n => Number((n * 255).toFixed(8))).join(" ")} / ${alpha})` : `color(${c.colorSpace} ${components.join(" ")} / ${alpha})`;
}

export function writeDtcgColor(value: string): DtcgColor {
  const text = value.trim();
  const named = /^[a-z]+$/i.test(text) ? parseSvgColor(text) : null;
  if (named) return {colorSpace:'srgb',components:named.slice(0,3).map(n=>n/255),alpha:named[3]};
  if (/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(text)) {
    const hex = text.slice(1);
    const expanded = hex.length <= 4 ? [...hex].map(c => c + c).join("") : hex;
    return { colorSpace: "srgb", components: [0, 2, 4].map(i => parseInt(expanded.slice(i, i + 2), 16) / 255), alpha: expanded.length === 8 ? parseInt(expanded.slice(6), 16) / 255 : 1 };
  }
  const rgb = /^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/i.exec(text);
  if (rgb) {
    const out = { colorSpace: "srgb", components: rgb.slice(1, 4).map(n => Number(n) / 255), alpha: rgb[4] === undefined ? 1 : Number(rgb[4]) };
    readDtcgColor(out);
    return out;
  }
  const color = /^color\(([-\w]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)$/i.exec(text);
  if (color) {
    const out = { colorSpace: color[1], components: color.slice(2, 5).map(Number), alpha: color[5] === undefined ? 1 : Number(color[5]) };
    readDtcgColor(out);
    return out;
  }
  throw new Error(`Color no representable en W3C: ${value}. Usa hexadecimal, rgb o color().`);
}
