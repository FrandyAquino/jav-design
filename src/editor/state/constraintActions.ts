import { constraintPatches } from "../../core/model/constraints.ts";
import { clampSize, freeChildren } from "../../core/model/layout.ts";
import { locate } from "../../core/model/tree.ts";
import type { Size } from "../../core/model/types.ts";
import { opsFromPatches } from "../../core/operations/patchOps.ts";
import { findResolved } from "../../core/render/resolve.ts";
import { measureSubtree, nodeEl } from "../lib/dom.ts";
import { sendOps, showError, updateNode } from "../services/net.ts";
import { useEditor } from "./store.ts";

/**
 * W/H del Inspector (spec 015 · D5): el número se recorta con los límites del nodo; si es un frame con hijos libres,
 * los hijos siguen sus restricciones en el mismo lote «Redimensionar» (un ⌘Z lo deshace todo).
 */
export function commitSize(id: string, axis: "width" | "height", value: Size): void {
  const doc = useEditor.getState().doc;
  if (!doc) return;
  const node = findResolved(doc, id);
  if (!node) return;
  if (typeof value !== "number") return void updateNode(id, { [axis]: value });
  const v = clampSize(node, axis, value);
  // Los internos de instancia no siguen restricciones (su contenido es del componente): solo override.
  const frame = id.includes("/") ? null : locate(doc, id)?.node;
  const el = nodeEl(id);
  if (!frame || frame.type !== "frame" || freeChildren(frame).length === 0 || !el) return void updateNode(id, { [axis]: v });
  try {
    const from = { w: el.offsetWidth, h: el.offsetHeight };
    const to = axis === "width" ? { w: v, h: from.h } : { w: from.w, h: v };
    const sizes = measureSubtree(id);
    const patches = constraintPatches(doc, id, from, to, (cid) => sizes[cid] ?? null);
    for (const lot of opsFromPatches(doc, { [id]: { [axis]: v }, ...patches })) sendOps(lot, "Redimensionar");
  } catch (err) {
    showError((err as Error).message);
  }
}

/**
 * Interruptor «Posición absoluta»: al activarlo, X/Y = la caja sin girar dentro del padre (`offsetLeft/Top`, el padre
 * está posicionado), así la capa no salta y sus hermanas se recolocan. Al apagarlo vuelve al flujo en su sitio de la lista.
 * Misma forma que `absolutePatch` (features/inspector/layoutChildModel.ts, probada); `state` no puede importar de `features`.
 */
export function setAbsolute(id: string, on: boolean): void {
  const el = on ? nodeEl(id) : null;
  const props = on
    ? { absolute: true, x: Math.round(el?.offsetLeft ?? 0), y: Math.round(el?.offsetTop ?? 0) }
    : { absolute: null, x: null, y: null };
  sendOps([{ op: "update", id, props }], "Posición absoluta");
}
