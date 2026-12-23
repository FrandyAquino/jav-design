/**
 * Lectores seguros y contexto común de la conversión Pen → Jav (spec 064). Puro.
 *
 * Todo lo que viene de Pen es dato hostil: se lee con comprobación de tipo y rango, nunca con `as`. Cualquier
 * propiedad puede ser `$variable`: los lectores `pen*` la resuelven contra `PenCtx.vars` con los modos de tema
 * activos (los del nodo y sus antepasados sobre los predeterminados) y, si no hay valor, avisan y devuelven
 * `undefined` (la propiedad se omite; Jav pone su valor por defecto).
 */
import { isSafeColor } from "../model/safe.ts";
import { oneLine } from "../model/text.ts";
import type { PenVariable, PenVariableType, PenVariableValue } from "./penTypes.ts";

export type PenObj = Record<string, unknown>;

/** Topes de la tabla de variables y de temas (dato hostil). */
export const PEN_VAR_LIMITS = { maxVariables: 4000, maxValues: 64, maxAxes: 32, maxName: 200, maxAlias: 8 } as const;

/** Textos de aviso compartidos (los módulos añaden los suyos; se agrupan por texto exacto con «(×N)»). */
export const PEN_WARN = {
  variables: "No se pudieron resolver algunas variables de Pen. Se omitieron esas propiedades.",
  axes: "Hay demasiados ejes de tema en Pen. Se conservaron los más cercanos a cada capa.",
} as const;

export const isObj = (v: unknown): v is PenObj => typeof v === "object" && v !== null && !Array.isArray(v);
/**
 * Mayor magnitud que se lee de Pen. Un 1e308 hostil no puede llegar a `Infinity` al redondear (el servidor
 * rechazaría TODO el pegado): ninguna medida real de un diseño pasa de diez millones de píxeles.
 */
export const PEN_MAX_ABS = 10_000_000;
/** Número finito, acotado a ±`PEN_MAX_ABS` y redondeado a centésimas (sin resolver variables). */
export const num = (v: unknown): number | undefined => {
  if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
  const r = Math.round(Math.min(PEN_MAX_ABS, Math.max(-PEN_MAX_ABS, v)) * 100) / 100;
  return r || 0;
};
export const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Imágenes que la persona dio al pegar (carpeta elegida en el editor): nombre de archivo → `data:` ya comprobado. */
export interface PenImages {
  /** `url` tal cual viene en Pen (`./a.png`, `file:///…/a.png`); quien implementa empareja por nombre de archivo. */
  get(url: string): { src: string; width: number; height: number } | null;
  /** Caracteres de `src` que aún caben en el documento; cada uso lo gasta (mutable a propósito, compartido). */
  budget: { chars: number };
}

/** Variables y ejes de tema del documento de Pen, ya validados (`readPenVariables`). */
export interface PenVarTable {
  vars: ReadonlyMap<string, PenVariable>;
  /** Eje → valores; el primero es el predeterminado. */
  themes: ReadonlyMap<string, readonly string[]>;
}

/**
 * Contexto de conversión. Es inmutable salvo las memorias y `images.budget`, que se comparten entre todos los
 * contextos derivados con `withTheme`.
 */
export interface PenCtx {
  /** Aviso para la persona (español, una línea). Se agrupan por texto exacto. */
  readonly warn: (message: string) => void;
  /** Tabla de variables, o `null` si el portapapeles no la trae. */
  readonly vars: PenVarTable | null;
  /** Modos de tema activos en este punto del árbol (predeterminados ⊕ `theme` de cada antepasado y del nodo). */
  readonly theme: Readonly<Record<string, string>>;
  /** Imágenes elegidas por la persona, o `null` (entonces las imágenes quedan como marcador). */
  readonly images: PenImages | null;
  /** Memorias compartidas por toda la conversión (p. ej. familia de Pen → familia de Jav, que recorre el catálogo). */
  readonly memo: { readonly fonts: Map<string, { family: string; substituted: boolean }> };
}

export function createPenCtx(warn: (message: string) => void, opts: { vars?: PenVarTable | null; images?: PenImages | null } = {}): PenCtx {
  const vars = opts.vars ?? null;
  const theme: Record<string, string> = {};
  if (vars) for (const [axis, values] of vars.themes) if (values[0] !== undefined) theme[axis] = values[0];
  return { warn, vars, theme, images: opts.images ?? null, memo: { fonts: new Map() } };
}

/** `theme` crudo de un nodo → eje → valor, con topes. */
function readTheme(raw: unknown): Record<string, string> | null {
  if (!isObj(raw)) return null;
  const out: Record<string, string> = {};
  let n = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (++n > PEN_VAR_LIMITS.maxAxes) break;
    if (typeof v === "string" && k.length <= PEN_VAR_LIMITS.maxName && v.length <= PEN_VAR_LIMITS.maxName) out[k] = v;
  }
  return n ? out : null;
}

