import { MAX_STOPS } from "../../model/paints.ts";
import { GRADIENT_COLOR_SPACES, type GradientPaint, type GradientStop } from "../../model/types.ts";
import { cssColorToHex, WEB_MAX_COORD, type WebBox } from "../webTree.ts";

/** Separa capas y paradas sin cortar funciones de color ni URLs entre comillas. */
export function splitCssList(raw: string, limit: number): string[] {
  const values: string[] = [];
  let start = 0, depth = 0, quote = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && depth === 0) {
      values.push(raw.slice(start, i).trim());
      if (values.length >= limit) return values;
      start = i + 1;
    }
  }
  values.push(raw.slice(start).trim());
  return values;
}

const NUMBER = "[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?";
const LENGTH = new RegExp(`^(${NUMBER})(%|px)$`, "i");
const ANGLE = new RegExp(`^(${NUMBER})(deg|grad|rad|turn)$`, "i");
const COLOR = /^(?:[a-z]+\([^()]*\)|#[0-9a-f]+|[a-z]+)(?=\s|$)/i;

const stopColor = (part: string): string | null => cssColorToHex(COLOR.exec(part)?.[0] ?? "");
const GRADIENT = /^(?:repeating-)?(linear|radial|conic)-gradient\((.*)\)$/is;
const GRADIENT_HEADER = /^(?:to\s|from\s|at\s|in\s|(?:circle|ellipse|(?:closest|farthest)-(?:corner|side))\b|[+-]?(?:\d|\.\d))/i;

/** Celdas de repetición con dos medidas CSS explícitas. */
export function cssGradientTile(raw: string): GradientPaint["tile"] {
  const [x, y, ...extra] = raw.split(/\s+/);
  if (!x || !y || extra.length) return undefined;
  const width = LENGTH.exec(x), height = LENGTH.exec(y);
  if (width?.[2] !== "px" || height?.[2] !== "px") return undefined;
  const w = Number(width[1]), h = Number(height[1]);
  return w >= 1 && w <= WEB_MAX_COORD && h >= 1 && h <= WEB_MAX_COORD ? [w, h] : undefined;
}

/** El primer color en la capa, aunque no podamos reconstruir su geometría o sus paradas. */
export function cssGradientFallback(raw: string): string | null {
  if (raw.length > 4000) return null;
  const match = GRADIENT.exec(raw);
  if (!match) return null;
  const [first, second = ""] = splitCssList(match[2]!, 2);
  return stopColor(GRADIENT_HEADER.test(first!) ? second : first!);
}

function degrees(value: string): number | null {
  const match = ANGLE.exec(value);
  if (!match) return value === "0" ? 0 : null;
  const factor = { deg: 1, grad: 0.9, rad: 180 / Math.PI, turn: 360 }[match[2]!.toLowerCase()]!;
  const angle = Number(match[1]) * factor;
  return Number.isFinite(angle) ? (angle % 360 + 360) % 360 : null;
}

function linearAngle(value: string, box: WebBox): number | null {
  const sides = /^to (?:(top|bottom)(?: (left|right))?|(left|right)(?: (top|bottom))?)$/.exec(value);
  if (!sides) return degrees(value);
  const vertical = sides[1] ?? sides[4], horizontal = sides[2] ?? sides[3];
  if (!horizontal) return vertical === "top" ? 0 : 180;
  if (!vertical) return horizontal === "left" ? 270 : 90;
  // El gradiente es perpendicular a la diagonal entre las otras dos esquinas.
  const x = horizontal === "right" ? box.h : -box.h;
  const y = vertical === "bottom" ? box.w : -box.w;
  return (Math.atan2(x, -y) * 180 / Math.PI + 360) % 360;
}

function position(value: string, axis: 0 | 1): number | null {
  if (value === "center") return 0.5;
  if (value === (axis === 0 ? "left" : "top")) return 0;
  if (value === (axis === 0 ? "right" : "bottom")) return 1;
  const match = LENGTH.exec(value);
  if (!match || match[2] !== "%") return null;
  const result = Number(match[1]) / 100;
  return result >= 0 && result <= 1 ? result : null;
}

export function cssPosition(raw: string): [number, number] | null {
  if (raw.length > 80) return null;
  const [a, b = "center", ...extra] = raw.trim().toLowerCase().split(/\s+/);
  if (!a || extra.length) return null;
  const verticalFirst = a === "top" || a === "bottom" || b === "left" || b === "right";
  const [x, y] = verticalFirst ? [position(b, 0), position(a, 1)] : [position(a, 0), position(b, 1)];
  return x === null || y === null ? null : [x, y];
}

type Stop = { color: string; position: number | null };

function stopPosition(value: string, length: number | null): number | null {
  const m = LENGTH.exec(value);
  if (m?.[2] === "%") return Number(m[1]) / 100;
  if (length === null) {
    const a = ANGLE.exec(value);
    if (a && Number(a[1]) < 0) return null;
    // En las paradas de un cónico, la vuelta completa conserva 100 %, no 0 %.
    const factor = a ? { deg: 1 / 360, grad: 1 / 400, rad: 1 / (2 * Math.PI), turn: 1 }[a[2]!.toLowerCase()] : undefined;
    return factor === undefined ? value === "0" ? 0 : null : Number(a![1]) * factor;
  }
  return value === "0" ? 0 : m?.[2] === "px" && length > 0 ? Number(m[1]) / length : null;
}

function stopsOf(parts: string[], length: number | null): GradientStop[] | null {
  const stops: Stop[] = [];
  for (const part of parts) {
    const colorText = COLOR.exec(part)?.[0];
    const color = colorText && cssColorToHex(colorText);
    if (!color || !colorText) return null; // Incluye indicios de interpolación entre paradas.
    const rest = part.slice(colorText.length).trim();
    if (!rest) stops.push({ color, position: null });
    else {
      const positions = rest.split(/\s+/);
      if (positions.length > 2) return null;
      for (const raw of positions) {
        const n = stopPosition(raw, length);
        if (n === null || n < 0 || n > 1) return null;
        stops.push({ color, position: n });
      }
    }
    if (stops.length > MAX_STOPS) return null;
  }
  if (stops.length < 2) return null;
  stops[0]!.position ??= 0;
  stops.at(-1)!.position ??= 1;
  let from = 0;
  for (let i = 1; i < stops.length; i++) {
    const stop = stops[i]!;
    if (stop.position === null) continue;
    const start = stops[from]!.position!;
    stop.position = Math.max(start, stop.position);
    for (let j = from + 1; j < i; j++) stops[j]!.position = start + (stop.position - start) * (j - from) / (i - from);
    from = i;
  }
  return stops as GradientStop[];
}

function radialSize(shape: string, extent: string, center: [number, number], box: WebBox): [number, number] | null {
  if (box.w <= 0 || box.h <= 0) return null;
  const explicit = extent.split(/\s+/).map((v) => LENGTH.exec(v));
  if (explicit.length <= 2 && explicit.every((m) => m !== null)) {
    if (explicit.length === 1 && explicit[0]![2] !== "px") return null;
    const toRatio = (m: RegExpExecArray, dimension: number) => Number(m[1]) / (m[2] === "%" ? 100 : dimension);
    return [toRatio(explicit[0]!, box.w), toRatio(explicit[1] ?? explicit[0]!, box.h)];
  }
  if (!/^(?:closest|farthest)-(?:corner|side)$/.test(extent)) return null;
  const edge = extent.startsWith("closest") ? Math.min : Math.max;
  const rx = edge(center[0], 1 - center[0]), ry = edge(center[1], 1 - center[1]);
  const corner = extent.endsWith("corner");
  if (shape !== "circle") return corner ? [rx * Math.SQRT2, ry * Math.SQRT2] : [rx, ry];
  const pixels = corner ? Math.hypot(rx * box.w, ry * box.h) : edge(rx * box.w, ry * box.h);
  return [pixels / box.w, pixels / box.h];
}

export function cssGradient(raw: string, box: WebBox): GradientPaint | null {
  if (raw.length > 4000) return null;
  const match = GRADIENT.exec(raw);
  if (!match || raw.toLowerCase().startsWith("repeating-")) return null;
  const parts = splitCssList(match[2]!, MAX_STOPS + 2);
  const first = parts[0]!;
  const header = stopColor(first) ? "" : (parts.shift() ?? "").toLowerCase();
  const interpolation = /(?:^in ([a-z-]+)(?:\s+|$)|\s+in ([a-z-]+)$)/.exec(header);
  // Los colores ya no son modernos tras convertirlos a hex. Conserva la interpolación que usó Chrome.
  const colorSpace = interpolation
    ? GRADIENT_COLOR_SPACES.find((space) => space === (interpolation[1] ?? interpolation[2]))
    : parts.some((part) => /^(?:lab|oklab|oklch|color)\(/i.test(part)) ? "oklab" : undefined;
  if (interpolation && !colorSpace) return null;
  const head = interpolation ? header.replace(interpolation[0], "").trim() : header;
  const space = colorSpace ? { colorSpace } : {};
  if (match[1] === "linear") {
    const angle = head ? linearAngle(head, box) : 180;
    if (angle === null) return null;
    const rad = angle * Math.PI / 180;
    const stops = stopsOf(parts, Math.abs(Math.sin(rad)) * box.w + Math.abs(Math.cos(rad)) * box.h);
    return stops ? { type: "linear", angle, stops, ...space } : null;
  }
  const [prefix, at, ...extra] = head.split(/(?:^|\s+)at\s+/);
  const center = at === undefined ? [0.5, 0.5] as [number, number] : cssPosition(at);
  if (!center || extra.length) return null;
  if (match[1] === "conic") {
    const angle = prefix ? prefix.startsWith("from ") ? degrees(prefix.slice(5)) : null : 0;
    const stops = stopsOf(parts, null);
    return angle !== null && stops ? { type: "angular", angle, center, stops, ...space } : null;
  }
  const shape = /^(circle|ellipse)(?:\s+|$)/.exec(prefix ?? "")?.[1] ?? "";
  const extent = (prefix ?? "").slice(shape.length).trim() || "farthest-corner";
  const size = radialSize(shape, extent, center, box);
  if (!size || size.some((n) => n <= 0 || n > 4)) return null;
  const stops = stopsOf(parts, size[0] * box.w);
  return stops ? { type: "radial", center, size, stops, ...space } : null;
}
