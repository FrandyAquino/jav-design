import { foldText } from "../../../core/model/text.ts";
import type { JavNode } from "../../../core/model/types.ts";
import { layerLabel } from "../../lib/doc.ts";
import { isSetRow } from "./variantLayers.ts";

/**
 * Buscar y filtrar capas (puro). Recorre el árbol real del documento: las mismas filas que pinta Capas, incluido el
 * contenido de slots (hijos reales de una instancia); el interior de una instancia, que se expande al pintar, no es
 * una fila y no participa. Filtrar nunca escribe el documento ni el plegado: solo dice qué filas se ven.
 */

export type LayerKind = "frame" | "component" | "text" | "media" | "shape" | "group";
export type LayerStateFilter = "any" | "visible" | "hidden" | "locked" | "unlocked";

export interface LayerQuery {
  text: string;
  kind: LayerKind | "any";
  state: LayerStateFilter;
}

export const EMPTY_LAYER_QUERY: LayerQuery = { text: "", kind: "any", state: "any" };

export const LAYER_KIND_OPTIONS: readonly { value: LayerKind | "any"; label: string; short?: string }[] = [
  { value: "any", label: "Todos los tipos", short: "Todos" },
  { value: "frame", label: "Frames" },
  { value: "component", label: "Componentes e instancias", short: "Componentes" },
  { value: "text", label: "Textos" },
  { value: "media", label: "Imágenes e iconos", short: "Imágenes" },
  { value: "shape", label: "Formas y vectores", short: "Formas" },
  { value: "group", label: "Grupos" },
];

export const LAYER_STATE_OPTIONS: readonly { value: LayerStateFilter; label: string; short?: string }[] = [
  { value: "any", label: "Cualquier estado", short: "Todas" },
  { value: "visible", label: "Visibles" },
  { value: "hidden", label: "Ocultas" },
  { value: "locked", label: "Bloqueadas" },
  { value: "unlocked", label: "Sin bloquear" },
];


export const isLayerQueryActive = (q: LayerQuery): boolean => foldText(q.text) !== "" || q.kind !== "any" || q.state !== "any";

export function layerKindOf(node: JavNode): LayerKind {
  if (node.reusable || node.type === "instance" || isSetRow(node)) return "component";
  switch (node.type) {
    case "text":
      return "text";
    case "image":
    case "icon":
      return "media";
    case "group":
      return "group";
    case "frame":
      return "frame";
    default:
      return "shape";
  }
}

function stateMatches(node: JavNode, state: LayerStateFilter): boolean {
  // Solo la marca propia (la que muestran el ojo y el candado de la fila), no la heredada del padre.
  switch (state) {
    case "any":
      return true;
    case "visible":
      return node.visible !== false;
    case "hidden":
      return node.visible === false;
    case "locked":
      return node.locked === true;
    case "unlocked":
      return node.locked !== true;
  }
}

export interface LayerFilterResult {
  matches: Set<string>;
  /** Coincidencias y sus ancestros (contexto): las filas que se ven. */
  keep: Set<string>;
  matchCount: number;
  total: number;
}

/** null = sin filtro activo (el árbol se ve con su plegado normal). */
export function filterLayers(roots: readonly JavNode[], query: LayerQuery): LayerFilterResult | null {
  if (!isLayerQueryActive(query)) return null;
  const needle = foldText(query.text);
  const matches = new Set<string>();
  const keep = new Set<string>();
  let total = 0;
  const visit = (node: JavNode): boolean => {
    total++;
    let kept = false;
    for (const c of node.children ?? []) if (visit(c)) kept = true;
    const hit =
      (query.kind === "any" || layerKindOf(node) === query.kind) &&
      stateMatches(node, query.state) &&
      (!needle || foldText(layerLabel(node)).includes(needle) || foldText(node.text ?? "").includes(needle) || foldText(node.id) === needle);
    if (hit) matches.add(node.id);
    if (hit || kept) keep.add(node.id);
    return hit || kept;
  };
  for (const r of roots) visit(r);
  return { matches, keep, matchCount: matches.size, total };
}

export function layerFilterStatus(r: LayerFilterResult): string {
  const of = `${r.total} ${r.total === 1 ? "capa" : "capas"}`;
  return r.matchCount === 0 ? `Sin coincidencias en ${of}` : `${r.matchCount} de ${of}`;
}

/** Coincidencia siguiente (o anterior) a la elegida en el orden de las filas, dando la vuelta. */
export function nextMatch(visible: readonly string[], matches: ReadonlySet<string> | undefined, current: string | undefined, dir: 1 | -1): string | undefined {
  const ids = visible.filter((id) => matches?.has(id));
  if (!ids.length) return undefined;
  const at = current ? ids.indexOf(current) : -1;
  if (at < 0) return dir === 1 ? ids[0] : ids.at(-1);
  return ids[(at + dir + ids.length) % ids.length];
}
