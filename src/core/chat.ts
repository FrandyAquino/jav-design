/** Conversaciones con agentes lanzados desde el editor (compartido por servidor y editor). */

export type AgentProvider = "claude" | "codex";

export interface ChatItem {
  id: number;
  kind: "user" | "assistant" | "tool" | "error" | "status";
  text: string;
  /** Herramienta sin prefijo MCP (`jav_batch_design`, `Bash`…). */
  tool?: string;
  status?: "running" | "done" | "error";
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
  sessionId?: string;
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
  models: { id: string; label: string }[];
}

export const PROVIDERS: Omit<ProviderInfo, "available">[] = [
  {
    id: "claude",
    label: "Claude Code",
    agentName: "Claude",
    models: [
      { id: "sonnet", label: "Sonnet" },
      { id: "opus", label: "Opus" },
      { id: "haiku", label: "Haiku" },
    ],
  },
  {
    id: "codex",
    label: "Codex",
    agentName: "Codex",
    models: [
      { id: "", label: "Predeterminado" },
      { id: "gpt-6.1-sol", label: "GPT-6.1 Sol" },
      { id: "gpt-6-luna", label: "GPT-6 Luna" },
    ],
  },
];
