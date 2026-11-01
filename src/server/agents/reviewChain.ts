import type { AgentRole, ChatAttachment, ChatThread } from "../../core/agents/chat.ts";
import { attachmentsBlock, contextBlock, criticAttachments, criticSkillNote, roleLabel, VERDICT_OK, type AgentContext } from "./prompts.ts";
import { lastAssistant, push } from "./transcript.ts";

// Crítica automática del chat: el plan de rondas (diseñador → Crítico → diseñador…), qué paso toca tras cada turno
// (`reviewStep`) y los textos de cada turno de la cadena. Lanzar el turno es cosa del runner (`advance`), que es
// dueño de los procesos.

/** Encargo a un diseñador con crítica automática. */
export interface ReviewPlan {
  designer: AgentRole;
  task: string;
  rounds: number;
  round: number;
  /** Adjuntos del encargo: van al primer turno del Crítico (sin la captura automática de la selección). */
  attachments?: ChatAttachment[];
  /** Skill del encargo: el Crítico solo recibe su nombre (`criticSkillNote`), nunca el cuerpo. */
  skill?: string;
}

/** Plan de rondas de un encargo (`undefined` si no lleva crítica). */
export function reviewPlan(designer: AgentRole, task: string, rounds: number, attachments: readonly ChatAttachment[], skill?: string): ReviewPlan | undefined {
  if (rounds <= 0) return undefined;
  return { designer, task, rounds, round: 0, ...(attachments.length ? { attachments: [...attachments] } : {}), ...(skill ? { skill } : {}) };
}

/** Turno del Crítico: contexto, adjuntos de la primera ronda, encargo, nombre de la skill (nunca el cuerpo) y resumen. */
export function criticTurnPrompt(ctx: AgentContext, plan: ReviewPlan, summary: string, attachments: readonly ChatAttachment[] | undefined): string {
  return [
    contextBlock(ctx),
    attachmentsBlock(attachments),
    `Revisa el trabajo del ${roleLabel(plan.designer)}.`,
    `Encargo del usuario: «${plan.task}»`,
    criticSkillNote(plan.skill),
    summary ? `Resumen del diseñador: «${summary}»` : "",
    attachments?.length ? "Compara también con las imágenes de referencia que adjuntó el usuario." : "",
    "Haz jav_screenshot de los frames que tocó y critica todo lo que veas: jerarquía, alineación, espaciado, tipografía, contraste, consistencia, estados y copy.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Turno de corrección del diseñador con la crítica recibida. */
export function fixTurnPrompt(critique: string): string {
  return [
    "El Crítico revisó tu trabajo y encontró esto:",
    critique,
    "Corrige los problemas de severidad alta y media (y las bajas si son rápidas). Verifica con jav_screenshot.",
    "Si discrepas de algún punto, explica por qué en una línea. Termina con un resumen corto y los ids que cambiaste.",
  ].join("\n\n");
}

/** Turno que ejecuta un plan aprobado. */
export function approvedPlanPrompt(note: string): string {
  return [
    "El usuario aprobó tu plan" + (note ? ` con este comentario: «${note}»` : "") + ".",
    "Ejecútalo ahora por secciones con jav_batch_design y verifica cada sección con jav_screenshot. Termina con un resumen corto.",
  ].join(" ");
}

/** Siguiente paso de la cadena tras un turno exitoso de `role`. `end`: el plan se acaba (aprobado o sin rondas). */
export type ReviewStep =
  | { kind: "none" }
  | { kind: "end" }
  | { kind: "critic"; summary: string; attachments?: ChatAttachment[] }
  | { kind: "fix"; critique: string };

/**
 * Avanza el plan (ronda, `reviewLeft`, línea de estado en el hilo) y dice qué turno lanzar. Primera ronda: el
 * Crítico recibe también las imágenes del encargo (luego quedan en su sesión), nunca la captura automática de la
 * selección (estado de antes del turno).
 */
export function reviewStep(thread: ChatThread, plan: ReviewPlan, role: AgentRole): ReviewStep {
  if (role === plan.designer) {
    if (plan.round >= plan.rounds) {
      thread.reviewLeft = undefined;
      return { kind: "end" };
    }
    plan.round++;
    thread.reviewLeft = plan.rounds - plan.round + 1;
    push(thread, { kind: "status", text: `Revisión · ronda ${plan.round} de ${plan.rounds}`, role: "critic" });
    const attachments = plan.round === 1 ? criticAttachments(plan.attachments) : undefined;
    return { kind: "critic", summary: lastAssistant(thread, plan.designer), ...(attachments ? { attachments } : {}) };
  }
  if (role !== "critic") return { kind: "none" };
  const critique = lastAssistant(thread, "critic");
  if (VERDICT_OK.test(critique)) {
    push(thread, { kind: "status", text: "El Crítico aprobó el diseño", role: "critic" });
    thread.reviewLeft = undefined;
    return { kind: "end" };
  }
  push(thread, { kind: "status", text: `Corrección · ronda ${plan.round} de ${plan.rounds}`, role: plan.designer });
  return { kind: "fix", critique };
}

/** Un turno de plan terminó: queda listo para aprobar y la marca «PLAN LISTO» (para el servidor) sale del chat. */
export function markPlanReady(thread: ChatThread, role: AgentRole) {
  if (!thread.pendingPlan) return;
  thread.pendingPlan.ready = true;
  for (const item of thread.items) {
    if (item.kind === "assistant" && item.role === role) item.text = item.text.replace(/\n*\s*PLAN LISTO\s*$/i, "").trimEnd();
  }
  push(thread, { kind: "status", text: "Plan listo · apruébalo para ejecutarlo o descártalo", role });
}
