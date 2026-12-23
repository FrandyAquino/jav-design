import type { AgentRole, ChatAttachment, ChatThread } from "../../core/agents/chat.ts";
import { CRITIQUE_FORMAT, FINDINGS_RENDER_MAX, judgeCritique, lowScores, MIN_SCORE, renderFindings, stripCritiqueBlock } from "../../core/agents/critique.ts";
import { attachmentsBlock, contextBlock, CRITIC_SCOPE, criticAttachments, criticSkillNote, roleLabel, type AgentContext } from "./prompts.ts";
import { capText, finalAssistant, finalAssistantItems, lastAssistant, push } from "./transcript.ts";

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
  /** Hallazgos de la ronda anterior (listado compacto): desde la ronda 2 el Crítico dice cuáles quedan resueltos. */
  previous?: string;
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
    plan.round >= 2 && plan.previous ? previousRoundBlock(plan.previous) : "",
    "Verifica antes de opinar: jav_screenshot del frame raíz que contiene cada capa que tocó (por su id, scale 2), jav_get_nodes para medidas reales, jav_audit_design sobre esos frames raíz (no solo las capas tocadas) y jav_get_text_fit donde haya texto denso.",
    CRITIC_SCOPE,
    "Critica jerarquía, alineación, espaciado, tipografía, contraste, consistencia, estados y copy con valores medidos.",
    "Primero la lista numerada `[alta|media|baja] id-del-nodo — problema — arreglo`. Después un único bloque json con la rúbrica (la única excepción a no pegar JSON), notas enteras 0–10:",
    CRITIQUE_FORMAT,
    // Respaldo: si el bloque no se puede leer, el servidor decide con esta línea.
    "Última línea exacta, después del bloque: VEREDICTO: APROBADO o VEREDICTO: CAMBIOS (la misma que verdict).",
    `El servidor aprueba solo sin hallazgos alta ni media y con todas las notas ≥ ${MIN_SCORE}; tu verdict es orientativo.`,
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Antes/después (ronda ≥ 2): los hallazgos de la ronda anterior para que el Crítico diga cuáles quedaron resueltos.
 * `resolved` es un campo opcional del bloque json (el servidor no lo exige ni decide con él).
 */
export function previousRoundBlock(previous: string): string {
  return [
    "Hallazgos de tu ronda anterior (el diseñador ya intentó corregirlos):",
    capText(previous, FINDINGS_RENDER_MAX),
    "Compara el estado actual con esa lista: para cada hallazgo anterior escribe una línea `#n resuelto|sin resolver — motivo medido` antes de los hallazgos nuevos.",
    'En el bloque json añade "resolved": [números de los hallazgos anteriores ya resueltos]. Lo que siga sin resolver vuelve a ir en findings.',
  ].join("\n");
}

/** Turno de corrección: recibe el listado compacto de hallazgos (o la crítica en bruto, acotada, si no trajo json). */
export function fixTurnPrompt(critique: string): string {
  return [
    "El Crítico revisó tu trabajo y encontró esto:",
    capText(critique, FINDINGS_RENDER_MAX),
    "Corrige los problemas de severidad alta y media (y las bajas si son rápidas). Repite jav_screenshot y jav_audit_design de las raíces afectadas después de corregir; informa si falta evidencia vigente.",
    "Si discrepas de algún punto, explica por qué en una línea. Termina con un resumen corto y los ids que cambiaste.",
  ].join("\n\n");
}

export function approvedPlanPrompt(note: string): string {
  return [
    "El usuario aprobó tu plan" + (note ? ` con este comentario: «${note}»` : "") + ".",
    "Ejecútalo ahora con jav_batch_design según el flujo: puedes agrupar secciones compatibles de una raíz con brief resuelto dentro de los límites atómicos. Captura secciones si necesitas detalle; antes de entregar, captura y audita las raíces modificadas. Termina con un resumen corto.",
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
    if (thread.deliveryVerification?.status === "not-required") {
      thread.reviewLeft = undefined;
      return { kind: "end" };
    }
    if (plan.round >= plan.rounds) {
      thread.reviewLeft = undefined;
      return { kind: "end" };
    }
    plan.round++;
    thread.reviewLeft = plan.rounds - plan.round + 1;
    push(thread, { kind: "status", text: `Revisión · ronda ${plan.round} de ${plan.rounds}`, role: "critic" });
    const attachments = plan.round === 1 ? criticAttachments(plan.attachments) : undefined;
    return { kind: "critic", summary: finalAssistant(thread, plan.designer), ...(attachments ? { attachments } : {}) };
  }
  if (role !== "critic") return { kind: "none" };
  // Solo el mensaje final del Crítico puede traer el bloque que decide; un borrador en la narración no cuenta
  // (aunque sus marcas [alta]/[media] sí impiden aprobar).
  const raw = lastAssistant(thread, "critic");
  const verdict = judgeCritique(finalAssistant(thread, "critic", Number.POSITIVE_INFINITY), raw);
  if (verdict.kind === "structured") hideCritiqueBlock(thread, renderFindings(verdict.critique));
  else {
    const why = verdict.reason === "invalid" ? "no trajo un bloque json válido" : "no trajo el bloque json";
    push(thread, { kind: "status", text: `La crítica ${why}; se usa el veredicto en texto`, role: "critic" });
  }
  if (thread.deliveryVerification?.status !== "verified") {
    push(thread, { kind: "status", text: `Revisión sin certificar: ${thread.deliveryVerification?.reason ?? "no hay evidencia de captura y auditoría actuales"}. No se inicia otra corrección automáticamente.`, role: "critic" });
    thread.reviewLeft = undefined;
    return { kind: "end" };
  }
  if (verdict.approved) {
    push(thread, { kind: "status", text: "El Crítico aprobó el diseño", role: "critic" });
    thread.reviewLeft = undefined;
    return { kind: "end" };
  }
  if (verdict.kind === "structured") {
    const low = lowScores(verdict.critique);
    if (low) push(thread, { kind: "status", text: `Notas bajas: ${low}`, role: "critic" });
  }
  push(thread, { kind: "status", text: `Corrección · ronda ${plan.round} de ${plan.rounds}`, role: plan.designer });
  const critique = verdict.kind === "structured" ? renderFindings(verdict.critique) : capText(raw, FINDINGS_RENDER_MAX);
  plan.previous = critique;
  return { kind: "fix", critique };
}

/**
 * El bloque json es para el servidor: sale del mensaje visible del Crítico (como «PLAN LISTO»). Si el mensaje era
 * solo el bloque, queda el listado compacto de hallazgos.
 */
function hideCritiqueBlock(thread: ChatThread, rendered: string) {
  const parts = finalAssistantItems(thread, "critic");
  const item = parts.at(-1);
  if (!item) return;
  const raw = parts.map(part => part.text).join("\n\n");
  const visible = stripCritiqueBlock(raw);
  if (visible === raw) return;
  item.text = visible || rendered;
  const consolidated = new Set(parts.slice(0, -1));
  thread.items = thread.items.filter(part => !consolidated.has(part));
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
