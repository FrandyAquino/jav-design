import { flipOps, type FlipAxis } from "../../core/operations/flip.ts";
import { boundsOf } from "../lib/dom.ts";
import { sendOps, showError } from "../services/net.ts";
import { useEditor } from "./store.ts";
import { pushToast } from "./toasts.ts";

/** Nombre del lote (historial/actividad) de cada volteo. */
export const FLIP_LABEL: Record<FlipAxis, string> = { x: "Voltear en horizontal", y: "Voltear en vertical" };

/** Texto del aviso tras voltear: «Volteada en horizontal» o «3 capas volteadas en horizontal». */
export function flipMessage(axis: FlipAxis, count: number): string {
  const where = axis === "x" ? "en horizontal" : "en vertical";
  return count === 1 ? `Volteada ${where}` : `${count} capas volteadas ${where}`;
}

/**
 * ⇧H / ⇧V, menú contextual y botones del Inspector (spec 013 · D8): voltea la selección en un solo lote.
 * `announce: false` (Inspector) no muestra el aviso: el botón ya lo dice con `aria-pressed`.
 */
export function flipSelection(axis: FlipAxis, opts?: { announce?: boolean }): void {
  const { doc, camera, selection } = useEditor.getState();
  if (!doc || selection.length === 0) return;
  try {
    const ops = flipOps(doc, selection, boundsOf(selection, camera.zoom), axis);
    if (!ops.length) return;
    sendOps(ops, FLIP_LABEL[axis]);
    if (opts?.announce !== false) {
      pushToast({ message: flipMessage(axis, ops.length), tone: "info", actions: [], duration: 2400, group: "flip" });
    }
  } catch (err) {
    showError((err as Error).message);
  }
}
