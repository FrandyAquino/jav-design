// Lógica pura de la sección «Efectos» (spec 012 · E): sombras (exteriores e interiores) y los dos desenfoques.
import { compactShadows, MAX_BLUR, MAX_SHADOWS, shadowsOf } from "../../../core/model/paints.ts";
import type { NumValue, Shadow } from "../../../core/model/types.ts";

export type EffectType = "shadow" | "inner" | "blur" | "backdrop";

/** Lo que la sección lee del nodo (formas simples o listas). */
export interface EffectsTarget {
  shadow?: Shadow | Shadow[];
  blur?: NumValue;
  backdropBlur?: NumValue;
}

/** Cambios para `update`: solo las claves que cambian (`null` = quitar). */
export interface EffectsPatch {
  shadow?: Shadow | Shadow[] | null;
  blur?: NumValue | null;
  backdropBlur?: NumValue | null;
}

export interface EffectRow {
  type: EffectType;
  /** Índice de la sombra en la lista (solo sombras). */
  shadowIndex?: number;
  /** Para el `key` de React: estable mientras no se reordene. */
  key: string;
}

/** La sombra de siempre (la que añadía «Sombra»). */
export const DEFAULT_SHADOW: Shadow = { x: 0, y: 8, blur: 24, spread: -6, color: "rgba(20,19,26,0.18)" };
export const DEFAULT_BLUR = 8;
export const DEFAULT_BACKDROP_BLUR = 16;

export const EFFECT_TYPE_OPTIONS: readonly { value: EffectType; label: string }[] = [
  { value: "shadow", label: "Sombra" },
  { value: "inner", label: "Sombra interior" },
  { value: "blur", label: "Desenfoque de capa" },
  { value: "backdrop", label: "Desenfoque de fondo" },
];

/** Campos de una sombra con su tooltip. */
export const SHADOW_FIELDS: readonly { key: "x" | "y" | "blur" | "spread"; label: string; title: string }[] = [
  { key: "x", label: "X", title: "Desplazamiento horizontal" },
  { key: "y", label: "Y", title: "Desplazamiento vertical" },
  { key: "blur", label: "Desenfoque", title: "Radio del desenfoque" },
  { key: "spread", label: "Extensión", title: "Crece (+) o encoge (−) la sombra" },
];

export const EFFECT_REASONS = {
  full: "No caben más efectos",
  blurTaken: "Ya hay un desenfoque de capa",
  backdropTaken: "Ya hay un desenfoque de fondo",
  shadowsFull: `Máximo ${MAX_SHADOWS} sombras`,
} as const;

export const BACKDROP_NOTE = "Se ve a través de los rellenos translúcidos de esta capa.";
export const BLUR_TITLE = `Radio en px, de 0 a ${MAX_BLUR}`;

const has = (v: NumValue | undefined | null) => v !== undefined && v !== null;

/** Filas en orden: las sombras (la de arriba primero), luego «Desenfoque de capa» y «Desenfoque de fondo». */
export function effectRows(node: EffectsTarget): EffectRow[] {
  const rows: EffectRow[] = shadowsOf(node.shadow).map((s, i) => ({ type: s.inset ? "inner" : "shadow", shadowIndex: i, key: `shadow-${i}` }));
  if (has(node.blur)) rows.push({ type: "blur", key: "blur" });
  if (has(node.backdropBlur)) rows.push({ type: "backdrop", key: "backdrop" });
  return rows;
}

/** Motivo por el que «Añadir efecto» está deshabilitado: 8 sombras y los dos desenfoques puestos. */
export function addEffectBlocker(node: EffectsTarget): string | null {
  return shadowsOf(node.shadow).length >= MAX_SHADOWS && has(node.blur) && has(node.backdropBlur) ? EFFECT_REASONS.full : null;
}

/**
 * «Añadir efecto»: una sombra por defecto arriba. Con 8 sombras, el desenfoque que falte (primero el de capa).
 * Sin hueco, `null`.
 */
export function addEffect(node: EffectsTarget): EffectsPatch | null {
  const shadows = shadowsOf(node.shadow);
  if (shadows.length < MAX_SHADOWS) return { shadow: compactShadows([{ ...DEFAULT_SHADOW }, ...shadows]) };
  if (!has(node.blur)) return { blur: DEFAULT_BLUR };
  if (!has(node.backdropBlur)) return { backdropBlur: DEFAULT_BACKDROP_BLUR };
  return null;
}

