import { constraintPatches, type Size2 } from "../../core/model/constraints.ts";
import { clampSize, freeChildren } from "../../core/model/layout.ts";
import { locate } from "../../core/model/tree.ts";
import type { JavDocument, NodeProps, Size } from "../../core/model/types.ts";
import { MAX_OPS_EDITOR } from "../../core/operations/limits.ts";
import { opsFromPatches } from "../../core/operations/patchOps.ts";
import { findResolved } from "../../core/render/resolve.ts";
import { measureSubtree, nodeEl } from "../lib/dom.ts";
import { sendOps, showError, updateNode } from "../services/net.ts";
import { useEditor } from "./store.ts";

/**
 * Patches de un W/H numérico del Inspector (spec 015 · D5, 016 · D6), sin DOM: `from` es la caja medida del nodo
 * y `sizeOf` la de sus descendientes.
 * - Grupo: no tiene tamaño propio, así que se **escala su contenido** (`constraintPatches` con `scaleAll`) y el grupo
 *   no recibe `width/height` (lo rechazaría el modelo). Sin medida o dentro de una instancia, nada.
 * - Frame con hijos libres: el número (recortado con sus límites) más las restricciones de los hijos.
 * - Resto: solo el número recortado.
 */
export function sizePatches(
  doc: JavDocument,
  id: string,
  axis: "width" | "height",
  value: number,
  from: Size2 | null,
  sizeOf: (id: string) => Size2 | null,
): Record<string, Partial<NodeProps>> {
  const node = findResolved(doc, id);
  if (!node) return {};
  // Los internos de instancia no siguen restricciones (su contenido es del componente): solo override.
  const source = id.includes("/") ? null : locate(doc, id)?.node;
  if (node.type === "group") {
    if (!source || !from || from.w <= 0 || from.h <= 0) return {};
    const v = Math.max(1, value);
    const to = axis === "width" ? { w: v, h: from.h } : { w: from.w, h: v };
    return constraintPatches(doc, id, from, to, sizeOf, { scaleAll: true });
  }
  const v = clampSize(node, axis, value);
  if (!source || source.type !== "frame" || freeChildren(source).length === 0 || !from) return { [id]: { [axis]: v } };
  const to = axis === "width" ? { w: v, h: from.h } : { w: from.w, h: v };
  return { [id]: { [axis]: v }, ...constraintPatches(doc, id, from, to, sizeOf) };
}

/** `sizePatches` con las medidas del canvas (DOM). */
export function sizeOps(doc: JavDocument, id: string, axis: "width" | "height", value: number): Record<string, Partial<NodeProps>> {
  const el = nodeEl(id);
  const from = el ? { w: el.offsetWidth, h: el.offsetHeight } : null;
  // Se mide el subárbol solo si hace falta (frames con hijos libres y grupos).
  let sizes: Record<string, Size2> | null = null;
  return sizePatches(doc, id, axis, value, from, (cid) => (sizes ??= measureSubtree(id))[cid] ?? null);
}

/** W/H del Inspector con una capa: lote «Redimensionar» (un ⌘Z lo deshace todo). */
export function commitSize(id: string, axis: "width" | "height", value: Size): void {
  const doc = useEditor.getState().doc;
  const node = doc && findResolved(doc, id);
  if (!doc || !node) return;
  if (typeof value !== "number") {
    // Un grupo solo acepta números: su caja es la de sus hijos (ni «Llenar» ni «Ajustar»).
    if (node.type !== "group") updateNode(id, { [axis]: value });
    return;
  }
  sendPatches(doc, () => sizeOps(doc, id, axis, value), "Redimensionar");
}

const MULTI_INTENT = "Editar selección";

/** Mismas props en varias capas, un solo lote «Editar selección» (un ⌘Z). Sin props, nada. */
export function updateMany(ids: readonly string[], props: Partial<Record<keyof NodeProps, unknown>>, intent = MULTI_INTENT): void {
  if (ids.length === 0 || Object.keys(props).length === 0) return;
  sendOps(ids.map((id) => ({ op: "update", id, props: { ...props } })), intent);
}

/** Una propiedad con un valor propio por capa (`*2` sobre anchos distintos), en un solo lote «Editar selección». */
export function updateEach(ids: readonly string[], key: keyof NodeProps, values: readonly unknown[], intent = MULTI_INTENT): void {
  if (ids.length === 0 || values.length !== ids.length) return;
  sendOps(ids.map((id, i) => ({ op: "update", id, props: { [key]: values[i] } })), intent);
}

/**
 * W/H de la selección múltiple: un número ≥ 1 para todas (o uno por capa, en el orden de `ids`); cada frame con hijos
 * libres suma sus restricciones y cada grupo escala su contenido.
 */
export function commitSizeMany(ids: readonly string[], axis: "width" | "height", value: number | readonly number[]): void {
  const doc = useEditor.getState().doc;
  const each = typeof value === "number" ? null : value;
  if (!doc || (each ? each.length !== ids.length || !each.every(Number.isFinite) : !Number.isFinite(value))) return;
  sendPatches(
    doc,
    () => {
      const patches: Record<string, Partial<NodeProps>> = {};
      for (const [i, id] of ids.entries()) {
        const v = Math.max(1, each ? each[i]! : (value as number));
        for (const [pid, patch] of Object.entries(sizeOps(doc, id, axis, v))) patches[pid] = { ...patches[pid], ...patch };
      }
      return patches;
    },
    MULTI_INTENT,
  );
}

/**
 * Patches → un solo lote; `constraintPatches` puede lanzar (un error del modelo sale como aviso, no rompe el Inspector).
 * `applyOps` limita también el lote del editor (`MAX_OPS_EDITOR`): lo que no cabe en un lote se rechaza
 * entero antes de enviar: repartirlo dejaría varios ⌘Z y un resultado a medias si el segundo lote falla.
 */
function sendPatches(doc: JavDocument, build: () => Record<string, Partial<NodeProps>>, intent: string): void {
  try {
    const lots = opsFromPatches(doc, build());
    if (lots.length > 1) {
      const layers = lots.reduce((n, lot) => n + lot.length, 0);
      return showError(`Son demasiadas capas para cambiarlas de una vez (${layers}; máximo ${MAX_OPS_EDITOR} por paso). Elige menos capas y repite.`);
    }
    for (const lot of lots) sendOps(lot, intent);
  } catch (err) {
    showError((err as Error).message);
  }
}

/**
 * Caja sin girar de la capa dentro de su padre (`offsetLeft/Top`, el padre está posicionado), redondeada: lo que
 * «Posición absoluta» guardará como X/Y. Sin efecto del scroll ni de la rotación. `null` si la capa no está montada.
 */
export function flowPosition(id: string): { x: number; y: number } | null {
  const el = nodeEl(id);
  return el ? { x: Math.round(el.offsetLeft), y: Math.round(el.offsetTop) } : null;
}

/**
 * Interruptor «Posición absoluta»: al activarlo, X/Y = la caja sin girar dentro del padre (`offsetLeft/Top`, el padre
 * está posicionado), así la capa no salta y sus hermanas se recolocan. Al apagarlo vuelve al flujo en su sitio de la lista.
 * Misma forma que `absolutePatch` (features/inspector/layoutChildModel.ts, probada); `state` no puede importar de `features`.
 */
export function setAbsolute(id: string, on: boolean): void {
  const at = on ? flowPosition(id) : null;
  const props = at ? { absolute: true, ...at } : on ? { absolute: true, x: 0, y: 0 } : { absolute: null, x: null, y: null };
  sendOps([{ op: "update", id, props }], "Posición absoluta");
}
