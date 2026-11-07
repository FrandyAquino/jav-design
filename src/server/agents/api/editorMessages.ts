// Ajustes › Proveedores por API por el WebSocket del editor (Sprint 7 · R3). Solo este canal (Host/Origin del
// editor): nunca el RPC ni el MCP, así que un agente no puede leer ni cambiar perfiles ni claves. Campo a campo, con
// textos de error fijos y respuestas sin clave (solo `keyConfigured`). `messages.ts` lo llama para los tipos de
// `API_PROVIDER_MESSAGES` y `main.ts` difunde `agent:providers` tras cada cambio.
import { ApiProfileError, type ApiProfileView } from "../../../core/agents/apiProfiles.ts";
import type { ProfileStore } from "./profileStore.ts";

export const API_PROVIDER_MESSAGES = ["agent:apiProviders", "agent:apiProviderSave", "agent:apiProviderRemove"] as const;
export type ApiProviderMessageType = (typeof API_PROVIDER_MESSAGES)[number];
export const isApiProviderMessage = (type: unknown): type is ApiProviderMessageType => typeof type === "string" && (API_PROVIDER_MESSAGES as readonly string[]).includes(type);

export const API_PROVIDERS_UNAVAILABLE = "Los proveedores por API no están disponibles en este servidor.";
const UNEXPECTED = "No se pudo completar la acción con el proveedor.";

/** Respuesta: siempre `agent:apiProviders {ref, ok, profiles?, saved?, error?}`. */
export type ApiProvidersReply = { type: "agent:apiProviders"; ref: string | null; ok: boolean; profiles?: ApiProfileView[]; savedId?: string; removed?: boolean; error?: string };

const refOf = (raw: unknown): string | null => (typeof raw === "string" ? raw.slice(0, 64) : null);
const FIELDS = ["id", "label", "kind", "baseUrl", "model", "contextTokens", "maxOutputTokens", "key"] as const;

/** Vista campo a campo (nada que no sea del contrato sale por el socket). */
export function profileViewMessage(v: ApiProfileView): ApiProfileView {
  return {
    id: v.id,
    label: v.label,
    kind: v.kind,
    baseUrl: v.baseUrl,
    model: v.model,
    ...(v.contextTokens ? { contextTokens: v.contextTokens } : {}),
    ...(v.maxOutputTokens ? { maxOutputTokens: v.maxOutputTokens } : {}),
    destination: { kind: v.destination.kind, host: v.destination.host, scheme: v.destination.scheme },
    keyConfigured: v.keyConfigured === true,
  };
}

export async function handleApiProviderMessage(msg: Record<string, unknown>, store: Pick<ProfileStore, "list" | "save" | "remove"> | undefined): Promise<ApiProvidersReply> {
  const ref = refOf(msg.ref);
  const reply = (body: Omit<ApiProvidersReply, "type" | "ref">): ApiProvidersReply => ({ type: "agent:apiProviders", ref, ...body });
  if (!store) return reply({ ok: false, error: API_PROVIDERS_UNAVAILABLE });
  const list = () => store.list().map(profileViewMessage);
  try {
    if (msg.type === "agent:apiProviders") return reply({ ok: true, profiles: list() });
    if (msg.type === "agent:apiProviderSave") {
      const raw = msg.profile && typeof msg.profile === "object" && !Array.isArray(msg.profile) ? (msg.profile as Record<string, unknown>) : {};
      const patch: Record<string, unknown> = {};
      for (const f of FIELDS) if (Object.hasOwn(raw, f) && raw[f] !== undefined) patch[f] = raw[f];
      const saved = await store.save(patch);
      return reply({ ok: true, savedId: saved.id, profiles: list() });
    }
    await store.remove(msg.id);
    return reply({ ok: true, removed: true, profiles: list() });
  } catch (err) {
    // Solo textos de Jav: un error inesperado no repite nada (podría llevar lo que se escribió en la clave).
    return reply({ ok: false, error: err instanceof ApiProfileError ? err.message : UNEXPECTED, profiles: list() });
  }
}
