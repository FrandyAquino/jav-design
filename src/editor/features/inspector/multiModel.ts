// Lógica pura del Inspector de selección múltiple (spec 016 · D7): valor común o «Mixto», resumen por tipo,
// qué secciones se ven y las ops del lote «Editar selección». Sin React ni DOM.
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument, JavNode, NodeProps } from "../../../core/model/types.ts";
import type { Op } from "../../../core/operations/ops.ts";
import { findResolved } from "../../../core/render/resolve.ts";
import { isAbsolute } from "../../lib/doc.ts";

/** Las capas difieren en esa prop: el campo sale vacío con el placeholder «Mixto». */
export const MIXED: unique symbol = Symbol("mixto");
export type Shared<T> = T | typeof MIXED;
export const MIXED_LABEL = "Mixto";

/** Props del lote: `null` borra la clave (como en `update`). */
export type MultiProps = Partial<Record<keyof NodeProps, unknown>>;

/** Valor por defecto de las props que lo tienen: una capa sin la clave cuenta como si la tuviera con este valor. */
const DEFAULTS: Partial<Record<keyof NodeProps, unknown>> = {
  opacity: 1,
  blendMode: "normal",
  rotation: 0,
  textAlign: "left",
  fontSize: 16,
  fontWeight: 400,
  x: 0,
  y: 0,
};

/**
 * Valor común de `key` en todas las capas (comparado con `JSON.stringify`, así `$a` = `$a` y las listas cuentan
 * enteras). Ausente = el valor por defecto del tipo (`DEFAULTS`). Sin capas o si alguna difiere → `MIXED`.
 */
export function sharedValue<K extends keyof NodeProps>(nodes: readonly JavNode[], key: K): Shared<NodeProps[K] | undefined> {
  if (nodes.length === 0) return MIXED;
  const valueOf = (n: JavNode) => (n[key] === undefined ? DEFAULTS[key] : n[key]) as NodeProps[K] | undefined;
  const first = valueOf(nodes[0]);
  const json = JSON.stringify(first);
  for (const n of nodes.slice(1)) if (JSON.stringify(valueOf(n)) !== json) return MIXED;
  return first;
}

/** Número común de una lista de medidas (W/H medidos en el canvas), redondeado; distintos o sin medidas → `MIXED`. */
export function sharedNumber(values: readonly number[]): Shared<number> {
  if (values.length === 0) return MIXED;
  const first = Math.round(values[0]);
  return values.every((v) => Math.round(v) === first) ? first : MIXED;
}

/** Radio común: con esquinas por separado iguales cuenta el número; con esquinas distintas o radios distintos, «Mixto». */
export function sharedRadius(nodes: readonly JavNode[]): Shared<NodeProps["radius"] | number> {
  const flat = nodes.map((n) => {
    const r = n.radius ?? 0;
    return Array.isArray(r) && r.every((c) => JSON.stringify(c) === JSON.stringify(r[0])) ? r[0] : r;
  });
  if (flat.some((r) => Array.isArray(r))) return MIXED;
  const json = JSON.stringify(flat[0]);
  return flat.length > 0 && flat.every((r) => JSON.stringify(r) === json) ? flat[0] : MIXED;
}

/** Lo que muestra un campo: el valor común como texto/número o vacío si es «Mixto». */
export const shown = <T>(v: Shared<T>): T | undefined => (v === MIXED ? undefined : v);
export const placeholderOf = (v: Shared<unknown>, fallback?: string): string | undefined => (v === MIXED ? MIXED_LABEL : fallback);

// ── Resumen y secciones ───────────────────────────────────────────────

// Todos los tipos (el compilador avisa si falta uno nuevo): nunca sale el tipo crudo en inglés.
const SINGULAR: Readonly<Record<JavNode["type"], string>> = {
  rect: "rectángulo",
  ellipse: "elipse",
  text: "texto",
  image: "imagen",
  icon: "icono",
  instance: "instancia",
  frame: "frame",
  group: "grupo",
  path: "trazado",
  polygon: "polígono",
  star: "estrella",
};
const PLURAL: Readonly<Record<JavNode["type"], string>> = {
  rect: "rectángulos",
  ellipse: "elipses",
  text: "textos",
  image: "imágenes",
  icon: "iconos",
  instance: "instancias",
  frame: "frames",
  group: "grupos",
  path: "trazados",
  polygon: "polígonos",
  star: "estrellas",
};

/** «2 rectángulos · 1 texto»: cuántas capas hay de cada tipo, en el orden en que aparecen. */
export function typeSummary(types: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const t of types) counts.set(t, (counts.get(t) ?? 0) + 1);
  return [...counts]
    .map(([t, n]) => `${n} ${((n === 1 ? SINGULAR : PLURAL) as Readonly<Record<string, string | undefined>>)[t] ?? t}`)
    .join(" · ");
}

/** Tipo de una capa tal como lo ve la persona: una instancia es «instancia» (no el frame que expande). */
export function layerType(doc: JavDocument, id: string): string | null {
  return locate(doc, id)?.node.type ?? findResolved(doc, id)?.type ?? null;
}

const ROUNDED = new Set(["frame", "rect", "image", "instance"]);
const UNPAINTED = new Set(["text", "icon", "group"]);

export interface MultiSections {
  /** X e Y: todas son libres (padre sin auto layout o `absolute`). */
  position: boolean;
  /** «Radio»: todas son frame, rect, imagen o instancia. */
  radius: boolean;
  /** «Relleno»: ninguna es texto, icono ni grupo. */
  fill: boolean;
  /** «Texto»: todas son texto. */
  text: boolean;
}

/** Qué secciones se ven con estas capas. `types` y `free` van en el mismo orden que la selección. */
export function multiSections(types: readonly string[], free: readonly boolean[]): MultiSections {
  return {
    position: free.length > 0 && free.every(Boolean),
    radius: types.length > 0 && types.every((t) => ROUNDED.has(t)),
    fill: types.length > 0 && !types.some((t) => UNPAINTED.has(t)),
    text: types.length > 0 && types.every((t) => t === "text"),
  };
}

/** Todo lo que el Inspector múltiple necesita del documento, de una pasada. Ids que ya no existen se ignoran. */
export function multiState(doc: JavDocument, ids: readonly string[]) {
  const live = ids.filter((id) => findResolved(doc, id));
  const nodes = live.map((id) => findResolved(doc, id)!);
  const types = live.map((id) => layerType(doc, id) ?? "frame");
  const free = live.map((id) => isAbsolute(doc, id));
  return { ids: live, nodes, types, summary: typeSummary(types), sections: multiSections(types, free) };
}

// ── Lote ──────────────────────────────────────────────────────────────

/** Un `update` por id con las mismas props (los internos de instancia quedan como override). Sin props → sin ops. */
export function updateManyOps(ids: readonly string[], props: MultiProps): Op[] {
  if (Object.keys(props).length === 0) return [];
  return ids.map((id): Op => ({ op: "update", id, props: { ...props } }));
}
