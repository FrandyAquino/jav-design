import {
  HISTORY_WARNING_TEXT,
  VERSION_ERRORS,
  parseHistoryView,
  versionNameProblem,
  type HistoryView,
  type VersionInfo,
} from "../../core/model/history.ts";
import { useEditor } from "./store.ts";
import { pushToast } from "./toasts.ts";

/**
 * Sprint 7 · historial y versiones con nombre en el editor. Estado externo (`useSyncExternalStore`, como
 * `documents.ts`) para que el diálogo no dependa de quién lo abre. La red se inyecta (`setHistoryTransport`): la
 * conecta `services/net.ts` con el mensaje WS `history:request` → `history:result` (sin import circular).
 * Una petición a la vez; restaurar envía la revisión que vio la persona y el servidor la rechaza si cambió.
 */

export type HistoryAction = "view" | "create" | "rename" | "delete" | "restore" | "dismiss" | "snapshot";

export interface HistoryRequest {
  action: HistoryAction;
  id: string;
  versionId?: string;
  name?: string;
  revision?: string;
  warningId?: string;
}

/** Devuelve el cuerpo de `history:result` (`{ok, view?, version?, error?}`), o rechaza con un texto para la persona. */
export type HistoryTransport = (request: HistoryRequest) => Promise<Record<string, unknown>>;

export const HISTORY_OFFLINE = "Sin conexión con el servidor Jav";
export const HISTORY_TOAST_GROUP = "history";

export type HistoryConfirm = { kind: "restore" | "delete"; versionId: string } | null;

export interface HistoryUi {
  open: boolean;
  docId: string;
  view: HistoryView | null;
  loading: boolean;
  /** Acción en curso (una a la vez). */
  pending: HistoryAction | null;
  error: string | null;
  draft: string;
  /** Versión que se está renombrando (con su texto). */
  renaming: { versionId: string; draft: string } | null;
  confirm: HistoryConfirm;
  /** Sube con cada apertura: el diálogo enfoca de nuevo. */
  seq: number;
}

const INITIAL: HistoryUi = { open: false, docId: "", view: null, loading: false, pending: null, error: null, draft: "", renaming: null, confirm: null, seq: 0 };

let transport: HistoryTransport = () => Promise.reject(new Error(HISTORY_OFFLINE));
let ui: HistoryUi = INITIAL;
let opener: HTMLElement | null = null;
/** Respuestas de una apertura anterior (o de otro documento) se descartan. */
let generation = 0;
const listeners = new Set<() => void>();

/** La conecta `services/net.ts` (o `app/App.tsx`); en pruebas, un doble. `null` = sin red. */
export function setHistoryTransport(fn: HistoryTransport | null): void {
  transport = fn ?? (() => Promise.reject(new Error(HISTORY_OFFLINE)));
}

/** El consumidor conserva su generación: una respuesta antigua no cambia el historial ni el documento vivo. */
export async function readHistorySnapshot(id: string, versionId?: string): Promise<import("../../core/model/versionCompare.ts").VersionSnapshot> {
  const reply = await transport({ action: "snapshot", id, ...(versionId ? { versionId } : {}) });
  if (reply.ok !== true) throw new Error(typeof reply.error === "string" ? reply.error.slice(0, 400) : VERSION_ERRORS.unreadable);
  const snapshot = reply.snapshot as Record<string, unknown> | undefined;
  if (!snapshot || typeof snapshot.revision !== "string" || typeof snapshot.name !== "string" || !snapshot.doc) throw new Error(VERSION_ERRORS.unreadable);
  const { validateDocument } = await import("../../core/model/schema.ts");
  return { doc: validateDocument(snapshot.doc), revision: snapshot.revision, name: snapshot.name };
}

function set(patch: Partial<HistoryUi>) {
  ui = { ...ui, ...patch };
  listeners.forEach((fn) => fn());
}

