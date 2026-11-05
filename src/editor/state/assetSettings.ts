import { type AssetSettingSource, type AssetSettingsField, type AssetSettingsView } from "../../core/assets/settings.ts";
import { newAssetRef, sendAssets } from "../services/net.ts";
import { useEditor } from "./store.ts";

/**
 * Ajustes › Proveedores de imágenes en el editor. Estado externo (como `assets.ts`) que lee el diálogo con
 * `useSyncExternalStore`. Lo que escribe la persona vive solo aquí, en memoria, hasta que lo guarda (entonces el
 * campo se vacía) o cierra el diálogo: nunca en localStorage, documentos ni mensajes a agentes. El servidor solo
 * devuelve estados («configurada», de dónde sale), nunca una clave.
 */

export interface AssetSettingsState {
  view: AssetSettingsView | null;
  loading: boolean;
  /** Campo que se está guardando o borrando (uno a la vez). */
  saving: AssetSettingsField | null;
  /** Último error del servidor (texto fijo de Jav) y el campo al que se refiere (null = al cargar). */
  error: string | null;
  errorField: AssetSettingsField | null;
  /** Último resultado, para la región viva: «Clave de OpenAI guardada». */
  notice: string | null;
  noticeSeq: number;
  drafts: Record<AssetSettingsField, string>;
}

export const FIELD_NAME: Record<AssetSettingsField, string> = {
  openaiKey: "Clave de OpenAI",
  unsplashKey: "Access Key de Unsplash",
  localUrl: "URL del generador local",
};

const EMPTY_DRAFTS: Record<AssetSettingsField, string> = { openaiKey: "", unsplashKey: "", localUrl: "" };

function initial(): AssetSettingsState {
  return { view: null, loading: false, saving: null, error: null, errorField: null, notice: null, noticeSeq: 0, drafts: { ...EMPTY_DRAFTS } };
}

let state = initial();
const listeners = new Set<() => void>();
let viewRef: string | null = null;
let pending: { ref: string; field: AssetSettingsField; cleared: boolean } | null = null;

function set(patch: Partial<AssetSettingsState>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}

export function getAssetSettings(): AssetSettingsState {
  return state;
}

export function subscribeAssetSettings(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** Pide el estado al servidor (al abrir el diálogo). */
export function requestAssetSettings(): void {
  const ref = newAssetRef();
  if (!sendAssets({ type: "assets:settings", ref })) return;
  viewRef = ref;
  set({ loading: true, error: null });
}

export function setSettingsDraft(field: AssetSettingsField, value: string): void {
  if (state.saving === field) return;
  set({ drafts: { ...state.drafts, [field]: value.slice(0, 400) } });
}

/** Olvida lo escrito (al cerrar el diálogo). */
export function forgetSettingsDrafts(): void {
  // La respuesta de un guardado en vuelo aún debe refrescar los proveedores tras cerrar.
  set({ drafts: { ...EMPTY_DRAFTS }, error: null, errorField: null, notice: null });
}

function send(field: AssetSettingsField, value: string | null): boolean {
  if (state.saving || !useEditor.getState().connected) return false;
  const ref = newAssetRef();
  if (!sendAssets({ type: "assets:saveSettings", ref, field, value })) return false;
  pending = { ref, field, cleared: value === null };
  set({ saving: field, error: null, errorField: null });
  return true;
}

/** «Guardar»: sustituye lo guardado por lo escrito. Un campo vacío no envía nada (nunca borra). */
export function saveProviderSetting(field: AssetSettingsField): boolean {
  const value = state.drafts[field].trim();
  if (!value) return false;
  return send(field, value);
}

/** «Borrar»: acción explícita, la única que quita lo guardado. */
export function clearProviderSetting(field: AssetSettingsField): boolean {
  return send(field, null);
}

const source = (raw: unknown): AssetSettingSource => (raw === "env" || raw === "settings" ? raw : null);

/** Vista recibida campo a campo (por si el servidor mandara algo de más, aquí no entra). */
export function parseSettingsView(raw: unknown): AssetSettingsView | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, Record<string, unknown> | undefined>;
  const key = (k: Record<string, unknown> | undefined) => ({ configured: k?.configured === true, source: source(k?.source) });
  const url = typeof r.local?.url === "string" && r.local.url.length <= 200 ? r.local.url : null;
  const problem = typeof r.local?.problem === "string" ? r.local.problem.slice(0, 300) : undefined;
  return { openai: key(r.openai), unsplash: key(r.unsplash), local: { url, source: source(r.local?.source), ...(problem ? { problem } : {}) } };
}

/** Respuesta `assets:settings`. Devuelve true si se guardó algo (quien llama refresca el estado de proveedores). */
export function handleSettingsReply(msg: Record<string, unknown>): boolean {
  const ref = typeof msg.ref === "string" ? msg.ref : "";
  if (ref === viewRef) {
    viewRef = null;
    const view = msg.ok === true ? parseSettingsView(msg.settings) : null;
    set({ loading: false, ...(view ? { view } : {}), error: msg.ok === true ? null : errorOf(msg), errorField: null });
    return false;
  }
  if (!pending || ref !== pending.ref) return false;
  const { field, cleared } = pending;
  pending = null;
  if (msg.ok !== true) {
    set({ saving: null, error: errorOf(msg), errorField: field });
    return false;
  }
  const view = parseSettingsView(msg.settings) ?? state.view;
  set({
    saving: null,
    view,
    error: null,
    errorField: null,
    drafts: { ...state.drafts, [field]: "" },
    notice: `${FIELD_NAME[field]} ${cleared ? "borrada" : "guardada"}`,
    noticeSeq: state.noticeSeq + 1,
  });
  return true;
}

const errorOf = (msg: Record<string, unknown>) =>
  typeof msg.error === "string" && msg.error.trim() ? msg.error.replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, 300) : "No se pudieron guardar los ajustes.";

/** Conexión perdida: la respuesta pendiente ya no llegará. */
export function settingsDisconnected(): void {
  viewRef = null;
  pending = null;
  set({ loading: false, saving: null });
}

/** Solo para pruebas. */
export function resetAssetSettingsForTests(): void {
  viewRef = null;
  pending = null;
  state = initial();
  listeners.forEach((fn) => fn());
}

