import { axesOf, isVariantSet, ownRecord } from "../../../core/model/componentVariants.ts";
import type { JavNode, PropBinding } from "../../../core/model/types.ts";

/**
 * Capas con variantes y propiedades (spec 031 · D13). Puro: qué añade cada fila (icono del conjunto, chip de
 * valores de una variante, marca de capa vinculada) y su nombre accesible. Sin `locate`: el panel pasa a cada fila
 * lo que sabe su padre, así el árbol sigue siendo O(n).
 */

/** ¿La fila es un conjunto de variantes? (icono `Boxes` y nombre en color de componente). */
export const isSetRow = (node: JavNode): boolean => isVariantSet(node);

/** Lo que una fila de variante añade a su nombre. */
export interface VariantChip {
  /** Valores en orden de ejes: «sm · hover». */
  chip: string;
  /** Tooltip con los nombres de eje: «Tamaño: sm · Estado: hover». */
  tip: string;
  /** Texto extra del nombre accesible: «, variante sm, hover». */
  suffix: string;
}

/** Chip por id de cada variante hija de `set` (en orden de ejes; un eje sin valor se salta); null si no es un conjunto. */
export function variantChips(set: JavNode): Map<string, VariantChip> | null {
  if (!isVariantSet(set)) return null;
  const axes = axesOf(set);
  const out = new Map<string, VariantChip>();
  for (const child of set.children ?? []) {
    if (!child.reusable) continue;
    const raw = ownRecord(child.variant);
    if (!raw) continue;
    const parts: { axis: string; value: string }[] = [];
    for (const axis of axes) {
      const v = Object.hasOwn(raw, axis.id) ? raw[axis.id] : undefined;
      if (typeof v === "string" && v) parts.push({ axis: typeof axis.name === "string" && axis.name ? axis.name : axis.id, value: v });
    }
    if (!parts.length) continue;
    out.set(child.id, {
      chip: parts.map((p) => p.value).join(" · "),
      tip: parts.map((p) => `${p.axis}: ${p.value}`).join(" · "),
      suffix: `, variante ${parts.map((p) => p.value).join(", ")}`,
    });
  }
  return out;
}

/** Nombres de las propiedades declaradas en `owner` (id → nombre). */
function propNames(owner: JavNode): Map<string, string> {
  const out = new Map<string, string>();
  const list = owner.componentProps;
  if (!Array.isArray(list)) return out;
  for (const d of list) if (d && typeof d.id === "string") out.set(d.id, typeof d.name === "string" && d.name ? d.name : d.id);
  return out;
}

/**
 * Nombres de propiedades que pueden vincular los hijos de `node` (D3: dueño = componente más cercano, o su conjunto
 * si es una variante). `parentIsSet`: la fila es hija directa de un conjunto; `inherited`: lo que recibió de su padre.
 * Dentro de una instancia nada se vincula (null).
 */
export function childPropNames(node: JavNode, parentIsSet: boolean, inherited: ReadonlyMap<string, string> | null): ReadonlyMap<string, string> | null {
  if (node.type === "instance") return null;
  if (isVariantSet(node)) return propNames(node);
  if (node.reusable) return parentIsSet && inherited ? inherited : propNames(node);
  return inherited;
}

/** Marca de una capa vinculada. */
export interface BindMark {
  /** Tooltip: «Vinculada a «Etiqueta»» (varias: «Vinculada a «Icono» y «Etiqueta»»). */
  tip: string;
  /** Texto extra del nombre accesible: «, vinculada a Etiqueta». */
  suffix: string;
}

const FIELDS: readonly (keyof PropBinding)[] = ["visible", "text", "ref"];

const joinNames = (names: string[], quote: boolean) => {
  const q = names.map((n) => (quote ? `«${n}»` : n));
  return q.length > 1 ? `${q.slice(0, -1).join(", ")} y ${q[q.length - 1]}` : (q[0] ?? "");
};

/** Marca de vínculo de `node` con los nombres de su dueño (id si no lo encuentra); null si no tiene `bind`. */
export function bindMark(node: JavNode, names: ReadonlyMap<string, string> | null): BindMark | null {
  const bind = ownRecord(node.bind);
  if (!bind) return null;
  const labels: string[] = [];
  for (const f of FIELDS) {
    const id = Object.hasOwn(bind, f) ? bind[f] : undefined;
    if (typeof id !== "string" || !id) continue;
    const label = names?.get(id) ?? id;
    if (!labels.includes(label)) labels.push(label);
  }
  if (!labels.length) return null;
  return { tip: `Vinculada a ${joinNames(labels, true)}`, suffix: `, vinculada a ${joinNames(labels, false)}` };
}