export function getHistoryUi(): HistoryUi {
  return ui;
}
export function subscribeHistoryUi(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
export function historyDialogOpener(): HTMLElement | null {
  return opener;
}
export function resetHistoryUiForTests(): void {
  ui = INITIAL;
  opener = null;
  generation++;
  listeners.forEach((fn) => fn());
}

/** Texto que explica restaurar (el diálogo lo enseña antes de confirmar). */
export function restoreExplanation(name: string): string {
  return `Todo el documento vuelve a «${name}» en un solo paso que puedes deshacer (⌘Z). Antes se guarda el estado actual como versión automática; si no se puede guardar, no se restaura nada.`;
}

export function warningText(kind: keyof typeof HISTORY_WARNING_TEXT): string {
  return HISTORY_WARNING_TEXT[kind];
}

/** «hace 5 min», «ayer, 14:05», «3 nov., 14:05». */
export function formatWhen(iso: string, now = Date.now()): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const diff = Math.max(0, now - t);
  if (diff < 60_000) return "ahora mismo";
  if (diff < 3_600_000) return `hace ${Math.floor(diff / 60_000)} min`;
  const date = new Date(t);
  const time = date.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
  const today = new Date(now);
  const yesterday = new Date(now - 86_400_000);
  if (date.toDateString() === today.toDateString()) return `hoy, ${time}`;
  if (date.toDateString() === yesterday.toDateString()) return `ayer, ${time}`;
  return `${date.toLocaleDateString("es", { day: "numeric", month: "short" })}, ${time}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function quotaText(view: HistoryView): string {
  const manual = view.versions.filter((v) => v.kind === "manual").length;
  return `${manual} de ${view.limits.manual} versiones con nombre`;
}

/** Motivo por el que no se puede guardar otra versión ahora (para deshabilitar el botón), o `null`. */
export function createBlocker(state: Pick<HistoryUi, "view" | "pending" | "draft">, connected: boolean): string | null {
  if (!connected) return HISTORY_OFFLINE;
  if (!state.view) return null;
  if (state.view.versions.filter((v) => v.kind === "manual").length >= state.view.limits.manual) return VERSION_ERRORS.manualFull;
  return null;
}

const errorText = (err: unknown) => (err instanceof Error && err.message ? err.message.slice(0, 400) : VERSION_ERRORS.list);

/** Envía y aplica la vista que devuelve. Lanza con el texto para la persona. */
async function run(request: HistoryRequest): Promise<{ view: HistoryView; version?: VersionInfo }> {
  const reply = await transport(request);
  if (reply.ok !== true) throw new Error(typeof reply.error === "string" && reply.error ? reply.error.slice(0, 400) : VERSION_ERRORS.list);
  const view = parseHistoryView(reply.view);
  if (!view) throw new Error(VERSION_ERRORS.list);
  const version = reply.version && typeof reply.version === "object" ? parseHistoryView({ ...view, versions: [reply.version] })?.versions[0] : undefined;
  return { view, ...(version ? { version } : {}) };
}

export function openHistory(from?: HTMLElement | null): void {
  opener = from ?? (typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const docId = useEditor.getState().docId;
  generation++;
  set({ ...INITIAL, open: true, docId, seq: ui.seq + 1 });
  void refreshHistory();
}

export function closeHistory(): void {
  if (!ui.open) return;
  generation++;
  set({ ...INITIAL, seq: ui.seq });
}

export async function refreshHistory(): Promise<void> {
  if (!ui.open || !ui.docId) return;
  const gen = generation;
  set({ loading: true });
  try {
    const { view } = await run({ action: "view", id: ui.docId });
    if (gen === generation) set({ view, loading: false });
  } catch (err) {
    if (gen === generation) set({ loading: false, error: errorText(err) });
  }
}

/** Aviso del servidor (`history:changed {docId}`) o cambio del documento: si está abierto en ese documento, recarga. */
export function historyChanged(docId: string): void {
  if (ui.open && ui.docId === docId && !ui.pending) void refreshHistory();
}

async function act(action: HistoryAction, request: Omit<HistoryRequest, "action" | "id">, patch: Partial<HistoryUi> = {}): Promise<{ view: HistoryView; version?: VersionInfo } | null> {
  if (!ui.open || ui.pending) return null;
  const gen = generation;
  set({ pending: action, error: null });
  try {
    const result = await run({ action, id: ui.docId, ...request });
    if (gen === generation) set({ view: result.view, pending: null, ...patch });
    return result;
  } catch (err) {
    if (gen !== generation) return null;
    set({ pending: null, error: errorText(err) });
    // Una petición antigua: la lista se pone al día para que la persona vea lo que cambió.
    if (errorText(err) === VERSION_ERRORS.stale) void refreshHistory();
    return null;
  }
}

export function setVersionDraft(draft: string): void {
  set({ draft, error: null });
}

export async function saveVersion(): Promise<void> {
  const problem = versionNameProblem(ui.draft);
  if (problem) return set({ error: problem });
  const r = await act("create", { name: ui.draft }, { draft: "" });
  if (r?.version) pushToast({ message: `Versión «${r.version.name}» guardada`, tone: "info", actions: [], duration: 3000, group: HISTORY_TOAST_GROUP });
}

export function startRename(versionId: string): void {
  const v = ui.view?.versions.find((x) => x.id === versionId);
  if (v && !ui.pending) set({ renaming: { versionId, draft: v.name }, confirm: null, error: null });
}
export function setRenameVersionDraft(draft: string): void {
  if (ui.renaming) set({ renaming: { ...ui.renaming, draft }, error: null });
}
export function cancelRename(): void {
  set({ renaming: null, error: null });
}
export async function submitRename(): Promise<void> {
  const r = ui.renaming;
  if (!r) return;
  const current = ui.view?.versions.find((v) => v.id === r.versionId);
  if (current && current.name === r.draft.trim()) return set({ renaming: null });
  const problem = versionNameProblem(r.draft);
  if (problem) return set({ error: problem });
  await act("rename", { versionId: r.versionId, name: r.draft }, { renaming: null });
}

export function askRestore(versionId: string): void {
  if (!ui.pending) set({ confirm: { kind: "restore", versionId }, renaming: null, error: null });
}
export function askDelete(versionId: string): void {
  if (!ui.pending) set({ confirm: { kind: "delete", versionId }, renaming: null, error: null });
}
export function cancelConfirm(): void {
  if (!ui.pending) set({ confirm: null, error: null });
}

/** Ejecuta la confirmación abierta (restaurar con la revisión vista, o borrar). */
export async function runConfirm(): Promise<void> {
  const c = ui.confirm;
  const view = ui.view;
  if (!c || !view) return;
  const version = view.versions.find((v) => v.id === c.versionId);
  if (!version) return set({ confirm: null, error: VERSION_ERRORS.missing });
  if (c.kind === "delete") {
    await act("delete", { versionId: c.versionId }, { confirm: null });
    return;
  }
  const r = await act("restore", { versionId: c.versionId, revision: view.revision }, { confirm: null });
  if (r) {
    pushToast({
      message: `Versión «${version.name}» restaurada`,
      hint: "El estado anterior quedó guardado como versión automática. `⌘Z` lo deshace.",
      tone: "info",
      actions: [],
      duration: 6000,
      group: HISTORY_TOAST_GROUP,
    });
  }
}

export async function dismissHistoryWarning(warningId: string): Promise<void> {
  await act("dismiss", { warningId });
}
