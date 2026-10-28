/** Conversaciones con agentes lanzados desde el editor (compartido por servidor y editor). */

export type AgentProvider = "claude" | "codex";

/** Rol con que trabaja el agente. El Crítico solo lee y revisa; los diseñadores construyen. */
export type AgentRole = "ui" | "ux" | "critic";

export interface RoleInfo {
  id: AgentRole;
  label: string;
  description: string;
}

export const ROLES: RoleInfo[] = [
  { id: "ui", label: "Diseñador UI", description: "Jerarquía visual, tipografía, color, espaciado y detalle" },
  { id: "ux", label: "Diseñador UX", description: "Flujos, estructura, estados, copy y accesibilidad" },
  { id: "critic", label: "Crítico", description: "Revisa con capturas y señala cada problema; no edita" },
];

/** Título corto de una conversación a partir del primer mensaje. */
export function threadTitle(prompt: string): string {
  const clean = prompt
    .replace(/\([^)]*\)/g, " ")
    .replace(/`?\bjav_\w+`?/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const words = clean.split(" ");
  const short = words.slice(0, 8).join(" ").replace(/[,.;:]+$/, "");
  return words.length > 8 ? `${short}…` : short || "Conversación";
}

/** Rondas de crítica automática tras cada encargo a un diseñador. */
export const MAX_REVIEW_ROUNDS = 3;

export interface ChatItem {
  id: number;
  kind: "user" | "assistant" | "tool" | "error" | "status";
  text: string;
  /** Herramienta sin prefijo MCP (`jav_batch_design`, `Bash`…). */
  tool?: string;
  status?: "running" | "done" | "error";
  /** Rol que produjo el mensaje (o al que se dirigió, en mensajes del usuario). */
  role?: AgentRole;
  /** Id de la llamada en el stream del proveedor, para cerrar la herramienta. */
  ref?: string;
  at: string;
}

export interface ChatThread {
  id: string;
  provider: AgentProvider;
  model: string;
  title: string;
  status: "idle" | "running" | "error";
  items: ChatItem[];
  /** Sesión del proveedor por rol, para reanudar cada conversación por separado. */
  sessions: Partial<Record<AgentRole, string>>;
  /** Rondas de crítica pendientes del encargo en curso. */
  reviewLeft?: number;
  costUsd?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderInfo {
  id: AgentProvider;
  label: string;
  /** Nombre con que el agente aparece en el canvas y en la actividad. */
  agentName: string;
  available: boolean;
  models: { id: string; label: string; hint: string }[];
}

export const PROVIDERS: Omit<ProviderInfo, "available">[] = [
  {
    id: "claude",
    label: "Claude Code",
    agentName: "Claude",
    models: [
      { id: "sonnet", label: "Sonnet", hint: "Equilibrado" },
      { id: "opus", label: "Opus", hint: "Máxima calidad, más lento" },
      { id: "haiku", label: "Haiku", hint: "Rápido y económico" },
    ],
  },
  {
    id: "codex",
    label: "Codex",
    agentName: "Codex",
    models: [
      { id: "", label: "Codex por defecto", hint: "El modelo de tu config de Codex" },
      { id: "gpt-6.1-sol", label: "GPT-6.1 Sol", hint: "Equilibrado" },
      { id: "gpt-6-luna", label: "GPT-6 Luna", hint: "Rápido y económico" },
    ],
  },
];
