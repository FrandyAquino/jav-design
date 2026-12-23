import { MAX_PRESENCE_ENTRIES, PRESENCE_WRITE_MS, SCAN_RESULT_MS, SCAN_TIMEOUT_MS, presenceKey, presenceSessionId, type PresenceEntry } from "../../core/editorProtocol.ts";
import type { AgentPresence } from "../state/store.ts";

export const presenceExpiry = (p: AgentPresence) => p.expiresAt ?? p.at + 9000;
type Entries = Record<string, AgentPresence>;

/** Conservar lecturas solapadas del mismo agente sin permitir que un cierre antiguo sustituya una acción nueva. */
export function receivePresence(current: Entries, input: PresenceEntry, now: number): Entries {
  const entry = { ...input, sessionId: presenceSessionId(input.sessionId), at: now };
  const { scan } = entry;
  const key = presenceKey(entry);
  const live = Object.entries(current).filter(([, p]) => presenceExpiry(p) > now);
  const next = Object.fromEntries(live);
  const previous = next[key];
  if (scan && scan.phase !== "start") {
    // Tras reconectar la etiqueta puede estar abreviada. El UUID de llamada permanece estable.
    const pendingKey = previous?.scan?.id === scan.id ? key : live.find(([, p]) => p.scan?.id === scan.id)?.[0];
    if (!pendingKey) return current;
    const pending = next[pendingKey];
    if (pending?.scan?.phase !== "start" || pending.scan.method !== scan.method || pending.sessionId !== entry.sessionId) return current;
    delete next[pendingKey];
    // Ya se muestra otra acción más reciente o se agotó el plazo de la señal final.
    if ((pendingKey !== key && previous) || presenceExpiry(entry) <= now) return next;
    entry.reading = false;
    entry.expiresAt = Math.min(now + SCAN_RESULT_MS, presenceExpiry(entry));
  } else {
    if (entry.sessionId || scan) {
      const expiry = entry.expiresAt;
      entry.expiresAt = typeof expiry === "number" && Number.isFinite(expiry)
        ? Math.min(expiry, now + (scan ? SCAN_TIMEOUT_MS : PRESENCE_WRITE_MS)) : now + 9000;
    }
    if (presenceExpiry(entry) <= now || (live.length >= MAX_PRESENCE_ENTRIES && !previous)) return current;
    if (previous?.scan?.phase === "start" && live.length < MAX_PRESENCE_ENTRIES) {
      if (previous.scan.id === scan?.id) return current;
      next["scan:" + previous.scan.id] = previous;
    }
  }
  let slot = previous?.slot ?? live.find(([, p]) => presenceKey(p) === key)?.[1].slot;
  if (!slot) {
    const used = new Set(live.filter(([, p]) => p.agent === entry.agent).map(([, p]) => p.slot ?? 1));
    slot = 1;
    while (used.has(slot)) slot++;
  }
  next[key] = { ...entry, slot };
  return next;
}
