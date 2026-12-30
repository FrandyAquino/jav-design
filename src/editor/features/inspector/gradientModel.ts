// Lógica pura del editor de degradado (spec 012 · C) y lectura de degradados CSS escritos a mano.
import { MAX_STOPS, stopsOf } from "../../../core/model/paints.ts";
import { isSafeStopColor } from "../../../core/model/safe.ts";
import type { GradientPaint, GradientStop } from "../../../core/model/types.ts";

/** Ángulo por defecto (D2): lineal 180° (hacia abajo), angular 0°. */
export const defaultAngle = (type: GradientPaint["type"]) => (type === "linear" ? 180 : 0);

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
/** Posiciones guardadas con 4 decimales (0,01 % de precisión): sin ruido de coma flotante. */
const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

/** Degradado con las paradas ya como objetos: lo que escribe el Inspector. */
export type EditableGradient = Omit<GradientPaint, "stops"> & { stops: GradientStop[] };

/** Paradas en objetos y ordenadas; el Inspector nunca escribe paradas string (D9). */
export const normalizeStops = (p: GradientPaint): GradientStop[] => stopsOf(p);

type Rgba = [number, number, number, number];

function parseColor(c: string): Rgba | null {
  const v = c.trim().toLowerCase();
  if (v === "transparent") return [0, 0, 0, 0];
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(v);
  if (hex) {
    let h = hex[1];
    if (h.length <= 4) h = [...h].map((x) => x + x).join("");
    const n = (i: number) => Number.parseInt(h.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1];
  }
  const fn = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(v);
  if (fn) {
    const a = fn[4] === undefined ? 1 : fn[4].endsWith("%") ? Number.parseFloat(fn[4]) / 100 : Number.parseFloat(fn[4]);
    const rgb = [fn[1], fn[2], fn[3]].map(Number);
    if ([...rgb, a].some((x) => !Number.isFinite(x)) || rgb.some((x) => x > 255) || a > 1) return null;
    return [rgb[0], rgb[1], rgb[2], a];
  }
  return null;
}

const hex2 = (n: number) => Math.round(n).toString(16).padStart(2, "0");

