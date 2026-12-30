import { collectIds, locate } from "../../core/model/tree.ts";
import { toPathProps, type ShapeRadius } from "../../core/model/shapes.ts";
import type { JavDocument, JavNode } from "../../core/model/types.ts";
import { booleanProblem, type BooleanOperation } from "../../core/operations/booleanCheck.ts";
import type { Op } from "../../core/operations/ops.ts";
import { resolveNumber } from "../../core/render/resolve.ts";
import { modesAt } from "../../core/render/theme.ts";
import { chunkOps } from "../lib/deletion.ts";
import { isLocked } from "../lib/doc.ts";
import { localBounds } from "../lib/dom.ts";
import { sendOps, showError } from "../services/net.ts";
import { useEditor } from "./store.ts";
import { pushToast } from "./toasts.ts";

/** Tipos que se pueden editar punto a punto (los paramétricos se convierten en la primera edición). */
const EDITABLE_TYPES: ReadonlySet<string> = new Set(["rect", "ellipse", "polygon", "star", "path"]);

/** Verbo de cada booleana, para el aviso de «No se puede …» y el nombre del lote en el historial. */
export const BOOLEAN_VERB: Record<BooleanOperation, { verb: string; intent: string }> = {
  union: { verb: "unir", intent: "Unir selección" },
  subtract: { verb: "restar", intent: "Restar selección" },
  intersect: { verb: "intersecar", intent: "Intersecar selección" },
  exclude: { verb: "excluir", intent: "Excluir selección" },
};

/** ¿Se pueden editar los puntos de esta capa? (una, de un tipo vectorizable, sin bloquear ni dentro de una instancia). */
export function canEditPoints(doc: JavDocument, id: string): boolean {
  if (id.includes("/")) return false;
  const node = locate(doc, id)?.node;
  return !!node && EDITABLE_TYPES.has(node.type) && !isLocked(doc, id);
}

/**
 * Entra en la edición de puntos de `id` (o de la única capa seleccionada). Devuelve false, sin avisar,
 * si no se puede: Enter sobre un frame o un texto tiene otro significado y quien llama decide el aviso.
 */
export function enterPathEdit(id?: string): boolean {
  const { doc, selection, pathEdit } = useEditor.getState();
  const target = id ?? (selection.length === 1 ? selection[0] : undefined);
  if (!doc || !target || !canEditPoints(doc, target)) return false;
  if (pathEdit?.id === target) return true;
  const s = useEditor.getState();
  // Primero la herramienta y la selección (salen de la edición anterior); después, la edición.
  s.setTool("select");
  s.setSelection([target]);
  s.setPathEdit({ id: target, points: [], mode: "move" });
  return true;
}

/** Sale de la edición de puntos; la capa sigue seleccionada. */
export function exitPathEdit(): void {
  if (useEditor.getState().pathEdit) useEditor.getState().setPathEdit(null);
}

/** Dónde insertará el servidor el resultado de una booleana: padre y página del de abajo, índice del de arriba menos los que se van. */
export interface BooleanPlacement {
  operands: readonly string[];
  parentId: string | null;
  page: string;
  index: number;
}

/** Calcula `BooleanPlacement` con las mismas reglas que `booleanNode` (null si algún operando no existe). */
export function booleanPlacement(doc: JavDocument, ids: readonly string[]): BooleanPlacement | null {
  const located = [...new Set(ids)].map((id) => locate(doc, id));
  if (located.some((l) => !l)) return null;
  const sorted = located.map((l) => l!).sort((a, b) => a.index - b.index);
  const bottom = sorted[0]!, top = sorted[sorted.length - 1]!;
  return { operands: sorted.map((l) => l.node.id), parentId: bottom.parent?.id ?? null, page: bottom.page.id, index: top.index - (sorted.length - 1) };
}

/**
 * Id del resultado de la booleana si `next` es la actualización que la aplicó: los operandos estaban en `prev`
 * y faltan todos en `next`, y en el sitio esperado (mismo padre, página e índice) hay un `path` que no existía
 * antes del envío. Un path que inserte otro agente en otro sitio, o antes de que se borren los operandos, no cuenta.
 * `"gone"`: los operandos desaparecieron sin resultado (otro cambio los borró): hay que dejar de esperar.
 */
export function booleanResultIn(
  prev: JavDocument,
  next: JavDocument,
  placement: BooleanPlacement,
  before: ReadonlySet<string>,
): string | "gone" | null {
  const wasThere = placement.operands.every((id) => !!locate(prev, id));
  const goneNow = placement.operands.every((id) => !locate(next, id));
  if (!wasThere || !goneNow) return wasThere ? null : "gone";
  const page = next.pages.find((p) => p.id === placement.page);
  const siblings = placement.parentId === null ? page?.children : locate(next, placement.parentId)?.node.children;
  const node = siblings?.[placement.index];
  if (!node || node.type !== "path" || before.has(node.id)) return "gone";
  return node.id;
}

