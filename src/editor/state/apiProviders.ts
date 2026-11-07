import { parseProfileView, type ApiProfileView } from "../../core/agents/apiProfiles.ts";

/**
 * Proveedores por API en el editor (Sprint 7 · R3). Estado externo (`useSyncExternalStore`), como `assetSettings.ts`.
 * El transporte lo conecta `services/net.ts` (`setApiProvidersTransport` + `handleApiProvidersReply`), así este
 * módulo no conoce el socket. Lo que escribe la persona (y la clave) vive en el borrador del diálogo, nunca aquí.
 */

export interface ApiProvidersState {
  profiles: ApiProfileView[];
  loaded: boolean;
  loading: boolean;
  saving: boolean;
  error: string | null;
  /** Último resultado para la región viva («Proveedor guardado»). */
  notice: string | null;
  noticeSeq: number;
  /** Id del último perfil guardado (para seleccionarlo en el menú de modelo). */
  savedId: string | null;
}

type Transport = (msg: Record<string, unknown>) => boolean;

let state: ApiProvidersState = { profiles: [], loaded: false, loading: false, saving: false, error: null, notice: null, noticeSeq: 0, savedId: null };
const listeners = new Set<() => void>();
let transport: Transport | null = null;
let pending: { ref: string; kind: "list" | "save" | "remove" | "clearKey" } | null = null;
let seq = 0;

function set(patch: Partial<ApiProvidersState>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}

export const getApiProviders = (): ApiProvidersState => state;
export function subscribeApiProviders(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** Lo llama `net.ts` al conectar (y con null al cerrarse el socket). */
export function setApiProvidersTransport(fn: Transport | null): void {
  transport = fn;
  if (!fn && pending) {
    pending = null;
    set({ loading: false, saving: false, error: "Sin conexión con el servidor de Jav" });
  }
}

function send(kind: NonNullable<typeof pending>["kind"], body: Record<string, unknown>): boolean {
  if (!transport || pending) return false;
  const ref = `ap-${(++seq).toString(36)}`;
  if (!transport({ ...body, ref })) return false;
  pending = { ref, kind };
  set(kind === "list" ? { loading: true, error: null } : { saving: true, error: null });
  return true;
}

export const requestApiProviders = () => send("list", { type: "agent:apiProviders" });
/** `patch` sale de `draftPatch` (campo a campo). */
export const saveApiProvider = (patch: Record<string, unknown>) => send("save", { type: "agent:apiProviderSave", profile: patch });
export const removeApiProvider = (id: string) => send("remove", { type: "agent:apiProviderRemove", id });
/** Borra solo la clave (acción explícita: guardar con el campo vacío nunca borra). */
export const clearApiProviderKey = (v: ApiProfileView) =>
  send("clearKey", { type: "agent:apiProviderSave", profile: { id: v.id, kind: v.kind, label: v.label, baseUrl: v.baseUrl, model: v.model, ...(v.contextTokens ? { contextTokens: v.contextTokens } : {}), key: null } });

const NOTICE = { save: "Proveedor guardado", remove: "Proveedor eliminado", clearKey: "Clave borrada" } as const;

/** Respuesta `agent:apiProviders` (validada campo a campo). Devuelve true si cambió algo guardado. */
export function handleApiProvidersReply(msg: Record<string, unknown>): boolean {
  const ref = typeof msg.ref === "string" ? msg.ref : "";
  const profiles = Array.isArray(msg.profiles) ? msg.profiles.map(parseProfileView).filter((v): v is ApiProfileView => !!v) : null;
  const mine = pending && pending.ref === ref ? pending : null;
  if (mine) pending = null;
  const ok = msg.ok === true;
  const error = ok ? null : typeof msg.error === "string" ? msg.error.slice(0, 300) : "No se pudo completar la acción.";
  const patch: Partial<ApiProvidersState> = { loading: false, saving: false, error, ...(profiles ? { profiles, loaded: true } : {}) };
  if (ok && mine && mine.kind !== "list") Object.assign(patch, { notice: NOTICE[mine.kind], noticeSeq: state.noticeSeq + 1, savedId: typeof msg.savedId === "string" ? msg.savedId : null });
  set(patch);
  return ok && !!mine && mine.kind !== "list";
}

/** Solo pruebas. */
export function resetApiProvidersForTests(): void {
  state = { profiles: [], loaded: false, loading: false, saving: false, error: null, notice: null, noticeSeq: 0, savedId: null };
  pending = null;
  transport = null;
}