function formatColor([r, g, b, a]: Rgba): string {
  if (a >= 1) return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${Math.round(a * 1000) / 1000})`;
}

/**
 * Color entre `a` y `b` en `t` (0–1), en sRGB con alfa premultiplicado (como pinta CSS: «transparent» no
 * ensucia hacia el negro). Solo hex, rgb() y transparent; con `$variable` o nombres, `null`.
 */
export function interpolateColor(a: string, b: string, t: number): string | null {
  const x = parseColor(a);
  const y = parseColor(b);
  if (!x || !y) return null;
  const k = clamp01(t);
  const alpha = x[3] + (y[3] - x[3]) * k;
  if (alpha <= 0) return "transparent";
  const ch = (i: number) => (x[i] * x[3] + (y[i] * y[3] - x[i] * x[3]) * k) / alpha;
  return formatColor([ch(0), ch(1), ch(2), alpha]);
}

/** Motivo por el que no se pueden añadir paradas (tip de la barra). */
export const addStopBlocker = (stops: readonly GradientStop[]) => (stops.length >= MAX_STOPS ? `Máximo ${MAX_STOPS} paradas` : null);
export const removeStopBlocker = (stops: readonly GradientStop[]) => (stops.length <= 2 ? "Un degradado necesita al menos 2 paradas" : null);

const sorted = (stops: GradientStop[], moved: GradientStop) => {
  const out = [...stops].sort((a, b) => a.position - b.position);
  return { stops: out, index: out.indexOf(moved) };
};

/**
 * Parada nueva en `position` (0–1) con el color interpolado entre sus vecinas; si alguna es `$variable` (o no
 * se puede mezclar), copia la de la izquierda (o la de la derecha si no hay). Devuelve las paradas ordenadas y
 * el índice de la nueva (para seleccionarla), o `null` con 16 paradas.
 */
export function addStopAt(stops: readonly GradientStop[], position: number): { stops: GradientStop[]; index: number } | null {
  if (addStopBlocker(stops)) return null;
  const pos = round4(clamp01(position));
  const list = [...stops].sort((a, b) => a.position - b.position);
  const left = [...list].reverse().find((s) => s.position <= pos);
  const right = list.find((s) => s.position > pos);
  let color = left?.color ?? right?.color ?? "#000000";
  if (left && right && !left.color.startsWith("$") && !right.color.startsWith("$")) {
    const span = right.position - left.position;
    color = interpolateColor(left.color, right.color, span > 0 ? (pos - left.position) / span : 0) ?? left.color;
  }
  const added = { color, position: pos };
  return sorted([...list, added], added);
}

/** Punto medio del hueco más grande entre dos paradas consecutivas (botón «Añadir parada»); a igualdad, el primero. */
export function largestGapMidpoint(stops: readonly GradientStop[]): number {
  const list = [...stops].sort((a, b) => a.position - b.position);
  if (list.length < 2) return 0.5;
  let best = 0;
  for (let i = 1; i < list.length - 1; i++) {
    if (list[i + 1].position - list[i].position > list[best + 1].position - list[best].position) best = i;
  }
  return round4((list[best].position + list[best + 1].position) / 2);
}

/** Mueve una parada a `position` (se ajusta a 0–1); devuelve las paradas reordenadas y su nuevo índice. */
export function moveStop(stops: readonly GradientStop[], index: number, position: number): { stops: GradientStop[]; index: number } {
  if (!stops[index]) return { stops: [...stops], index };
  const moved = { ...stops[index], position: round4(clamp01(position)) };
  return sorted(stops.map((s, i) => (i === index ? moved : s)), moved);
}

/** Quita una parada; con 2 no se puede (`null`). */
export function removeStop(stops: readonly GradientStop[], index: number): GradientStop[] | null {
  if (removeStopBlocker(stops) || !stops[index]) return null;
  return stops.filter((_, i) => i !== index);
}

/** Cambia el color de una parada (acepta `$variable`; nunca un degradado). */
export function setStopColor(stops: readonly GradientStop[], index: number, color: string): GradientStop[] | null {
  if (!stops[index] || !isSafeStopColor(color)) return null;
  return stops.map((s, i) => (i === index ? { ...s, color } : s));
}

/**
 * Teclado sobre un asa (C): ←/→ 1 %, Mayús+←/→ 10 %, Inicio/Fin 0/100 %. Devuelve la posición nueva
 * (0–1) o `null` si la tecla no mueve. Supr/Retroceso los trata el componente (`removeStop`).
 */
export function stepFor(key: string, shift: boolean, position: number): number | null {
  const step = shift ? 0.1 : 0.01;
  if (key === "ArrowRight" || key === "ArrowUp") return round4(clamp01(position + step));
  if (key === "ArrowLeft" || key === "ArrowDown") return round4(clamp01(position - step));
  if (key === "Home") return 0;
  if (key === "End") return 1;
  return null;
}

/** Posición al arrastrar: fracción de la barra a pasos de 1 % (Mayús: 5 %). */
export function dragPosition(fraction: number, shift: boolean): number {
  const step = shift ? 0.05 : 0.01;
  return round4(clamp01(Math.round(clamp01(fraction) / step) * step));
}

/** «Girar 90°»: suma 90 al ángulo (o al de por defecto) y lo deja en [0, 360). */
export function rotate90(p: Pick<GradientPaint, "type" | "angle">): number {
  const a = (p.angle ?? defaultAngle(p.type)) + 90;
  return ((a % 360) + 360) % 360;
}

/** «Invertir paradas»: posiciones espejadas (p → 1 − p) y orden de nuevo ascendente. */
export function reverseStops(stops: readonly GradientStop[]): GradientStop[] {
  return stops.map((s) => ({ ...s, position: round4(1 - s.position) })).reverse().sort((a, b) => a.position - b.position);
}

/** Texto del asa para lectores de pantalla: «35 %, #FF7A45». */
/**
 * Identidad de la parada elegida para ligar un gesto largo (el cuentagotas): tipo de degradado, índice, número de
 * paradas y su contenido. Si otro editor quita o reordena paradas, la misma posición pasa a ser otra parada y la
 * firma cambia: el color ya no es para ella.
 */
export const stopBinding = (type: GradientPaint["type"], stops: readonly GradientStop[], index: number): string =>
  `${type}|${index}|${stops.length}|${JSON.stringify(stops[index] ?? null)}`;

export const stopValueText = (s: GradientStop) => `${Math.round(s.position * 100)} %, ${/^#[0-9a-f]{3,8}$/i.test(s.color) ? s.color.toUpperCase() : s.color}`;

/** Corta por comas de primer nivel (las de `rgb(…)` no cuentan). */
function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

const SIDES: Record<string, number> = {
  top: 0,
  "top right": 45,
  "right top": 45,
  right: 90,
  "bottom right": 135,
  "right bottom": 135,
  bottom: 180,
  "bottom left": 225,
  "left bottom": 225,
  left: 270,
  "top left": 315,
  "left top": 315,
};

function parseAngle(s: string): number | null {
  const m = /^(-?[\d.]+)(deg|turn|rad|grad)$/.exec(s);
  if (!m) return null;
  const n = Number.parseFloat(m[1]);
  if (!Number.isFinite(n)) return null;
  const deg = m[2] === "deg" ? n : m[2] === "turn" ? n * 360 : m[2] === "rad" ? (n * 180) / Math.PI : n * 0.9;
  return Math.round(deg * 100) / 100;
}

const POS_KEYWORDS: Record<string, number> = { left: 0, top: 0, center: 50, right: 100, bottom: 100 };

/** `at 30% 40%` / `at center` / `at left top` → centro en fracción, o `null`. */
function parseAt(s: string): [number, number] | null {
  const parts = s.trim().split(/\s+/);
  if (parts.length < 1 || parts.length > 2) return null;
  const val = (p: string) => (p in POS_KEYWORDS ? POS_KEYWORDS[p] : /^-?[\d.]+%$/.test(p) ? Number.parseFloat(p) : Number.NaN);
  let [x, y] = [val(parts[0]), parts[1] === undefined ? 50 : val(parts[1])];
  // `top left` (vertical primero) también vale en CSS.
  if (parts.length === 2 && (parts[0] === "top" || parts[0] === "bottom") && (parts[1] === "left" || parts[1] === "right")) [x, y] = [val(parts[1]), val(parts[0])];
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return [round4(x / 100), round4(y / 100)];
}

/** Paradas `color [pos%]`; las que no tienen posición se reparten entre sus vecinas (como CSS). */
function parseStops(parts: string[]): GradientStop[] | null {
  if (parts.length < 2 || parts.length > MAX_STOPS) return null;
  const raw: { color: string; position: number | null }[] = [];
  for (const part of parts) {
    const m = /^(.*?)(?:\s+(-?[\d.]+)%)?$/.exec(part);
    const color = m?.[1]?.trim() ?? "";
    // «red 10% 20%» o «red 10px»: algo más que un color y una posición en %.
    if (!color || !isSafeStopColor(color) || (/\s-?[\d.]+(?:%|px)?$/.test(color) && !/\)$/.test(color))) return null;
    const position = m?.[2] === undefined ? null : Number.parseFloat(m[2]) / 100;
    if (position !== null && !Number.isFinite(position)) return null;
    raw.push({ color, position });
  }
  if (raw[0].position === null) raw[0].position = 0;
  if (raw[raw.length - 1].position === null) raw[raw.length - 1].position = 1;
  for (let i = 1; i < raw.length - 1; i++) {
    if (raw[i].position !== null) continue;
    let j = i;
    while (raw[j].position === null) j++;
    const from = raw[i - 1].position!;
    const to = raw[j].position!;
    for (let k = i; k < j; k++) raw[k].position = from + ((to - from) * (k - i + 1)) / (j - i + 1);
  }
  // CSS: una posición menor que la anterior se iguala a ella.
  let last = 0;
  return raw.map((s) => {
    last = Math.max(last, clamp01(s.position!));
    return { color: s.color, position: round4(last) };
  });
}

