import { type DocumentAction } from "../../core/editorProtocol.ts";
import { documentNameProblem } from "../../core/model/documentName.ts";
import { DOCUMENT_OFFLINE, manageDocument, type ManagedDocument } from "../services/net.ts";
import { pushToast } from "./toasts.ts";
import { useEditor, type DocInfo } from "./store.ts";

/**
 * Sprint 6 · gestionar documentos desde «Documentos»: diálogos de renombrar y de borrar (uno abierto a la vez) y
 * duplicar sin diálogo. Estado externo (`useSyncExternalStore`) para que el diálogo no dependa del menú, que se
 * desmonta al cerrar. Una petición por diálogo y un duplicado a la vez: nada se envía dos veces.
 */

export interface DocumentDialog {
  kind: "rename" | "delete";
  id: string;
  /** Nombre al abrir: el que se confirma al borrar (si cambia en el servidor, no se borra). */
  name: string;
  /** Texto del campo (solo renombrar). */
  draft: string;
  error: string | null;
  pending: boolean;
  /** Cambia en cada apertura (enfocar de nuevo aunque fuera el mismo documento). */
  seq: number;
}

export interface DocumentsUi {
  dialog: DocumentDialog | null;
  /** Documento que se está duplicando (uno a la vez). */
  duplicating: string | null;
}

export const DOCUMENT_MISSING = "Ese documento ya no existe.";
export const DOCUMENT_RENAMED = "El documento cambió de nombre; ciérralo y vuelve a intentarlo.";
const TOAST_GROUP = "documents";

type Runner = (action: DocumentAction, input: { id: string; name?: string }) => Promise<ManagedDocument>;
let runner: Runner = manageDocument;
/** Solo pruebas: sustituye la red. `null` vuelve a la de verdad. */
export function setDocumentsRunnerForTests(fn: Runner | null): void {
  runner = fn ?? manageDocument;
}

let ui: DocumentsUi = { dialog: null, duplicating: null };
let seq = 0;
const listeners = new Set<() => void>();
let opener: HTMLElement | null = null;

function set(patch: Partial<DocumentsUi>) {
  ui = { ...ui, ...patch };
  listeners.forEach((fn) => fn());
}
function patchDialog(patch: Partial<DocumentDialog>) {
  if (ui.dialog) set({ dialog: { ...ui.dialog, ...patch } });
}

