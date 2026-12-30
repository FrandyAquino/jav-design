import { ROLES, type AgentRole, type ChatThread } from "../../../core/agents/chat.ts";

/** Clases por rol. Escritas completas para que Tailwind las genere. */
export const ROLE_STYLE: Record<AgentRole, { dot: string; text: string; border: string; soft: string; rail: string }> = {
  designer: { dot: "bg-role-ui", text: "text-role-ui", border: "border-role-ui/40", soft: "bg-role-ui/10", rail: "border-role-ui/30" },
  ui: { dot: "bg-role-ui", text: "text-role-ui", border: "border-role-ui/40", soft: "bg-role-ui/10", rail: "border-role-ui/30" },
  ux: { dot: "bg-role-ux", text: "text-role-ux", border: "border-role-ux/40", soft: "bg-role-ux/10", rail: "border-role-ux/30" },
  critic: { dot: "bg-role-critic", text: "text-role-critic", border: "border-role-critic/40", soft: "bg-role-critic/10", rail: "border-role-critic/30" },
};

export const ROLE_DOT: Record<AgentRole, string> = { designer: "bg-role-ui", ui: "bg-role-ui", ux: "bg-role-ux", critic: "bg-role-critic" };
export const ROLE_TONE: Record<AgentRole, string> = { designer: "bg-role-ui/15 text-role-ui", ui: "bg-role-ui/15 text-role-ui", ux: "bg-role-ux/15 text-role-ux", critic: "bg-role-critic/15 text-role-critic" };

/** Rol que está trabajando ahora en alguna conversación (única fuente de "trabajando"). */
export function runningRole(threads: Record<string, ChatThread>): AgentRole | null {
  const t = Object.values(threads).find((x) => x.status === "running");
  return t ? (t.items.at(-1)?.role ?? "designer") : null;
}

export const SUGGESTIONS: Record<AgentRole, string[]> = {
  designer: [
    "Diseña una pantalla de login móvil con el estilo Jav",
    "Diseña una landing de producto con hero, precios y preguntas frecuentes",
    "Añade a la selección sus estados vacío, carga y error",
  ],
  ui: ["Diseña una pantalla de login móvil con el estilo Jav", "Diseña una landing de producto con hero, precios y preguntas frecuentes"],
  ux: ["Diseña un onboarding de 3 pasos para una app de finanzas", "Añade a la selección sus estados vacío, carga y error"],
  critic: ["Critica la pantalla seleccionada", "Revisa todo el documento y lista los problemas"],
};

/** Rol con el que se muestra un hilo: el Coordinador es de solo lectura como el Crítico, pero no critica. */
export function roleLabelIn(role: AgentRole, thread: Pick<ChatThread, "judge"> | undefined): string {
  return role === "critic" && thread?.judge?.lead ? "Coordinador" : roleInfo(role).label;
}
/** Tono con el que se pinta: el Coordinador no lleva el color de la crítica. */
export const roleStyleIn = (role: AgentRole, thread: Pick<ChatThread, "judge"> | undefined) =>
  ROLE_STYLE[role === "critic" && thread?.judge?.lead ? "ux" : role];

export const roleInfo = (id: AgentRole) => ROLES.find((r) => r.id === id)!;
/** Abreviatura del rol en la píldora cuando el compositor es estrecho. */
export const ROLE_SHORT: Record<AgentRole, string> = { designer: "Diseñar", ui: "UI", ux: "UX", critic: "Revisar" };
/** Cómo se presenta cada modo en el selector. */
export const MODE_LABEL: Partial<Record<AgentRole, { label: string; hint: string }>> = {
  designer: { label: "Diseñar", hint: "Construye de punta a punta: flujo, estructura, visual y copy" },
  critic: { label: "Solo revisar", hint: "El Crítico revisa con capturas y no edita nada" },
};
