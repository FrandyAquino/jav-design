import { emptyStore, MAX_STORE_CHARS, parseStore, serializeStore, type ScenarioStore } from "../../../../core/content/scenarios.ts";

/** Preferencias locales de escenarios: solo en este navegador, nunca en el documento ni hacia agentes. */
export const SCENARIOS_KEY = "jav.contentScenarios.v1";

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;
function storage(): Storage | null {
  try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; }
}

export function loadScenarios(from: Storage | null = storage()): ScenarioStore {
  try { return parseStore(from?.getItem(SCENARIOS_KEY) ?? null); } catch { return emptyStore(); }
}

/** false si no cabe o el almacenamiento falla: quien llama conserva el estado anterior y avisa. */
export function saveScenarios(store: ScenarioStore, to: Storage | null = storage()): boolean {
  const raw = serializeStore(store);
  if (raw.length > MAX_STORE_CHARS || !to) return false;
  try { to.setItem(SCENARIOS_KEY, raw); return true; } catch { return false; }
}
