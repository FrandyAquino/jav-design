import type { DragEvent } from "react";
import { create } from "zustand";
import { locate } from "../../../core/model/tree.ts";
import type { JavNode } from "../../../core/model/types.ts";
import type { Op } from "../../../core/operations/ops.ts";
import { withMaterialized } from "../../lib/canvasMount.ts";
import { nodeEl } from "../../lib/dom.ts";
import { positionWithin } from "../../lib/doc.ts";
import { sendOps } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { EMPTY_LAYER_QUERY, type LayerQuery } from "./layerFilter.ts";
import { acceptsInside, layerDropMove } from "./slotLayers.ts";

export type DropPos = "before" | "after" | "inside";

// focusId: última fila enfocada. open: plegado manual por id (por defecto solo el nivel 0 está desplegado).
// El estado de plegado vive aquí para que el panel pueda derivar qué filas son visibles.
export const useTreeFocus = create<{ focusId: string | null; open: Record<string, boolean> }>(() => ({ focusId: null, open: {} }));

export const useDnd = create<{ dragging: string | null; over: { id: string; pos: DropPos } | null }>(() => ({ dragging: null, over: null }));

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

export async function dropLayer(movingId: string, targetId: string, pos: DropPos, attempt = 0): Promise<void> {
  const doc = useEditor.getState().doc;
  if (!doc) return;
  // El destino (también `inst/slot` con índice del slot) sale de slotLayers.ts; aquí solo lo que mide el DOM.
  const move = layerDropMove(doc, movingId, targetId, pos);
  if (!move) return;
  const ops: Op[] = [move];
  if (pos === "inside" && locate(doc, targetId)?.node.type === "group") {
    // Un hijo de grupo lleva x/y relativos al grupo: se mide antes de mover para que no salte. Origen y grupo
    // pueden estar fuera de la vista y desmontados en el lienzo: se montan solo para medir.
    const props = await withMaterialized({ ids: [movingId, targetId] }, () => {
      const from = nodeEl(movingId);
      const to = nodeEl(targetId);
      return from && to ? positionWithin(from.getBoundingClientRect(), to.getBoundingClientRect(), useEditor.getState().camera.zoom) : null;
    });
    // Mientras se medía pudo cambiar el documento: el movimiento se recalcula sobre el actual.
    if (useEditor.getState().doc !== doc) return attempt < 3 ? dropLayer(movingId, targetId, pos, attempt + 1) : undefined;
    if (props) ops.push({ op: "update", id: movingId, props });
  }
  sendOps(ops, "Mover capa");
}
