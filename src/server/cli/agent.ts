// Agente de `jav` (Sprint 7 · R4): qué proveedor usar, con qué ajustes y cuándo terminó. Puro: lo prueba
// `tests/server/cli/agent.test.ts` sin servidor. El encargo lo ejecuta el runner de siempre (mismas herramientas,
// permisos y prompt de sistema que el chat del editor); aquí no se inventa ningún prompt nuevo.
import type { ChatThread, ProviderInfo } from "../../core/agents/chat.ts";
import { type AgentSettings, CAPABILITIES, parseSettings } from "../../core/agents/settings.ts";
import type { CliOptions, CliProviderChoice } from "./args.ts";
import { CliError } from "./errors.ts";

/** Orden por defecto: el primer CLI instalado. `api` solo si se pide (necesita perfiles y, en remoto, clave). */
const AUTO_ORDER: readonly CliProviderChoice[] = ["claude", "codex"];
export const DEFAULT_EFFORT = "medium";

export interface AgentChoice {
  provider: CliProviderChoice;
  settings: AgentSettings;
}

export function chooseAgent(providers: readonly ProviderInfo[], options: Pick<CliOptions, "provider" | "model" | "effort" | "budgetUsd">): AgentChoice {
  const info = (id: CliProviderChoice) => providers.find((p) => p.id === id);
  let provider: CliProviderChoice;
  if (options.provider === undefined) {
    const found = AUTO_ORDER.find((id) => info(id)?.available);
    if (!found) {
      throw new CliError("provider", "no hay ningún agente disponible: instala Claude Code (claude) o Codex (codex) y su sesión, o usa --provider api con un perfil configurado");
    }
    provider = found;
  } else {
    provider = options.provider;
    const p = info(provider);
    if (!p?.available) {
      throw new CliError(
        "provider",
        provider === "api" ? "no hay proveedores por API en este runtime" : `${p?.label ?? provider} no está instalado (no se encontró "${provider}" en el PATH)`,
      );
    }
  }

  const model = options.model;
  if (provider === "api") {
    const profiles = info("api")?.models ?? [];
    if (!profiles.length) throw new CliError("provider", "no hay perfiles de proveedores por API: créalos en el editor (Configurar proveedores…) o pasa --providers-file");
    if (model) {
      const profile = profiles.find((m) => m.id === model);
      if (!profile) throw new CliError("provider", `no existe el perfil "${model}"`);
      if (profile.needsKey) throw new CliError("provider", `el perfil "${model}" no tiene clave`);
    } else if (!profiles.some((m) => !m.needsKey)) {
      throw new CliError("provider", "ningún perfil por API tiene clave");
    }
  }
  const raw = {
    model: model ?? CAPABILITIES[provider].defaultModel,
    effort: provider === "api" ? null : (options.effort ?? DEFAULT_EFFORT),
    plan: false,
    permissions: { level: "design", export: false, remoteImages: false },
    ...(options.budgetUsd !== undefined && provider === "claude" ? { budgetUsd: options.budgetUsd } : {}),
  };
  let settings: AgentSettings;
  try {
    settings = parseSettings(provider, raw);
  } catch (e) {
    throw new CliError("usage", `ajustes del agente no válidos: ${e instanceof Error ? e.message : String(e)}`);
  }
  return { provider, settings };
}

/** Mensaje `agent:send` campo a campo: Diseñador, sin crítica, sin plan, sin la selección. */
export function sendMessage(ref: string, choice: AgentChoice, prompt: string): Record<string, unknown> {
  return {
    type: "agent:send",
    ref,
    provider: choice.provider,
    model: choice.settings.model,
    settings: choice.settings,
    prompt,
    role: "designer",
    review: 0,
    withSelection: false,
    agentNames: ["CLI"],
  };
}

export type AgentOutcome = { state: "running" } | { state: "done" } | { state: "error"; message: string };

/**
 * ¿Terminó el encargo? Solo cuenta un `idle`/`error` posterior a haberlo visto trabajar (el hilo nace `idle`), y sin
 * cola pendiente ni plan esperando.
 */
export function agentOutcome(thread: ChatThread | undefined, seenRunning: boolean): AgentOutcome {
  if (!thread || thread.status === "running" || !seenRunning) return { state: "running" };
  if (thread.queue?.length) return { state: "running" };
  if (thread.status === "error") return { state: "error", message: lastText(thread, "error") ?? "el agente terminó con error" };
  const last = thread.items.at(-1);
  if (last?.kind === "error") return { state: "error", message: last.text.slice(0, 600) };
  if (last?.kind === "status" && last.text === "Detenido") return { state: "error", message: "el agente se detuvo" };
  return { state: "done" };
}

export function lastText(thread: ChatThread, kind: "assistant" | "error"): string | null {
  for (let i = thread.items.length - 1; i >= 0; i--) {
    const item = thread.items[i]!;
    if (item.kind === kind && item.text.trim()) return item.text.slice(0, 4000);
  }
  return null;
}

/** Herramientas que usó el agente (nombre y si devolvió un resultado favorable), para el resultado. */
export function toolsUsed(thread: ChatThread): { tool: string; ok: boolean }[] {
  return thread.items.filter((i) => i.kind === "tool" && i.tool).map((i) => ({ tool: String(i.tool), ok: i.status === "done" })).slice(-100);
}