/** Motivo por el que una opción de «Tipo de efecto» está deshabilitada en la fila `row`, o `null`. */
export function effectTypeBlocker(node: EffectsTarget, row: EffectRow, type: EffectType): string | null {
  if (type === row.type) return null;
  if (type === "blur" && has(node.blur)) return EFFECT_REASONS.blurTaken;
  if (type === "backdrop" && has(node.backdropBlur)) return EFFECT_REASONS.backdropTaken;
  const fromBlur = row.type === "blur" || row.type === "backdrop";
  if ((type === "shadow" || type === "inner") && fromBlur && shadowsOf(node.shadow).length >= MAX_SHADOWS) return EFFECT_REASONS.shadowsFull;
  return null;
}

const withInset = (s: Shadow, inset: boolean): Shadow => {
  const { inset: _old, ...rest } = s;
  return inset ? { ...rest, inset: true } : rest;
};

/**
 * Cambia el tipo de una fila en un solo lote: sombra ↔ interior (`inset`); sombra → desenfoque (quita la sombra y
 * pone `blur: 8` o `backdropBlur: 16`); desenfoque → sombra (quita el desenfoque y añade la de por defecto al
 * final, donde estaba la fila); desenfoque de capa ↔ de fondo (conserva el radio). Bloqueado (ver
 * `effectTypeBlocker`) o sin cambio: `null`.
 */
export function changeEffectType(node: EffectsTarget, row: EffectRow, type: EffectType): EffectsPatch | null {
  if (type === row.type || effectTypeBlocker(node, row, type)) return null;
  const shadows = shadowsOf(node.shadow);
  const blurValue = (t: "blur" | "backdrop") => (t === "blur" ? DEFAULT_BLUR : DEFAULT_BACKDROP_BLUR);
  if (row.type === "shadow" || row.type === "inner") {
    const i = row.shadowIndex ?? -1;
    if (!shadows[i]) return null;
    if (type === "shadow" || type === "inner") {
      shadows[i] = withInset(shadows[i], type === "inner");
      return { shadow: compactShadows(shadows) };
    }
    const rest = shadows.filter((_, j) => j !== i);
    return { shadow: compactShadows(rest), [type === "blur" ? "blur" : "backdropBlur"]: blurValue(type) };
  }
  const fromKey = row.type === "blur" ? "blur" : "backdropBlur";
  if (type === "blur" || type === "backdrop") {
    const value = node[fromKey] ?? blurValue(type);
    return { [fromKey]: null, [type === "blur" ? "blur" : "backdropBlur"]: value };
  }
  return { [fromKey]: null, shadow: compactShadows([...shadows, withInset({ ...DEFAULT_SHADOW }, type === "inner")]) };
}

/** «Quitar efecto». */
export function removeEffect(node: EffectsTarget, row: EffectRow): EffectsPatch {
  if (row.type === "blur") return { blur: null };
  if (row.type === "backdrop") return { backdropBlur: null };
  return { shadow: compactShadows(shadowsOf(node.shadow).filter((_, i) => i !== row.shadowIndex)) };
}

/** Ojo de una sombra (los desenfoques no tienen). */
export function toggleShadow(node: EffectsTarget, index: number): EffectsPatch {
  const shadows = shadowsOf(node.shadow);
  if (shadows[index]) {
    const { visible, ...rest } = shadows[index];
    shadows[index] = visible === false ? rest : { ...rest, visible: false };
  }
  return { shadow: compactShadows(shadows) };
}

/** Cambia campos de una sombra. El desenfoque no baja de 0; sin número, la sombra no cambia. */
export function setShadow(node: EffectsTarget, index: number, changes: Partial<Pick<Shadow, "x" | "y" | "blur" | "spread" | "color">>): EffectsPatch {
  const shadows = shadowsOf(node.shadow);
  const current = shadows[index];
  if (current) {
    const next: Shadow = { ...current };
    for (const [k, v] of Object.entries(changes) as [keyof typeof changes, number | string | undefined][]) {
      if (k === "color") {
        if (typeof v === "string" && v) next.color = v;
      } else if (typeof v === "number" && Number.isFinite(v)) next[k] = k === "blur" ? Math.max(0, v) : v;
    }
    shadows[index] = next;
  }
  return { shadow: compactShadows(shadows) };
}

/** Reordena sombras (⌥↑ = −1, ⌥↓ = +1 sobre el selector de tipo). Fuera de rango, sin cambio. */
export function moveShadow(node: EffectsTarget, index: number, delta: number): EffectsPatch {
  const shadows = shadowsOf(node.shadow);
  const to = index + delta;
  if (shadows[index] && to >= 0 && to < shadows.length && to !== index) {
    const [moved] = shadows.splice(index, 1);
    shadows.splice(to, 0, moved);
  }
  return { shadow: compactShadows(shadows) };
}

/** Radio de un desenfoque: un número se ajusta a 0–250; una `$variable` pasa tal cual. */
export function clampBlur(v: NumValue): NumValue {
  if (typeof v === "string") return v;
  return Number.isFinite(v) ? Math.min(MAX_BLUR, Math.max(0, v)) : 0;
}
