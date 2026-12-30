import {
  parseShareInfo,
  parseShareListView,
  SHARE_ERRORS,
  type ShareInfo,
  type ShareListView,
} from "../../core/export/share.ts";
import { parseShareAnalytics, type ShareAnalyticsView } from "../../core/export/shareAnalytics.ts";
import { useEditor } from "./store.ts";
import { pushToast } from "./toasts.ts";

/**
 * Sprint 7 · snapshots compartidos en el editor: crear, listar, copiar enlace, descargar y revocar. Estado externo
 * (`useSyncExternalStore`, como `history.ts`) para que el diálogo no dependa de quién lo abre. La red se inyecta
 * (`setShareTransport`): la conecta `services/net.ts` con el mensaje WS `share:request` → `share:result`. Una
 * petición a la vez; revocar pide confirmación.
 */

export type ShareAction = "list" | "create" | "revoke" | "analytics";

export interface ShareRequest {
  action: ShareAction;
  id: string;
  shareId?: string;
  analytics?: boolean;
}

/** Devuelve el cuerpo de `share:result` (`{ok, view?, info?, error?}`), o rechaza con un texto para la persona. */
export type ShareTransport = (request: ShareRequest) => Promise<Record<string, unknown>>;

export const SHARE_OFFLINE = "Sin conexión con el servidor Jav";
export const SHARE_TOAST_GROUP = "share";

export interface ShareUi {
  open: boolean;
  docId: string;
  view: ShareListView | null;
  loading: boolean;
  pending: ShareAction | null;
  error: string | null;
  /** Snapshot recién creado (se resalta y su enlace se enfoca). */
  createdId: string | null;
  /** Snapshot cuya revocación se está confirmando. */
  confirm: string | null;
  /** Último enlace copiado (para el «Copiado»). */
  copiedId: string | null;
  seq: number;
}

const INITIAL: ShareUi = { open: false, docId: "", view: null, loading: false, pending: null, error: null, createdId: null, confirm: null, copiedId: null, seq: 0 };

let transport: ShareTransport = () => Promise.reject(new Error(SHARE_OFFLINE));
let ui: ShareUi = INITIAL;
let opener: HTMLElement | null = null;
let generation = 0;
const listeners = new Set<() => void>();

export function setShareTransport(fn: ShareTransport | null): void {
  transport = fn ?? (() => Promise.reject(new Error(SHARE_OFFLINE)));
}

function set(patch: Partial<ShareUi>) {
  ui = { ...ui, ...patch };
  listeners.forEach((fn) => fn());
}

export function getShareUi(): ShareUi {
  return ui;
}
export function subscribeShareUi(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
export function shareDialogOpener(): HTMLElement | null {
  return opener;
}
export function resetShareUiForTests(): void {
  ui = INITIAL;
  opener = null;
  generation++;
  listeners.forEach((fn) => fn());
}

export function formatShareBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatShareWhen(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t);
  return `${d.toLocaleDateString("es", { day: "numeric", month: "short", year: "numeric" })}, ${d.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" })}`;
}

export function shareQuotaText(view: ShareListView): string {
  return `${view.items.length} de ${view.limits.perDocument} snapshots de este documento`;
}

/** Motivo por el que no se puede crear otro ahora, o `null`. */
export function shareCreateBlocker(state: Pick<ShareUi, "view" | "pending">, connected: boolean): string | null {
  if (!connected) return SHARE_OFFLINE;
  if (!state.view) return null;
  if (state.view.items.length >= state.view.limits.perDocument) return SHARE_ERRORS.perDocument;
  if (state.view.total >= state.view.limits.total) return SHARE_ERRORS.total;
  return null;
}

const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message.slice(0, 600) : fallback);

async function run(request: ShareRequest): Promise<{ view: ShareListView; info?: ShareInfo }> {
  const reply = await transport(request);
  const fallback = request.action === "create" ? SHARE_ERRORS.create : request.action === "revoke" ? SHARE_ERRORS.revoke : SHARE_ERRORS.list;
  if (reply.ok !== true) throw new Error(typeof reply.error === "string" && reply.error ? reply.error.slice(0, 600) : fallback);
  const view = parseShareListView(reply.view);
  if (!view) throw new Error(fallback);
  const info = reply.info === undefined ? undefined : parseShareInfo(reply.info);
  if (info === null) throw new Error(fallback);
  return { view, ...(info ? { info } : {}) };
}

