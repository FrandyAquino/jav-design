import { layerName } from "../lib/doc.ts";
import { locateInEditor } from "../lib/documentLookup.ts";
import { confirmPendingEdits } from "../services/net.ts";
import { applyCrop, cancelCrop, cropChanged } from "./cropActions.ts";
import { useEditor } from "./store.ts";

/**
 * Enviar al chat con el modo recorte abierto. El modo esconde la capa real (`opacity: 0` en los parches), así que la
 * captura de la selección saldría vacía y `jav_screenshot` se negaría. Antes de enviar (una conversación, un grupo o
 * un equipo) se resuelve:
 *  - sin recorte, cargando, con error o sin cambios: se sale sin tocar el documento;
 *  - con cambios: se pregunta («Aplicar y enviar», «Descartar y enviar», «Cancelar»). Aplicar escribe un lote
 *    «Recortar» firmado «Tú» y espera su confirmación del servidor antes de seguir; nunca se aplica sin preguntar.
 */

export type CropSendChoice = "apply" | "discard" | "cancel";

export interface CropSendState {
  open: boolean;
  /** Nombre de la imagen en recorte (texto de React, nunca HTML). */
  name: string;
  seq: number;
}

const CLOSED: CropSendState = { open: false, name: "", seq: 0 };
let state: CropSendState = CLOSED;
let pending: ((choice: CropSendChoice) => void) | null = null;
const listeners = new Set<() => void>();

function set(next: CropSendState) {
  state = next;
  for (const l of listeners) l();
}

export const subscribeCropSend = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const getCropSend = (): CropSendState => state;

/** Abre el diálogo y resuelve con la elección. Una segunda petición con una abierta la sustituye (la primera cancela). */
export function askCropSend(name: string): Promise<CropSendChoice> {
  pending?.("cancel");
  return new Promise((resolve) => {
    pending = resolve;
    set({ open: true, name, seq: state.seq + 1 });
  });
}

/** Botones del diálogo, Esc o cerrar (= cancelar). */
export function answerCropSend(choice: CropSendChoice): void {
  if (!state.open) return;
  const resolve = pending;
  pending = null;
  set({ ...CLOSED, seq: state.seq });
  resolve?.(choice);
}

export type CropSettle = { ok: true } | { ok: false; reason: string | null };

/**
 * Deja el recorte resuelto antes de enviar. `{ ok: false, reason: null }` = la persona canceló (el borrador se queda
 * como estaba); con `reason`, no se pudo aplicar o confirmar (se muestra y tampoco se envía).
 */
export async function settleCropBeforeSend(): Promise<CropSettle> {
  const s = useEditor.getState();
  const c = s.crop;
  if (!c) return { ok: true };
  if (c.status !== "ready" || !cropChanged(c)) {
    cancelCrop();
    return { ok: true };
  }
  const node = s.doc ? locateInEditor(s.doc, c.id)?.node : null;
  const choice = await askCropSend(node ? layerName(node) : "imagen");
  // Mientras se elegía, el recorte pudo cerrarse (cambio de selección, de página, borrado por otro actor).
  const now = useEditor.getState().crop;
  if (choice === "cancel") return { ok: false, reason: null };
  if (!now || now.id !== c.id) return { ok: true };
  if (choice === "discard") {
    cancelCrop();
    return { ok: true };
  }
  const docId = useEditor.getState().docId;
  if (!applyCrop()) {
    // Sin conexión el modo sigue abierto; con cambios ya revertidos por otro, `applyCrop` sale solo.
    return useEditor.getState().crop ? { ok: false, reason: "No se pudo aplicar el recorte: revisa la conexión y vuelve a enviar." } : { ok: true };
  }
  try {
    await confirmPendingEdits(docId);
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

export function resetCropSendForTests(): void {
  pending = null;
  set(CLOSED);
}
