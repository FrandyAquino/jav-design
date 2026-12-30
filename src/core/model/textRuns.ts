import { z } from "zod";
import { isSafeHref } from "./safe.ts";

/**
 * Texto con formato mixto (U9): `text` sigue siendo el texto completo y `textRuns` marca tramos con índices UTF-16
 * `[start, end)`. Los tramos van ordenados, sin solaparse ni tocarse con las mismas marcas, sin cortar un par
 * sustituto y con al menos una marca. Una marca ausente hereda el estilo del nodo; `bold: false` o
 * `italic: false` quitan la del nodo en ese tramo (texto normal dentro de un nodo en negrita). Nunca HTML.
 *
 * Una única regla de remapeo (`remapRuns`) vale para editar el texto, los overrides de texto y las props de texto
 * de los componentes: lo que no cambió conserva sus marcas, lo insertado hereda las del carácter de la izquierda
 * (o el de la derecha al principio) y un enlace solo se extiende si la inserción queda dentro de él.
 */
export const TEXT_RUN_LIMITS = Object.freeze({ max: 256 });

export interface TextRun {
  start: number;
  end: number;
  bold?: boolean;
  italic?: boolean;
  href?: string;
}

/** Marcas de un tramo (sin posiciones). */
export type TextMarks = Pick<TextRun, "bold" | "italic" | "href">;

export const TextRunsSchema = z
  .array(
    z.strictObject({
      start: z.number().int().min(0),
      end: z.number().int().min(1),
      bold: z.boolean().optional(),
      italic: z.boolean().optional(),
      href: z.string().refine(isSafeHref, { error: "textRuns: enlace no permitido (usa https://, mailto:, tel:, #ancla o una ruta que empiece por /)" }).optional(),
    }),
  )
  .max(TEXT_RUN_LIMITS.max, { error: `textRuns: máximo ${TEXT_RUN_LIMITS.max} tramos` });

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;
/** ¿Cae `i` entre las dos mitades de un par sustituto? */
export const splitsPair = (text: string, i: number) => i > 0 && i < text.length && isHigh(text.charCodeAt(i - 1)) && isLow(text.charCodeAt(i));

const hasMark = (r: TextMarks) => r.bold !== undefined || r.italic !== undefined || r.href !== undefined;
const sameMarks = (a: TextMarks, b: TextMarks) => a.bold === b.bold && a.italic === b.italic && a.href === b.href;

/** Problema de coherencia de unos tramos ya validados por forma contra su texto; null si son canónicos. */
export function textRunsProblem(text: string, runs: readonly TextRun[]): string | null {
  // También para tramos generados (remapeo, alternar, enlace): el tope vale para el estado resultante.
  if (runs.length > TEXT_RUN_LIMITS.max) return `textRuns: máximo ${TEXT_RUN_LIMITS.max} tramos`;
  let prev: TextRun | null = null;
  for (const r of runs) {
    if (r.start >= r.end) return "textRuns: cada tramo necesita start < end";
    if (r.end > text.length) return "textRuns: un tramo pasa del final del texto";
    if (splitsPair(text, r.start) || splitsPair(text, r.end)) return "textRuns: un tramo corta un emoji o carácter compuesto";
    if (!hasMark(r)) return "textRuns: cada tramo necesita bold, italic o href";
    if (prev && r.start < prev.end) return "textRuns: los tramos deben ir ordenados y sin solaparse";
    if (prev && r.start === prev.end && sameMarks(prev, r)) return "textRuns: une los tramos contiguos con las mismas marcas";
    prev = r;
  }
  return null;
}

/** Problema de la prop en un nodo (tipo y coherencia con su `text`); null si vale. */
export function textRunsPropProblem(type: string, props: object): string | null {
  const v = (props as Record<string, unknown>).textRuns;
  if (v === undefined || v === null) return null;
  if (type !== "text") return "textRuns: solo un nodo de texto lleva formato por tramos";
  // `[]` solo tiene sentido en un override («sin formato» frente al del componente); en un nodo se omite.
  if (Array.isArray(v) && v.length === 0) return "textRuns: omite el campo cuando no hay tramos";
  const text = (props as Record<string, unknown>).text;
  return textRunsProblem(typeof text === "string" ? text : "", v as TextRun[]);
}

/**
 * Override de un hijo de instancia: `textRuns` solo junto a su propio `text` (los tramos se miden sobre él);
 * un override con solo `text` toma los del componente remapeados (`effectiveRuns`). `textRuns: []` = sin formato.
 */
export function overrideTextRunsProblem(type: string | undefined, patch: object): string | null {
  const v = (patch as Record<string, unknown>).textRuns;
  if (v === undefined || v === null) return null;
  if (type !== undefined && type !== "text") return "textRuns: solo un nodo de texto lleva formato por tramos";
  const text = (patch as Record<string, unknown>).text;
  if (typeof text !== "string") return "textRuns: en un override necesita su propio text";
  return textRunsProblem(text, v as TextRun[]);
}

