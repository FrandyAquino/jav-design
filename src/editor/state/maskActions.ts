import { newId } from "../../core/model/id.ts";
import { collectIds } from "../../core/model/tree.ts";
import type { JavDocument } from "../../core/model/types.ts";
import type { Op } from "../../core/operations/ops.ts";
import { maskOps, maskProblem, maskTarget, unmaskOps } from "../../core/operations/mask.ts";
import { boundsOf } from "../lib/dom.ts";
import { sendOps, showError } from "../services/net.ts";
import { useEditor } from "./store.ts";
import { pushToast } from "./toasts.ts";

/**
 * Máscaras en el editor (spec 023 · D9): «Usar como máscara» y «Quitar máscara» comparten atajo (⌃⌘M) y
 * alternan según la selección. Cada gesto es un solo lote (un ⌘Z).
 */

export const USE_MASK_LABEL = "Usar como máscara";
export const REMOVE_MASK_LABEL = "Quitar máscara";
const TOAST_GROUP = "mask";

/** Misma regla que `isMac` de ui/tooltipModel.ts (state no puede importar ui). */
const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/**
 * Atajo en formato `aria-keyshortcuts`: ⌃⌘M en Mac y Ctrl+Alt+M fuera de Mac (allí Ctrl+Meta sería la tecla
 * Windows). Así el chip del tooltip, el menú y el diálogo «?» dicen lo que de verdad hace el teclado.
 */
export const maskKeys = (mac: boolean = isMac()): string => (mac ? "Control+Meta+M" : "Control+Alt+M");

/** ¿El evento es el atajo de máscara? Por código: ⌥ cambia `e.key` en Mac. */
export function isMaskShortcut(e: Pick<KeyboardEvent, "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">, mac: boolean = isMac()): boolean {
  if (e.code !== "KeyM" || e.shiftKey) return false;
  return mac ? e.ctrlKey && e.metaKey && !e.altKey : e.ctrlKey && e.altKey && !e.metaKey;
}

/** Qué haría ⌃⌘M con esta selección. */
export type MaskState =
  | { kind: "remove"; target: string }
  | { kind: "use"; problem: string | null };

/** Selección editable: sin nodos internos de instancias. */
const editable = (ids: readonly string[]) => ids.filter((id) => !id.includes("/"));

/**
 * Quitar si la selección es una máscara o su grupo (una sola capa); si no, usar como máscara, con el motivo
 * (`maskProblem`) cuando no se puede. Una selección con capas internas de instancia cuenta como instancia.
 */
export function maskState(doc: JavDocument, selection: readonly string[]): MaskState {
  if (selection.length === 1 && !selection[0]!.includes("/")) {
    const target = maskTarget(doc, selection[0]!);
    if (target) return { kind: "remove", target };
  }
  return { kind: "use", problem: maskProblem(doc, selection) };
}

/** Atajo y menú: ¿se puede usar como máscara la selección actual? (`false` también cuando ya es una máscara.) */
export function canMask(doc: JavDocument | null, selection: readonly string[]): boolean {
  if (!doc) return false;
  const state = maskState(doc, selection);
  return state.kind === "use" && state.problem === null;
}

/** Aviso de por qué no se pudo (como las booleanas): un solo aviso a la vez. */
function problemToast(problem: string): void {
  pushToast({ message: `No se puede usar como máscara: ${problem}`, tone: "info", actions: [], duration: 4000, group: TOAST_GROUP });
}

/** Usa la selección como máscara. Devuelve true si salió el lote. */
export function applyAsMask(): boolean {
  const { doc, selection, camera } = useEditor.getState();
  if (!doc) return false;
  const ids = editable(selection);
  const problem = maskProblem(doc, selection);
  if (problem) {
    problemToast(problem);
    return false;
  }
  try {
    const ops: Op[] = maskOps(doc, ids, boundsOf(ids, camera.zoom));
    // Con varias capas el lote crea el grupo: se le pone el id para seleccionarlo al terminar.
    const insert = ops.find((op): op is Extract<Op, { op: "insert" }> => op.op === "insert");
    let groupId: string | null = null;
    if (insert) {
      groupId = newId(collectIds(doc));
      (insert.node as Record<string, unknown>).id = groupId;
    }
    sendOps(ops, USE_MASK_LABEL);
    if (groupId) useEditor.getState().setSelection([groupId]);
    return true;
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
    return false;
  }
}

/** Quita la máscara de la selección (la máscara o su grupo). El grupo se queda. */
export function removeMask(): boolean {
  const { doc, selection } = useEditor.getState();
  if (!doc || selection.length !== 1) return false;
  const state = maskState(doc, selection);
  if (state.kind !== "remove") return false;
  try {
    sendOps(unmaskOps(doc, state.target), REMOVE_MASK_LABEL);
    return true;
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
    return false;
  }
}

/** ⌃⌘M: alterna según `maskState`. Sin selección no hace nada. */
export function toggleMask(): void {
  const { doc, selection } = useEditor.getState();
  if (!doc || selection.length === 0) return;
  if (maskState(doc, selection).kind === "remove") removeMask();
  else applyAsMask();
}
