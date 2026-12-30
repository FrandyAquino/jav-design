import type { DragEvent } from "react";
import { create } from "zustand";
import { containerRefOf } from "../../../core/model/slots.ts";
import { apply, invert } from "../../../core/model/transform.ts";
import { locate, walk } from "../../../core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../core/model/types.ts";
import type { Op } from "../../../core/operations/ops.ts";
import { withMaterialized } from "../../lib/canvasMount.ts";
import { linearMatrixOf, nodeEl, worldEl } from "../../lib/dom.ts";
import { findResolvedInEditor, locateInEditor } from "../../lib/documentLookup.ts";
import { topLayers } from "../../lib/doc.ts";
import { sendOps } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { expectedHome, homesOf, leftHome, type Homes } from "../canvas/dropTarget.ts";
import { EMPTY_LAYER_QUERY, type LayerQuery } from "./layerFilter.ts";
import { acceptsInside, layerDropMoves } from "./slotLayers.ts";

export type DropPos = "before" | "after" | "inside";

// focusId: última fila enfocada. open: plegado manual por id (por defecto solo el nivel 0 está desplegado).
// El estado de plegado vive aquí para que el panel pueda derivar qué filas son visibles.
export const useTreeFocus = create<{ focusId: string | null; open: Record<string, boolean> }>(() => ({ focusId: null, open: {} }));

/** Lo que se arrastra, fijado al empezar: el documento, la página y el sitio de cada capa en ese momento. */
export interface LayerDrag { docId: string; pageId: string; ids: string[]; homes: Homes }

export const useDnd = create<{ dragging: string | null; from: LayerDrag | null; over: { id: string; pos: DropPos } | null }>(() => ({ dragging: null, from: null, over: null }));

export const endLayerDrag = () => useDnd.setState({ dragging: null, from: null, over: null });

export function startLayerDrag(id: string) {
  const { doc, docId, pageId, selection } = useEditor.getState();
  if (!doc || !docId || !pageId) return;
  const ids = draggedLayers(doc, id, selection);
  useDnd.setState({ dragging: id, from: { docId, pageId, ids, homes: homesOf(doc, ids) } });
}

/**
 * Búsqueda y filtros de Capas: viven fuera del árbol para sobrevivir a cambiar de pestaña. Se olvidan al cambiar de
 * documento (no se arrastra un filtro al abrir otro); al cambiar de página se conservan, a la vista en el campo.
 */
export const useLayerQuery = create<{ query: LayerQuery; filtersOpen: boolean }>(() => ({ query: EMPTY_LAYER_QUERY, filtersOpen: false }));

export const setLayerQuery = (patch: Partial<LayerQuery>) => useLayerQuery.setState((s) => ({ query: { ...s.query, ...patch } }));

export const resetLayerQuery = () => useLayerQuery.setState({ query: EMPTY_LAYER_QUERY });

// El estado sobrevive al desmontaje de Capas; su dueño debe sobrevivir también.
let queryDocument = useEditor.getState().docId;
export function syncLayerDocument(docId: string) {
  if (queryDocument === docId) return;
  queryDocument = docId;
  resetLayerQuery();
  useTreeFocus.setState({ focusId: null, open: {} });
}

export function dropPosition(e: DragEvent<HTMLElement>, node: JavNode): DropPos {
  const r = e.currentTarget.getBoundingClientRect();
  const t = (e.clientY - r.top) / r.height;
  // «Dentro»: frames, grupos e instancias de un componente con un solo slot (spec 030 · D10).
  if (acceptsInside(useEditor.getState().doc, node)) return t < 0.25 ? "before" : t > 0.75 ? "after" : "inside";
  return t < 0.5 ? "before" : "after";
}

/** Lo que se arrastra desde una fila: toda la selección si la fila es parte de ella, en el orden del documento. */
export function draggedLayers(doc: JavDocument, id: string, selection: readonly string[]): string[] {
  if (!selection.includes(id)) return [id];
  const chosen = new Set(topLayers(doc, selection).filter((sel) => !sel.includes("/")));
  const ordered: string[] = [];
  for (const page of doc.pages) walk(page.children, (n) => { if (chosen.has(n.id)) ordered.push(n.id); });
  return ordered;
}

/**
 * Al cambiar de contenedor la capa se queda donde se ve, como al arrastrarla en el lienzo. En un auto layout pierde su
 * posición; al salir de uno, lo que rellenaba conserva el tamaño visto. Los slots la colocan ellos (null).
 */
