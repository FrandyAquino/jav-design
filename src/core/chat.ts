/** Conversaciones con agentes lanzados desde el editor (compartido por servidor y editor). */
import type { AgentSettings } from "./agentSettings.ts";

export type AgentProvider = "claude" | "codex";

/**
 * Rol con que trabaja el agente. El Diseñador construye de punta a punta (UI + UX); el Crítico solo lee
 * y revisa. `ui` y `ux` son los diseñadores especializados de antes: se conservan para leer hilos antiguos.
 */
export type AgentRole = "designer" | "critic" | "ui" | "ux";

export interface RoleInfo {
  id: AgentRole;
  label: string;
  description: string;
  /** Ya no se ofrece al elegir; solo existe para mostrar conversaciones anteriores. */
  legacy?: boolean;
}

export const ROLES: RoleInfo[] = [
  { id: "designer", label: "Diseñador", description: "Diseña de punta a punta: estructura, flujo, visual y copy" },
  { id: "critic", label: "Crítico", description: "Solo revisa con capturas y señala cada problema; no edita" },
  { id: "ui", label: "Diseñador UI", description: "Jerarquía visual, tipografía, color, espaciado y detalle", legacy: true },
  { id: "ux", label: "Diseñador UX", description: "Flujos, estructura, estados, copy y accesibilidad", legacy: true },
];

/** Modos que se ofrecen en el chat. */
export const PICKABLE_ROLES = ROLES.filter((r) => !r.legacy);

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
  /** Ajustes con que se envió el último mensaje (modelo, esfuerzo, plan, permisos…). */
  settings?: AgentSettings;
  /** Plan propuesto (modo "planificar primero"): ready = terminado, esperando aprobación. */
  pendingPlan?: { role: AgentRole; task: string; rounds: number; ready: boolean };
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
      { id: "", label: "Codex por defecto", hint: "Tu modelo de Codex" },
      { id: "gpt-6.1-sol", label: "GPT-6.1 Sol", hint: "Equilibrado" },
      { id: "gpt-6-luna", label: "GPT-6 Luna", hint: "Rápido y económico" },
    ],
  },
];

/** Etiquetas en español de las herramientas de Jav (sin el prefijo MCP). */
export const TOOL_LABELS: Record<string, string> = {
  jav_get_state: "Leyendo el estado",
  jav_get_guidelines: "Guías",
  jav_batch_design: "Diseñando",
  jav_get_nodes: "Midiendo nodos",
  jav_search_nodes: "Buscando",
  jav_get_variables: "Variables",
  jav_set_variables: "Ajustando variables",
  jav_screenshot: "Captura",
  jav_find_space: "Buscando espacio",
  jav_export_react: "Exportando React",
  jav_export_html: "Exportando HTML",
  jav_list_kits: "Kits",
  jav_import_kit: "Importando kit",
  jav_undo: "Deshaciendo",
  jav_list_documents: "Documentos",
  jav_open_document: "Abriendo documento",
  jav_create_document: "Creando documento",
};

/** Etiqueta en español; nunca devuelve un nombre jav_* crudo. */
export function toolLabel(tool: string | undefined): string {
  if (!tool) return "Paso";
  if (Object.hasOwn(TOOL_LABELS, tool)) return TOOL_LABELS[tool];
  return tool.startsWith("jav_") ? "Paso de Jav" : tool;
}

/**
 * Quita "(jav_x)" y "(`jav_x`)" (consumiendo el espacio previo) y sustituye "jav_x" / "`jav_x`" sueltos por «Etiqueta».
 * No toca los bloques ``` (tampoco uno aún sin cerrar, como durante el streaming) ni colapsa espacios en el resto.
 */
export function humanizeToolNames(text: string): string {
  return text
    .split(/(```[\s\S]*?(?:```|$))/)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            .replace(/[ \t]*\(\s*`?\bjav_\w+`?\s*\)/g, "")
            .replace(/`?\b(jav_\w+)`?/g, (_, name: string) => `«${toolLabel(name)}»`),
    )
    .join("");
}
