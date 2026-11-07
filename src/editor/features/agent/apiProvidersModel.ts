/**
 * Ajustes › Proveedores por API (Sprint 7 · R3): borrador del formulario, motivos para no guardar y textos. Puro.
 * La clave escrita solo vive en el borrador hasta guardar (entonces se vacía); el servidor nunca la devuelve.
 */
import { API_KINDS, API_MESSAGES, destinationLabel, kindInfo, parseEndpoint, profileUsable, type ApiKind, type ApiProfileView } from "../../../core/agents/apiProfiles.ts";
import type { ProviderCapabilities } from "../../../core/agents/settings.ts";
import type { ProviderInfo } from "../../../core/agents/chat.ts";

export const API_DIALOG_TITLE = "Proveedores por API";
export const API_DIALOG_INTRO =
  "Conecta Gemini, OpenRouter, OpenAI (Responses) o cualquier servidor compatible con OpenAI o Anthropic. Las claves se guardan solo en este equipo, en la carpeta privada de Jav, y nunca se muestran, se envían a los agentes ni se escriben en el historial.";
export const LOCAL_KEY_HINT = "Opcional en este equipo (Ollama, LM Studio…).";
export const KEY_KEEP_HINT = "Hay una clave guardada. Déjalo en blanco para conservarla.";

export interface ApiDraft {
  /** null = perfil nuevo. */
  id: string | null;
  kind: ApiKind;
  label: string;
  baseUrl: string;
  model: string;
  /** Solo lo que escribe la persona; vacío = no tocar. */
  key: string;
  contextTokens: string;
}

export function emptyDraft(kind: ApiKind = "openrouter"): ApiDraft {
  const k = kindInfo(kind);
  return { id: null, kind, label: k.label.replace(/ \(.*\)$/, ""), baseUrl: k.baseUrl, model: "", key: "", contextTokens: "" };
}

export function draftFromView(v: ApiProfileView): ApiDraft {
  return { id: v.id, kind: v.kind, label: v.label, baseUrl: v.baseUrl, model: v.model, key: "", contextTokens: v.contextTokens ? String(v.contextTokens) : "" };
}

/** Cambiar de tipo: la URL y el nombre por defecto siguen al tipo si no se habían tocado. */
export function changeKind(d: ApiDraft, kind: ApiKind): ApiDraft {
  const before = kindInfo(d.kind);
  const after = kindInfo(kind);
  const label = d.label === before.label.replace(/ \(.*\)$/, "") || !d.label.trim() ? after.label.replace(/ \(.*\)$/, "") : d.label;
  const baseUrl = d.baseUrl === before.baseUrl || !d.baseUrl.trim() ? after.baseUrl : d.baseUrl;
  return { ...d, kind, label, baseUrl };
}

/** Destino legible del borrador o el problema de la URL (texto fijo, nunca la URL). */
export function draftDestination(d: ApiDraft): { label: string; local: boolean } | { problem: string } {
  try {
    const { destination } = parseEndpoint(d.baseUrl);
    return { label: destinationLabel(destination), local: destination.kind === "loopback" };
  } catch (e) {
    return { problem: e instanceof Error ? e.message : API_MESSAGES.url };
  }
}

/** Motivo para no guardar (null = se puede). Lo mismo valida el servidor; aquí solo se adelanta. */
export function saveBlocker(d: ApiDraft, saved: ApiProfileView | null, ctx: { connected: boolean; saving: boolean }): string | null {
  if (!ctx.connected) return "Sin conexión con el servidor de Jav";
  if (ctx.saving) return "Guardando…";
  if (!d.label.trim()) return API_MESSAGES.label;
  if (!d.model.trim()) return "Escribe el modelo";
  const dest = draftDestination(d);
  if ("problem" in dest) return dest.problem;
  const keepsKey = !!saved?.keyConfigured && saved.baseUrl === parseEndpoint(d.baseUrl).url;
  if (!saved && !profileUsable({ kind: d.kind, destination: parseEndpoint(d.baseUrl).destination, keyConfigured: !!d.key.trim() || keepsKey })) return API_MESSAGES.keyRequired;
  if (d.contextTokens.trim() && !/^\d{1,8}$/.test(d.contextTokens.trim())) return API_MESSAGES.numbers;
  return null;
}

/** Mensaje para el servidor: campo a campo y la clave solo si se escribió. */
export function draftPatch(d: ApiDraft): Record<string, unknown> {
  return {
    ...(d.id ? { id: d.id } : {}),
    kind: d.kind,
    label: d.label.trim(),
    baseUrl: d.baseUrl.trim(),
    model: d.model.trim(),
    ...(d.contextTokens.trim() ? { contextTokens: Number(d.contextTokens.trim()) } : {}),
    ...(d.key.trim() ? { key: d.key.trim() } : {}),
  };
}

/** Estado corto de un perfil para su fila. */
export function profileStatus(v: ApiProfileView): { text: string; tone: "ok" | "warn" } {
  if (!profileUsable(v)) return { text: "Falta la clave", tone: "warn" };
  return { text: v.keyConfigured ? "Clave guardada" : v.destination.kind === "loopback" ? "Sin clave (este equipo)" : "Sin clave (opcional)", tone: "ok" };
}

export const kindOptions = API_KINDS.map((k) => ({ id: k.id, label: k.label }));

/** Capacidades del proveedor `api` para el selector: sus modelos son los perfiles que manda el servidor. */
export function apiCapabilities(info: Pick<ProviderInfo, "models"> | undefined): ProviderCapabilities {
  return { models: info?.models.length ? info.models : [{ id: "", label: "Proveedor por API", hint: "Sin configurar" }], defaultModel: "", efforts: [], supportsBudget: false };
}

/** Nombre del proveedor de un hilo o de una fila. */
export function providerName(id: string): string {
  return id === "claude" ? "Claude Code" : id === "codex" ? "Codex" : "Proveedores por API";
}