/**
 * Lee un degradado CSS sencillo como pintura editable: `linear-gradient` con `Ndeg`/`turn`/`to <lado>`,
 * `radial-gradient` con `circle|ellipse` y `at …` opcionales, y `conic-gradient` con `from`/`at` opcionales;
 * paradas con `%` o sin posición. Cualquier otra cosa (repetidos, varias capas, tamaños en px, dos posiciones
 * por parada, `url(`…) devuelve `null`: se sigue editando como texto.
 */
export function parseCssGradient(css: string): EditableGradient | null {
  const m = /^\s*(linear|radial|conic)-gradient\(([\s\S]*)\)\s*$/i.exec(css);
  if (!m || /url\(/i.test(css)) return null;
  const kind = m[1].toLowerCase();
  const parts = splitTop(m[2]);
  if (parts.some((p) => !p)) return null;
  const head = parts[0].toLowerCase();
  if (kind === "linear") {
    const angle = parseAngle(head) ?? (head.startsWith("to ") ? (SIDES[head.slice(3).trim().replace(/\s+/g, " ")] ?? Number.NaN) : null);
    if (angle !== null && !Number.isFinite(angle)) return null;
    const stops = parseStops(angle === null ? parts : parts.slice(1));
    if (!stops) return null;
    return angle === null || angle === 180 ? { type: "linear", stops } : { type: "linear", angle, stops };
  }
  if (kind === "radial") {
    const shape = /^(?:(circle|ellipse)(?:\s+farthest-corner)?)?\s*(?:at\s+(.+))?$/.exec(head);
    const isHead = !!shape && head !== "" && (shape[1] !== undefined || shape[2] !== undefined);
    const center = isHead && shape![2] ? parseAt(shape![2]) : null;
    if (isHead && shape![2] && !center) return null;
    const stops = parseStops(isHead ? parts.slice(1) : parts);
    if (!stops) return null;
    const out: EditableGradient = { type: "radial", stops };
    if (center && !(center[0] === 0.5 && center[1] === 0.5)) out.center = center;
    return out;
  }
  const conic = /^(?:from\s+(\S+))?\s*(?:at\s+(.+))?$/.exec(head);
  const isHead = !!conic && head !== "" && (conic[1] !== undefined || conic[2] !== undefined);
  const angle = isHead && conic![1] ? parseAngle(conic![1]) : null;
  const center = isHead && conic![2] ? parseAt(conic![2]) : null;
  if (isHead && ((conic![1] && angle === null) || (conic![2] && !center))) return null;
  const stops = parseStops(isHead ? parts.slice(1) : parts);
  if (!stops) return null;
  const out: EditableGradient = { type: "angular", stops };
  if (angle !== null && angle !== 0) out.angle = angle;
  if (center && !(center[0] === 0.5 && center[1] === 0.5)) out.center = center;
  return out;
}