function propsAfterMove(doc: JavDocument, id: string, parent: string | null): Record<string, unknown> | null {
  const node = locate(doc, id)?.node;
  if (!node || parent?.includes("/")) return null;
  const target = parent ? locate(doc, parent)?.node : null;
  const props: Record<string, unknown> = {};
  if (node.absolute !== undefined) props.absolute = null;
  if (target?.type === "frame" && (target.layout ?? "none") !== "none") {
    if (node.x !== undefined) props.x = null;
    if (node.y !== undefined) props.y = null;
    return props;
  }
  const el = nodeEl(id);
  const to = parent ? nodeEl(parent) : worldEl();
  if (!el || !to) return props;
  const { zoom } = useEditor.getState().camera;
  // Centro del AABB = centro de la caja sin girar; en un destino girado o volteado, se deshace su transformación.
  const r = el.getBoundingClientRect(), t = to.getBoundingClientRect(), z = zoom > 0 ? zoom : 1;
  const center = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  const local = parent
    ? apply(invert(linearMatrixOf(to)), { x: (center.x - t.left - t.width / 2) / z, y: (center.y - t.top - t.height / 2) / z })
    : { x: (center.x - t.left) / z, y: (center.y - t.top) / z };
  props.x = Math.round(local.x - el.offsetWidth / 2 + (parent ? to.offsetWidth / 2 + to.scrollLeft : 0));
  props.y = Math.round(local.y - el.offsetHeight / 2 + (parent ? to.offsetHeight / 2 + to.scrollTop : 0));
  // Una instancia puede heredar «fill» de su componente.
  const seen = node.type === "instance" ? findResolvedInEditor(doc, id) ?? node : node;
  if (seen.width === "fill") props.width = el.offsetWidth;
  if (seen.height === "fill") props.height = el.offsetHeight;
  return props;
}

export async function dropLayer(from: LayerDrag, targetId: string, pos: DropPos, attempt = 0): Promise<void> {
  const { doc, docId, pageId } = useEditor.getState();
  // Otro documento u otra página, o alguien movió una de las capas: el gesto ya no significa lo mismo.
  if (!doc || docId !== from.docId || pageId !== from.pageId || leftHome(doc, from.homes)) return;
  const { ids } = from;
  // El destino (también `inst/slot` con índice del slot) sale de slotLayers.ts; aquí solo lo que mide el DOM.
  const moves = layerDropMoves(doc, ids, targetId, pos);
  if (!moves.length) return;
  const leaving = moves.filter((m) => containerRefOf(doc, m.id) !== (m.parent ?? null));
  const guarded = (m: (typeof moves)[number]): Op => ({ ...m, page: from.pageId, ...expectedHome(from.homes, m.id) });
  let ops: Op[] = moves.map(guarded);
  if (leaving.length) {
    // Origen y destino pueden estar fuera de la vista y desmontados en el lienzo: se montan solo para medir.
    const measure = [...new Set(leaving.flatMap((m) => (m.parent && !m.parent.includes("/") ? [m.id, m.parent] : [m.id])))];
    const measured = await withMaterialized({ ids: measure }, () => new Map(leaving.map((m) => [m.id, propsAfterMove(doc, m.id, m.parent ?? null)])));
    // Mientras se medía pudo cambiar el documento: el movimiento se recalcula sobre el actual.
    const now = useEditor.getState();
    if (now.docId !== docId || now.pageId !== pageId) return;
    if (now.doc !== doc) return attempt < 3 ? dropLayer(from, targetId, pos, attempt + 1) : undefined;
    ops = moves.flatMap((m): Op[] => {
      const props = measured?.get(m.id);
      return props && Object.keys(props).length ? [guarded(m), { op: "update", id: m.id, props }] : [guarded(m)];
    });
  }
  sendOps(ops, ops.length > 1 && moves.length > 1 ? "Mover capas" : "Mover capa", undefined, { docId: from.docId, page: from.pageId });
}

/**
 * Filas a la vista en orden, para elegir un rango con Mayús; la fila donde empezó y la selección que dejó ese clic: si
 * la selección ya es otra (se eligió en el lienzo, cambió la página), el rango parte de lo elegido ahora.
 */
export const layerRange: { visible: readonly string[]; anchor: string | null; left: readonly string[] } = { visible: [], anchor: null, left: [] };

/** Un rango no elige a la vez una capa y lo que lleva dentro: manda la de fuera, salvo que la fila pulsada sea la de dentro. */
function withoutNested(range: readonly string[], clicked: string): string[] {
  const { doc } = useEditor.getState();
  if (!doc) return [...range];
  const over = new Set<string>(clicked.includes("/") ? [clicked.slice(0, clicked.indexOf("/"))] : []);
  for (let up = locateInEditor(doc, [...over][0] ?? clicked)?.parent; up; up = locateInEditor(doc, up.id)?.parent) over.add(up.id);
  return topLayers(doc, range.filter((r) => !over.has(r)));
}

/** Clic en una fila: solo ella; con ⌘/Ctrl la añade o la quita; con Mayús, el rango desde la última elegida. */
export function selectionAfterClick(id: string, selection: readonly string[], how: "only" | "toggle" | "range"): string[] {
  if (how === "range") {
    if (!layerRange.anchor || layerRange.left !== selection) layerRange.anchor = selection.at(-1) ?? id;
    const from = layerRange.visible.indexOf(layerRange.anchor), to = layerRange.visible.indexOf(id);
    if (from >= 0 && to >= 0) return (layerRange.left = withoutNested(layerRange.visible.slice(Math.min(from, to), Math.max(from, to) + 1), id)) as string[];
  }
  layerRange.anchor = id;
  const next = how !== "toggle" ? [id] : selection.includes(id) ? selection.filter((s) => s !== id) : [...selection, id];
  layerRange.left = next;
  return next;
}
