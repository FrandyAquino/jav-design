/** Adaptador por protocolo y limpieza de textos que pueden llevar secretos (Sprint 7 · R3). Puro. */
import type { ApiProtocol } from "../apiProfiles.ts";
import { anthropicAdapter } from "./anthropic.ts";
import { geminiAdapter } from "./gemini.ts";
import { openaiChatAdapter } from "./openaiChat.ts";
import { openaiResponsesAdapter } from "./openaiResponses.ts";
import type { ProtocolAdapter } from "./types.ts";

const ADAPTERS: Record<ApiProtocol, ProtocolAdapter> = {
  anthropic: anthropicAdapter,
  "openai-chat": openaiChatAdapter,
  "openai-responses": openaiResponsesAdapter,
  gemini: geminiAdapter,
};

export function adapterFor(protocol: ApiProtocol): ProtocolAdapter {
  return ADAPTERS[protocol];
}

/** Marca con que se sustituye un secreto en cualquier texto que vaya al chat, a registros o al editor. */
export const REDACTED = "[clave oculta]";

/**
 * Quita de un texto la clave del perfil (también partida en trozos largos) y cualquier `Bearer …`, `key=…` o
 * cabecera de clave que un proveedor haya repetido en su error. Ante la duda, se oculta.
 */
export function redactSecrets(text: string, secrets: readonly (string | null | undefined)[] = []): string {
  let out = text;
  for (const s of secrets) {
    if (!s || s.length < 8) continue;
    out = out.split(s).join(REDACTED);
    // Una clave recortada por el proveedor («sk-abc…xyz») sigue siendo un prefijo reconocible.
    if (s.length >= 16) out = out.split(s.slice(0, 12)).join(REDACTED);
  }
  return out
    .replace(/\b(Bearer)\s+[\x21-\x7e]{8,}/gi, `$1 ${REDACTED}`)
    .replace(/\b(x-api-key|x-goog-api-key|api[_-]?key|key)\s*[:=]\s*["']?[\x21-\x7e]{8,}/gi, `$1=${REDACTED}`)
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,})/g, REDACTED);
}

export type { ProtocolAdapter } from "./types.ts";