/**
 * Parche de `update` sobre un texto: si cambia `text` sin traer `textRuns`, los tramos actuales se remapean en el
 * mismo parche (nunca quedan tramos medidos sobre otro texto). Devuelve el parche a aplicar.
 */
export function withRemappedRuns(current: { text?: string; textRuns?: TextRun[] }, patch: Record<string, unknown>): Record<string, unknown> {
  if (!Object.hasOwn(patch, "text") || Object.hasOwn(patch, "textRuns") || !current.textRuns?.length) return patch;
  const next = typeof patch.text === "string" ? patch.text : "";
  return { ...patch, textRuns: remapRuns(current.text ?? "", current.textRuns, next) ?? null };
}

// ---------- Marcas por carácter ----------

const NONE: TextMarks = Object.freeze({});

/** Marcas de cada unidad UTF-16 (objetos compartidos por tramo). */
function marksOf(text: string, runs: readonly TextRun[] | undefined): TextMarks[] {
  const out: TextMarks[] = new Array(text.length).fill(NONE);
  for (const r of runs ?? []) {
    const m: TextMarks = { ...(r.bold !== undefined ? { bold: r.bold } : {}), ...(r.italic !== undefined ? { italic: r.italic } : {}), ...(r.href !== undefined ? { href: r.href } : {}) };
    for (let i = Math.max(0, r.start); i < Math.min(text.length, r.end); i++) out[i] = m;
  }
  return out;
}

/** Tramos canónicos a partir de las marcas por carácter: une contiguos iguales y respeta los pares sustitutos. */
function runsFrom(text: string, marks: readonly TextMarks[]): TextRun[] {
  const out: TextRun[] = [];
  let i = 0;
  while (i < marks.length) {
    // Un par sustituto lleva siempre las marcas de su primera mitad.
    const m = marks[i];
    let j = i + 1;
    while (j < marks.length && (sameMarks(marks[j], m) || splitsPair(text, j))) j++;
    if (hasMark(m)) {
      const last = out.at(-1);
      if (last && last.end === i && sameMarks(last, m)) last.end = j;
      else out.push({ start: i, end: j, ...m });
    }
    i = j;
  }
  return out;
}

/** Tramos canónicos o `undefined` si no queda ninguno (la forma que se guarda). */
const compact = (runs: TextRun[]): TextRun[] | undefined => (runs.length ? runs : undefined);

/**
 * Remapea tramos de `oldText` a `newText` conservando lo común al principio y al final. Determinista, canónico y
 * acotado: desde unos tramos válidos nunca supera `TEXT_RUN_LIMITS.max` (lo usan ops, overrides, propiedades,
 * exportaciones y el editor, así que el tope vale en todas las resoluciones). Mismo texto = mismos tramos.
 */
export function remapRuns(oldText: string, runs: readonly TextRun[] | undefined, newText: string): TextRun[] | undefined {
  if (!runs?.length) return undefined;
  if (oldText === newText) return compact(runsFrom(newText, marksOf(oldText, runs)));
  const normal = remapWith(oldText, runs, newText, false);
  // Tope acotado por construcción: si cortar el enlace en el borde añadiera un tramo por encima del máximo, lo
  // insertado hereda todas las marcas del vecino (también el enlace) y el número de tramos no puede crecer.
  return normal && normal.length > TEXT_RUN_LIMITS.max ? remapWith(oldText, runs, newText, true) : normal;
}

function remapWith(oldText: string, runs: readonly TextRun[], newText: string, inheritLink: boolean): TextRun[] | undefined {
  const max = Math.min(oldText.length, newText.length);
  let p = 0;
  while (p < max && oldText.charCodeAt(p) === newText.charCodeAt(p)) p++;
  while (p > 0 && (splitsPair(oldText, p) || splitsPair(newText, p))) p--;
  let s = 0;
  while (s < max - p && oldText.charCodeAt(oldText.length - 1 - s) === newText.charCodeAt(newText.length - 1 - s)) s++;
  while (s > 0 && (splitsPair(oldText, oldText.length - s) || splitsPair(newText, newText.length - s))) s--;
  const old = marksOf(oldText, runs);
  const left = p > 0 ? old[p - 1] : undefined;
  const right = s > 0 ? old[oldText.length - s] : undefined;
  const base = left ?? right ?? NONE;
  // El enlace solo sigue si la inserción queda dentro de él (mismo destino a ambos lados).
  const keepLink = inheritLink || (base.href !== undefined && left?.href === base.href && right?.href === base.href);
  const inserted: TextMarks = keepLink || base.href === undefined ? base : { ...(base.bold !== undefined ? { bold: base.bold } : {}), ...(base.italic !== undefined ? { italic: base.italic } : {}) };
  const marks = [...old.slice(0, p), ...new Array<TextMarks>(newText.length - p - s).fill(inserted), ...old.slice(oldText.length - s)];
  return compact(runsFrom(newText, marks));
}

/** Rango UTF-16 ajustado para no cortar pares sustitutos (se amplía hacia fuera). */
export function snapRange(text: string, start: number, end: number): [number, number] {
  let a = Math.max(0, Math.min(start, end, text.length));
  let b = Math.min(text.length, Math.max(start, end, 0));
  if (splitsPair(text, a)) a--;
  if (splitsPair(text, b)) b++;
  return [a, b];
}

