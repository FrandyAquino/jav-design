import type { AgentProvider, AgentRole } from "../../../core/agents/chat.ts";
import { defaultSettings, type AgentSettings } from "../../../core/agents/settings.ts";
import { normalizeSettings } from "./modes.ts";

const PREFS_KEY = "jav.agent.prefs";
export interface Prefs {
  provider: AgentProvider;
  role: AgentRole;
  review: number;
  withSelection: boolean;
  /** Ajustes recordados por proveedor (modelo, esfuerzo, plan, permisos, presupuesto). */
  settings: Record<AgentProvider, AgentSettings>;
  /** Nombres propios de los agentes tal como se escribieron (separados por comas); vacío = los del banco. */
  agentNames: string;
}

const DEFAULT_PREFS: Prefs = {
  provider: "claude",
  role: "designer",
  review: 1,
  withSelection: true,
  agentNames: "",
  settings: { claude: defaultSettings("claude"), codex: defaultSettings("codex") },
};

export function loadPrefs(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as Partial<Prefs> & { model?: string };
    const provider = saved.provider === "codex" ? "codex" : "claude";
    // Preferencias anteriores solo guardaban `model` del proveedor elegido.
    const legacy = (p: AgentProvider) => (p === provider ? saved.model : undefined);
    return {
      ...DEFAULT_PREFS,
      ...saved,
      provider,
      // UI y UX ya no se eligen: el Diseñador los cubre.
      role: saved.role === "critic" ? "critic" : "designer",
      agentNames: typeof saved.agentNames === "string" ? saved.agentNames.slice(0, 2000) : "",
      settings: {
        claude: normalizeSettings("claude", saved.settings?.claude, legacy("claude")),
        codex: normalizeSettings("codex", saved.settings?.codex, legacy("codex")),
      },
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePrefs(prefs: Prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Sin almacenamiento disponible.
  }
}