export function openShare(from?: HTMLElement | null): void {
  opener = from ?? (typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const docId = useEditor.getState().docId;
  generation++;
  set({ ...INITIAL, open: true, docId, seq: ui.seq + 1 });
  void refreshShares();
}

export function closeShare(): void {
  if (!ui.open) return;
  generation++;
  set({ ...INITIAL, seq: ui.seq });
}

/** Solo cuenta la última lectura pedida: dos seguidas pueden responder en otro orden. */
let listTurn = 0;
/** Apertura en la que llegó un cambio ajeno con una petición propia en curso: se vuelve a leer al terminar. */
let missed = -1;

export async function refreshShares(): Promise<void> {
  if (!ui.open || !ui.docId) return;
  const gen = generation, turn = ++listTurn;
  set({ loading: true });
  try {
    const { view } = await run({ action: "list", id: ui.docId });
    if (gen === generation && turn === listTurn) set({ view, loading: false });
  } catch (err) {
    if (gen === generation && turn === listTurn) set({ loading: false, error: errorText(err, SHARE_ERRORS.list) });
  }
}

/** Otra ventana creó o revocó un enlace de `docId`: con la lista abierta, se vuelve a leer (la petición propia ya trae la suya). */
export function sharesChanged(docId: unknown): void {
  if (!ui.open || ui.docId !== docId) return;
  if (ui.pending) missed = generation;
  else void refreshShares();
}
function catchUp(gen: number): void {
  if (missed !== gen || gen !== generation) return;
  missed = -1;
  void refreshShares();
}

export async function createShare(analytics = false): Promise<ShareInfo | null> {
  if (!ui.open || ui.pending) return null;
  const gen = generation;
  set({ pending: "create", error: null, confirm: null, createdId: null });
  try {
    const r = await run({ action: "create", id: ui.docId, ...(analytics ? { analytics: true } : {}) });
    if (gen !== generation) return null;
    set({ view: r.view, pending: null, createdId: r.info?.id ?? null });
    pushToast({ message: "Snapshot creado", hint: "El enlace solo se abre en este equipo. Para enviarlo, descarga el HTML.", tone: "info", actions: [], duration: 5000, group: SHARE_TOAST_GROUP });
    return r.info ?? null;
  } catch (err) {
    if (gen === generation) set({ pending: null, error: errorText(err, SHARE_ERRORS.create) });
    return null;
  } finally {
    catchUp(gen);
  }
}

export function askRevoke(shareId: string): void {
  if (!ui.pending) set({ confirm: shareId, error: null });
}
export function cancelRevoke(): void {
  if (!ui.pending) set({ confirm: null, error: null });
}

export async function confirmRevoke(): Promise<void> {
  const shareId = ui.confirm;
  if (!ui.open || ui.pending || !shareId) return;
  const gen = generation;
  set({ pending: "revoke", error: null });
  try {
    const r = await run({ action: "revoke", id: ui.docId, shareId });
    if (gen !== generation) return;
    set({ view: r.view, pending: null, confirm: null, createdId: ui.createdId === shareId ? null : ui.createdId });
    pushToast({ message: "Enlace revocado", hint: "Las copias ya descargadas no se pueden borrar.", tone: "info", actions: [], duration: 4000, group: SHARE_TOAST_GROUP });
  } catch (err) {
    if (gen !== generation) return;
    set({ pending: null, confirm: null, error: errorText(err, SHARE_ERRORS.revoke) });
    missed = gen;
  } finally {
    catchUp(gen);
  }
}

/** Copia el enlace local. `write` se inyecta en pruebas (por defecto, `navigator.clipboard.writeText`). */
export async function copyShareLink(info: ShareInfo, write: (text: string) => Promise<void> = (t) => navigator.clipboard.writeText(t)): Promise<boolean> {
  try {
    await write(info.url);
    set({ copiedId: info.id });
    return true;
  } catch {
    set({ error: "No se pudo copiar el enlace; selecciónalo y cópialo a mano." });
    return false;
  }
}

/** Metrics stay on the authenticated editor transport, never the public link. */
export async function readShareAnalytics(shareId: string): Promise<ShareAnalyticsView> {
  const docId = ui.docId;
  const gen = generation;
  if (!ui.open || !docId) throw new Error("Abre el diálogo de compartir.");
  const reply = await transport({ action: "analytics", id: docId, shareId });
  if (gen !== generation || docId !== useEditor.getState().docId) throw new Error("El documento cambió.");
  const view = reply.ok === true ? parseShareAnalytics(reply.analytics) : null;
  if (!view) throw new Error(typeof reply.error === "string" ? reply.error : "No se pudieron leer las estadísticas.");
  return view;
}