/** Estilo efectivo del nodo para decidir si una marca está puesta. */
export interface BaseMarks { bold: boolean; italic: boolean }

/** ¿Todo el rango tiene la marca efectiva (la del tramo o, si falta, la del nodo)? */
export function rangeHas(text: string, runs: readonly TextRun[] | undefined, start: number, end: number, mark: "bold" | "italic", base: BaseMarks): boolean {
  const [a, b] = snapRange(text, start, end);
  if (a === b) return false;
  const marks = marksOf(text, runs);
  for (let i = a; i < b; i++) if (!(marks[i][mark] ?? base[mark])) return false;
  return true;
}

/**
 * Alterna negrita o cursiva en el rango: si todo lo tenía, lo quita; si no, lo pone. El valor guardado es
 * `undefined` cuando coincide con el del nodo y explícito (`true`/`false`) cuando lo contradice.
 */
export function toggleMark(text: string, runs: readonly TextRun[] | undefined, start: number, end: number, mark: "bold" | "italic", base: BaseMarks): TextRun[] | undefined {
  const [a, b] = snapRange(text, start, end);
  if (a === b) return runs?.length ? [...runs] : undefined;
  const target = !rangeHas(text, runs, a, b, mark, base);
  const marks = marksOf(text, runs);
  for (let i = a; i < b; i++) {
    const { [mark]: _old, ...rest } = marks[i];
    marks[i] = target === base[mark] ? rest : { ...rest, [mark]: target };
  }
  return compact(runsFrom(text, marks));
}

/** Pone (`href`) o quita (`null`) el enlace del rango. El enlace se valida antes con `isSafeHref`. */
export function setLink(text: string, runs: readonly TextRun[] | undefined, start: number, end: number, href: string | null): TextRun[] | undefined {
  const [a, b] = snapRange(text, start, end);
  const marks = marksOf(text, runs);
  for (let i = a; i < b; i++) {
    const { href: _old, ...rest } = marks[i];
    marks[i] = href === null ? rest : { ...rest, href };
  }
  return compact(runsFrom(text, marks));
}

/** Enlace común a todo el rango (o el del carácter bajo el cursor); null si no hay o varía. */
export function linkAt(text: string, runs: readonly TextRun[] | undefined, start: number, end: number): string | null {
  const [a, b] = snapRange(text, start, end);
  const marks = marksOf(text, runs);
  if (a === b) return (marks[a] ?? marks[a - 1])?.href ?? null;
  const first = marks[a].href;
  for (let i = a; i < b; i++) if (marks[i].href !== first) return null;
  return first ?? null;
}

/** Trozo de texto con sus marcas, para pintar y exportar. Cubre todo el texto (los huecos van sin marcas). */
export interface TextSegment extends TextMarks { text: string }

export function textSegments(text: string, runs: readonly TextRun[] | undefined): TextSegment[] {
  if (!runs?.length) return text ? [{ text }] : [];
  const out: TextSegment[] = [];
  let at = 0;
  for (const r of runs) {
    const start = Math.max(at, Math.min(r.start, text.length));
    const end = Math.min(r.end, text.length);
    if (start > at) out.push({ text: text.slice(at, start) });
    if (end > start) out.push({ text: text.slice(start, end), ...(r.bold !== undefined ? { bold: r.bold } : {}), ...(r.italic !== undefined ? { italic: r.italic } : {}), ...(r.href !== undefined ? { href: r.href } : {}) });
    at = Math.max(at, end);
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

/**
 * Estilo CSS de un trozo (solo lo que contradice al nodo). Un enlace por tramo se ve subrayado y con el color del
 * texto en el lienzo y en todas las exportaciones, para que se distinga sin depender de los estilos del navegador.
 */
export function segmentCss(seg: TextMarks): { fontWeight?: number; fontStyle?: "italic" | "normal"; textDecorationLine?: "underline" } {
  return {
    ...(seg.bold === true ? { fontWeight: 700 } : seg.bold === false ? { fontWeight: 400 } : {}),
    ...(seg.italic === true ? { fontStyle: "italic" as const } : seg.italic === false ? { fontStyle: "normal" as const } : {}),
    ...(seg.href !== undefined ? { textDecorationLine: "underline" as const } : {}),
  };
}

/** Huella exacta de texto + tramos, para la guarda de edición concurrente. */
export function textRunsKey(text: string | undefined, runs: readonly TextRun[] | undefined): string {
  return JSON.stringify([text ?? "", runs ?? null]);
}

/**
 * Tramos efectivos de un texto cuyo contenido sustituye un override o una prop: los del override si trae los
 * suyos; si no, los del componente remapeados al texto nuevo (mismo texto = mismas marcas).
 */
export function effectiveRuns(baseText: string, baseRuns: readonly TextRun[] | undefined, text: string, ownRuns?: readonly TextRun[]): TextRun[] | undefined {
  if (ownRuns?.length) return [...ownRuns];
  return remapRuns(baseText, baseRuns, text);
}