/**
 * Tras una booleana el servidor borra los operandos e inserta el resultado, pero el editor no recibe los
 * ids creados: se observa el documento hasta la actualización que la aplica (`booleanResultIn`) y se
 * selecciona el resultado. Se abandona si la persona cambia la selección, llega un error o pasan 5 s.
 */
function selectResultWhenCreated(before: ReadonlySet<string>, placement: BooleanPlacement, sentSelection: readonly string[]): void {
  let stop = () => {};
  const timer = setTimeout(() => stop(), 5000);
  const unsubscribe = useEditor.subscribe((s, prev) => {
    if (s.selection !== sentSelection || (s.error && s.error !== prev.error)) return stop();
    if (!s.doc || !prev.doc || s.doc === prev.doc) return;
    if (s.docId !== prev.docId) return stop();
    const result = booleanResultIn(prev.doc, s.doc, placement, before);
    if (result === null) return;
    stop();
    if (result !== "gone") s.setSelection([result]);
  });
  stop = () => {
    clearTimeout(timer);
    unsubscribe();
  };
}

/** ⌥⇧U/S/I/X, menú contextual y fila «Combinar»: combina la selección en un trazado nuevo (un lote, ⌘Z devuelve los operandos). */
export function booleanSelection(operation: BooleanOperation): void {
  const { doc, selection } = useEditor.getState();
  if (!doc || selection.length === 0) return;
  const { verb, intent } = BOOLEAN_VERB[operation];
  const problem = booleanProblem(doc, selection);
  if (problem) {
    pushToast({ message: `No se puede ${verb}: ${problem}`, tone: "info", actions: [], duration: 4000, group: "boolean" });
    return;
  }
  const before = new Set(collectIds(doc));
  const placement = booleanPlacement(doc, selection);
  try {
    sendOps([{ op: "boolean", operation, ids: [...selection] } satisfies Op], intent);
    if (placement) selectResultWhenCreated(before, placement, selection);
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
  }
}

/** Radio de esquina resuelto (variables incluidas) para dibujar el contorno exacto del rectángulo. */
function radiusOf(doc: JavDocument, node: JavNode): ShapeRadius | undefined {
  const r = node.radius;
  if (r === undefined) return undefined;
  const modes = modesAt(doc, node.id);
  if (Array.isArray(r)) {
    const [a, b, c, d] = r.map((v) => Math.max(0, resolveNumber(doc, v, 0, modes)));
    return [a!, b!, c!, d!];
  }
  return Math.max(0, resolveNumber(doc, r, 0, modes));
}

/** Claves que un trazado no admite y que describían la forma paramétrica anterior. */
const SHAPE_ONLY_KEYS = ["radius", "pointCount", "innerRadius", "children"] as const;

/**
 * ⌘E y «Convertir en trazado»: sustituye cada rectángulo, elipse, polígono o estrella de la selección por un
 * `path` con el mismo id y estilo (un lote por cada `MAX_OPS_EDITOR` capas; ⌘Z lo devuelve). Los trazados ya lo son y se saltan.
 */
export function flattenSelection(): void {
  const { doc, selection } = useEditor.getState();
  if (!doc || selection.length === 0) return;
  const ops: Op[] = [];
  for (const id of selection) {
    if (id.includes("/") || isLocked(doc, id)) continue;
    const node = locate(doc, id)?.node;
    if (!node || node.type === "path" || !EDITABLE_TYPES.has(node.type)) continue;
    // Tamaño real (la capa puede ser «Ajustar», «Llenar» o una variable): lo medido en el canvas, sin girar.
    const box = localBounds(id, useEditor.getState().camera.zoom);
    const size = box?.inner ?? box;
    const w = size ? Math.round(size.w * 100) / 100 : typeof node.width === "number" ? node.width : 0;
    const h = size ? Math.round(size.h * 100) / 100 : typeof node.height === "number" ? node.height : 0;
    const props = toPathProps(node, w, h, radiusOf(doc, node));
    if (!props) continue;
    const { id: _id, ...rest } = node;
    for (const key of SHAPE_ONLY_KEYS) delete (rest as Record<string, unknown>)[key];
    ops.push({ op: "replace", id, node: { ...rest, ...props, id, width: w, height: h } });
  }
  if (ops.length === 0) {
    pushToast({
      message: "No hay nada que convertir: elige un rectángulo, una elipse, un polígono o una estrella",
      tone: "info",
      actions: [],
      duration: 4000,
      group: "flatten",
    });
    return;
  }
  try {
    // Por encima del tope el servidor rechaza el lote entero (MAX_OPS_EDITOR); cada trozo es su propio lote.
    for (const batch of chunkOps(ops)) sendOps(batch, "Convertir en trazado");
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
  }
}