/** Contexto para el subárbol de un nodo con `theme` (el mismo si no lo tiene). */
export function withTheme(ctx: PenCtx, rawTheme: unknown): PenCtx {
  const t = readTheme(rawTheme);
  if (!t || !ctx.vars) return ctx;
  // Los ejes locales tienen prioridad. No copiar un número creciente de ejes en cada nivel.
  let remaining = PEN_VAR_LIMITS.maxAxes - Object.keys(t).length;
  for (const [axis, value] of Object.entries(ctx.theme)) {
    if (Object.hasOwn(t, axis)) continue;
    if (remaining === 0) { ctx.warn(PEN_WARN.axes); break; }
    t[axis] = value;
    remaining--;
  }
  return { ...ctx, theme: t };
}

const VAR_TYPES: readonly PenVariableType[] = ["boolean", "color", "number", "string"];
const isVarValue = (v: unknown): v is PenVariableValue => typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v));

/** `variables` y `themes` de un documento de Pen → tabla validada (o `null` si no hay nada útil). */
export function readPenVariables(variables: unknown, themes: unknown): PenVarTable | null {
  const vars = new Map<string, PenVariable>();
  if (isObj(variables)) {
    for (const [name, def] of Object.entries(variables)) {
      if (vars.size >= PEN_VAR_LIMITS.maxVariables) break;
      if (name.length > PEN_VAR_LIMITS.maxName || !isObj(def)) continue;
      const type = VAR_TYPES.find((t) => t === def.type);
      if (!type) continue;
      const list = Array.isArray(def.value) ? def.value.slice(0, PEN_VAR_LIMITS.maxValues) : [{ value: def.value }];
      const values: PenVariable["values"] = [];
      for (const e of list) {
        if (!isObj(e) || !isVarValue(e.value)) continue;
        const theme = readTheme(e.theme);
        values.push(theme ? { value: e.value, theme } : { value: e.value });
      }
      if (values.length) vars.set(name, { type, values });
    }
  }
  const axes = new Map<string, readonly string[]>();
  if (isObj(themes)) {
    for (const [axis, values] of Object.entries(themes)) {
      if (axes.size >= PEN_VAR_LIMITS.maxAxes) break;
      if (axis.length > PEN_VAR_LIMITS.maxName || !Array.isArray(values)) continue;
      const vs = values.filter((v): v is string => typeof v === "string" && v.length <= PEN_VAR_LIMITS.maxName).slice(0, PEN_VAR_LIMITS.maxValues);
      if (vs.length) axes.set(axis, vs);
    }
  }
  return vars.size || axes.size ? { vars, themes: axes } : null;
}

/**
 * Valor crudo con `$variable` resuelta (alias encadenados ≤ 8, sin ciclos): gana la ÚLTIMA entrada cuyo tema
 * se cumple con `ctx.theme`. Sin valor → aviso `PEN_WARN.variables` y `undefined`. Lo que no es `$…` se devuelve tal cual.
 */
export function penValue(v: unknown, ctx: PenCtx): unknown {
  let cur = v;
  for (let i = 0; i <= PEN_VAR_LIMITS.maxAlias; i++) {
    if (typeof cur !== "string" || !cur.startsWith("$")) return cur;
    const def = ctx.vars?.vars.get(cur.slice(1));
    let next: PenVariableValue | undefined;
    for (const e of def?.values ?? []) {
      if (!e.theme || Object.entries(e.theme).every(([axis, val]) => ctx.theme[axis] === val)) next = e.value;
    }
    if (next === undefined) break;
    cur = next;
  }
  ctx.warn(PEN_WARN.variables);
  return undefined;
}

/** Número (resuelve variables), redondeado a centésimas. */
export const penNum = (v: unknown, ctx: PenCtx): number | undefined => num(penValue(v, ctx));
export const penStr = (v: unknown, ctx: PenCtx): string | undefined => str(penValue(v, ctx));
export function penBool(v: unknown, ctx: PenCtx): boolean | undefined {
  const r = penValue(v, ctx);
  return typeof r === "boolean" ? r : undefined;
}

/** Color de Pen (`#RGB`, `#RRGGBB`, `#RRGGBBAA` o `$variable`) si Jav lo acepta. */
export function penColor(v: unknown, ctx: PenCtx): string | undefined {
  const c = penStr(v, ctx)?.trim();
  return c && isSafeColor(c) ? c : undefined;
}

/** `enabled` del nodo o de una capa (`false` o variable que vale `false` = apagado). */
export const penEnabled = (raw: PenObj, ctx: PenCtx): boolean => penBool(raw.enabled, ctx) !== false;

/** Aviso estándar de tipo de capa que no se traduce (el nodo se omite). */
export function warnUnsupported(type: string | undefined, ctx: PenCtx): null {
  ctx.warn(`Capas de tipo «${oneLine(type ?? "desconocido", 30)}» no se traducen y se omitieron.`);
  return null;
}