export function getDocumentsUi(): DocumentsUi {
  return ui;
}
export function subscribeDocumentsUi(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
export function resetDocumentsUiForTests(): void {
  ui = { dialog: null, duplicating: null };
  opener = null;
}

/** A quién devolver el foco al cerrar el diálogo. */
export function documentDialogOpener(): HTMLElement | null {
  return opener;
}

const infoOf = (id: string, documents: readonly DocInfo[] = useEditor.getState().documents) => documents.find((d) => d.id === id);

function open(kind: DocumentDialog["kind"], id: string, from?: HTMLElement | null): boolean {
  if (ui.dialog?.pending) return false;
  const info = infoOf(id);
  if (!info) return false;
  opener = from ?? (typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null);
  set({ dialog: { kind, id, name: info.name, draft: info.name, error: null, pending: false, seq: ++seq } });
  return true;
}

export const openRenameDocument = (id: string, from?: HTMLElement | null) => open("rename", id, from);
export const openDeleteDocument = (id: string, from?: HTMLElement | null) => open("delete", id, from);

export function setRenameDraft(draft: string): void {
  if (!ui.dialog || ui.dialog.kind !== "rename" || ui.dialog.pending) return;
  patchDialog({ draft, error: null });
}

/** Cerrar = cancelar. Con la petición en curso no se cierra (su respuesta llega a este diálogo). */
export function closeDocumentDialog(): boolean {
  if (!ui.dialog) return true;
  if (ui.dialog.pending) return false;
  set({ dialog: null });
  return true;
}

/** Problema del nombre escrito, o `null` (solo renombrar). */
export function renameProblem(dialog: DocumentDialog | null): string | null {
  return dialog?.kind === "rename" ? documentNameProblem(dialog.draft) : null;
}

/** Por qué no se puede confirmar ahora (botón deshabilitado con este motivo), o `null`. */
export function dialogBlocker(dialog: DocumentDialog | null, s: { connected: boolean; documents: readonly DocInfo[] }): string | null {
  if (!dialog) return null;
  if (!s.connected) return DOCUMENT_OFFLINE;
  const live = infoOf(dialog.id, s.documents);
  if (!live) return DOCUMENT_MISSING;
  // Se borra lo que se confirmó: si otro (un agente, otro editor) lo renombró, la persona vuelve a mirar.
  if (dialog.kind === "delete" && live.name !== dialog.name) return DOCUMENT_RENAMED;
  return null;
}

/** Texto del diálogo de borrar: qué pasa después y que no hay deshacer. */
export function deleteDescription({ isActive, isLast }: { isActive: boolean; isLast: boolean }): string {
  const after = isActive ? (isLast ? " Es el único documento: se creará uno en blanco." : " Es el documento abierto: se abrirá otro de la lista.") : "";
  return `Se borra su archivo y su historial de cambios. No se puede deshacer.${after}`;
}

const nameOrId = (r: ManagedDocument, fallback: string) => r.name ?? fallback;
const message = (err: unknown) => (err instanceof Error && err.message ? err.message : "No se pudo completar la acción.");

/** Enter / botón principal del diálogo. `true` si terminó bien (o no había nada que cambiar). */
export async function submitDocumentDialog(): Promise<boolean> {
  const dialog = ui.dialog;
  if (!dialog || dialog.pending) return false;
  const blocker = dialogBlocker(dialog, useEditor.getState());
  if (blocker) {
    patchDialog({ error: blocker });
    return false;
  }
  if (dialog.kind === "rename") {
    const problem = renameProblem(dialog);
    if (problem) {
      patchDialog({ error: problem });
      return false;
    }
    const name = dialog.draft.trim();
    if (name === infoOf(dialog.id)?.name) {
      set({ dialog: null });
      return true;
    }
    patchDialog({ pending: true, error: null });
    try {
      const r = await runner("rename", { id: dialog.id, name });
      if (ui.dialog?.seq === dialog.seq) set({ dialog: null });
      pushToast({ message: `Documento renombrado: «${nameOrId(r, name)}»`, tone: "info", actions: [], duration: 3000, group: TOAST_GROUP });
      return true;
    } catch (err) {
      if (ui.dialog?.seq === dialog.seq) patchDialog({ pending: false, error: message(err) });
      return false;
    }
  }
  patchDialog({ pending: true, error: null });
  try {
    const r = await runner("delete", { id: dialog.id, name: dialog.name });
    if (ui.dialog?.seq === dialog.seq) set({ dialog: null });
    pushToast({
      message: `Se borró «${dialog.name}»`,
      ...(r.created ? { hint: "Era el único documento: se creó uno en blanco." } : {}),
      tone: "info",
      actions: [],
      duration: 4000,
      group: TOAST_GROUP,
    });
    return true;
  } catch (err) {
    if (ui.dialog?.seq === dialog.seq) patchDialog({ pending: false, error: message(err) });
    return false;
  }
}

/** Duplica y abre la copia (lo hace el servidor). Uno a la vez; el resultado, en un aviso. */
export async function duplicateDocument(id: string): Promise<boolean> {
  if (ui.duplicating) return false;
  const { connected } = useEditor.getState();
  const info = infoOf(id);
  if (!connected || !info) {
    pushToast({ message: connected ? DOCUMENT_MISSING : DOCUMENT_OFFLINE, tone: "info", actions: [], duration: 4000, group: TOAST_GROUP });
    return false;
  }
  set({ duplicating: id });
  pushToast({ message: `Duplicando «${info.name}»…`, tone: "info", actions: [], duration: 0, group: TOAST_GROUP });
  try {
    const r = await runner("duplicate", { id });
    pushToast({ message: `Duplicado como «${nameOrId(r, info.name)}»`, tone: "info", actions: [], duration: 3000, group: TOAST_GROUP });
    return true;
  } catch (err) {
    pushToast({ message: message(err), tone: "info", actions: [], duration: 5000, group: TOAST_GROUP });
    return false;
  } finally {
    set({ duplicating: null });
  }
}
