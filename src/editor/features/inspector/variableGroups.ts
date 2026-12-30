import type { Variable } from "../../../core/model/types.ts";

// Vista de Variables por colección y grupo (Pen ha4WG · Estado 9). Puro: solo lee nombres y valores, no cambia el modelo.
// Una «colección» y un «grupo» son prefijos del nombre (`jav.text.size.h1` → `jav.text` · `text.size` · `size.h1`);
// el documento no guarda nada nuevo.

export type Entry = [string, Variable];

export interface VarPath {
  /** Prefijo de colección (`jav.text`); vacío si el nombre no tiene puntos. */
  collection: string;
  /** Grupo plegable dentro de la colección (`text.size`). */
  group: string;
  /** Texto de la fila (`size.h1`). */
  label: string;
}

/**
 * Colección, grupo y etiqueta de un nombre. Con 4+ segmentos el grupo solapa un segmento con la colección y otro con la
 * etiqueta (`jav.text` · `text.size` · `size.h1`), que es como lo nombra el diseño; con menos, se reparte lo que hay.
 */
export function varPath(name: string): VarPath {
  const s = name.split(".");
  if (s.length === 1) return { collection: "", group: "", label: name };
  if (s.length === 2) return { collection: s[0], group: s[0], label: s[1] };
  if (s.length === 3) return { collection: `${s[0]}.${s[1]}`, group: s[1], label: s[2] };
  return { collection: `${s[0]}.${s[1]}`, group: `${s[1]}.${s[2]}`, label: s.slice(2).join(".") };
}

/** Colecciones con su recuento, en orden alfabético; la vacía («Sin colección») al final. */
export function collectionsOf(entries: readonly Entry[]): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const [name] of entries) {
    const c = varPath(name).collection;
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => (a.name === "" ? 1 : b.name === "" ? -1 : a.name.localeCompare(b.name)));
}

export interface VarGroup {
  /** Prefijo completo (`jav.text.size`): identidad del grupo. Dos colecciones con el mismo grupo no se mezclan. */
  id: string;
  key: string;
  /** Cabecera: el grupo, o el prefijo completo si otra colección visible tiene uno igual. */
  title: string;
  rows: Entry[];
}

/** Grupos en el orden en que aparecen; dentro, el orden del documento (el que dio quien creó la escala, de mayor a menor o al revés). */
export function groupRows(entries: readonly Entry[]): VarGroup[] {
  const groups = new Map<string, VarGroup>();
  const repeated = new Map<string, number>();
  for (const entry of entries) {
    const parts = entry[0].split(".");
    const id = parts.slice(0, Math.min(3, parts.length - 1)).join(".");
    const found = groups.get(id);
    if (found) { found.rows.push(entry); continue; }
    const key = varPath(entry[0]).group;
    groups.set(id, { id, key, title: key, rows: [entry] });
    repeated.set(key, (repeated.get(key) ?? 0) + 1);
  }
  return [...groups.values()].map((g) => (repeated.get(g.key)! > 1 ? { ...g, title: g.id } : g));
}

/** Número en español: coma decimal y sin separador de miles (`-0,8`, `1440`). */
export function formatNumber(n: number): string {
  return String(n).replace(".", ",");
}

/** Unidad que se pinta junto al valor: pesos, interlineados, opacidades y factores no son píxeles. */
export function unitOf(name: string): string {
  return /(weight|leading|line-?height|opacity|ratio|scale|z-?index|factor|duration|ms\b)/i.test(name) ? "" : "px";
}

export type ScaleKind = "bar" | "tracking" | "weight" | "none";

/** Qué muestra la columna «Escala»: barra proporcional, muestra «AVA» con el tracking o «Aa» con el peso. */
export function scaleKind(group: string, type: Variable["type"]): ScaleKind {
  if (type !== "number") return "none";
  if (/(tracking|letter)/i.test(group)) return "tracking";
  if (/weight/i.test(group)) return "weight";
  return "bar";
}

/** Ancho de la barra (máx. `full` px): proporcional al mayor valor absoluto del grupo, nunca menos de 2 px para que se vea. */
export function barWidth(value: number, max: number, full = 38): number {
  if (!(max > 0) || !Number.isFinite(value)) return 2;
  return Math.max(2, Math.min(full, Math.round((full * Math.abs(value)) / max)));
}

/** Mayor valor absoluto numérico del grupo (base de las barras). */
export function groupMax(rows: readonly Entry[]): number {
  let max = 0;
  for (const [, v] of rows) if (typeof v.value === "number" && Number.isFinite(v.value)) max = Math.max(max, Math.abs(v.value));
  return max;
}

/**
 * Resumen de la cabecera del grupo: abierto, el recuento; plegado y numérico, también el rango (`5 · 400–800`),
 * porque es lo que se pierde de vista al plegar.
 */
export function groupSummary(rows: readonly Entry[], open: boolean): string {
  const count = String(rows.length);
  if (open || rows.length < 2) return count;
  const nums = rows.map(([, v]) => v.value).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (nums.length !== rows.length) return count;
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  return min === max ? count : `${count} · ${formatNumber(min)}–${formatNumber(max)}`;
}
