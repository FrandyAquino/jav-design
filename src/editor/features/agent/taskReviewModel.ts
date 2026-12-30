import type { ChatThread, CheckpointInfo } from "../../../core/agents/chat.ts";
import { MAX_DELIVERY_ROOTS } from "../../../core/agents/deliveryVerification.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument } from "../../../core/model/types.ts";

/**
 * U5 · «Revisar cambios»: lógica pura de la tarjeta de revisión de un encargo. Las raíces vienen de commits
 * confirmados (proyección del punto de control), nunca del texto del agente. La evidencia del hilo solo se atribuye
 * al encargo si coincide exactamente en documento y raíces y el encargo sigue vigente. `TaskReview.tsx` solo pinta.
 */

export interface ReviewRoot {
  id: string;
  name: string;
  /** `unknown`: el documento del encargo no está abierto; no se puede comprobar si sigue existiendo. */
  state: "present" | "missing" | "removed" | "unknown";
  pageId?: string;
}

export type ReviewEvidence =
  | { kind: "current"; text: string }
  | { kind: "missing"; text: string }
  /** Captura y auditoría completas de cada raíz, pero la auditoría encontró incidencias estáticas. */
  | { kind: "findings"; text: string }
  | { kind: "stale"; text: string }
  | { kind: "none"; text: string };

export interface TaskReviewModel {
  roots: ReviewRoot[];
  truncated: boolean;
  /** Motivo por el que la tarjeta es histórica (ya no describe el documento actual), o null si sigue vigente. */
  historical: string | null;
  evidence: ReviewEvidence;
  interference: string | null;
  notice: string | null;
  canSelect: boolean;
  canAccept: boolean;
}

export interface ReviewContext {
  doc: JavDocument | null;
  /** Documento abierto ahora en el editor. */
  docId: string;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** La aceptación es local del editor (la persona en esta ventana): nunca se envía al servidor ni la escribe un agente. */
export const acceptanceKey = (threadId: string, cp: Pick<CheckpointInfo, "id" | "docId">) => `jav.taskReview.v1:${threadId}:${cp.docId}:${cp.id}`;

function historicalReason(thread: ChatThread, cp: CheckpointInfo): string | null {
  const review = cp.review;
  if (cp.state === "reverted") return "Ya deshiciste este encargo; la tarjeta muestra lo que hizo entonces.";
  if (!review) return "El servidor no envía el detalle de este encargo; abre el historial para compararlo.";
  if (review.restored) return "Encargo recuperado al reiniciar: sin raíces ni comprobaciones vigentes. No se relanza nada.";
  if (review.laterCommits > 0) return "El documento cambió después de este encargo; esta revisión ya no describe el estado actual.";
  return null;
}

function isNewest(thread: ChatThread, cp: CheckpointInfo): boolean {
  const newest = Math.max(...(thread.checkpoints ?? []).map((c) => c.itemId));
  return cp.itemId === newest;
}

function evidenceOf(thread: ChatThread, cp: CheckpointInfo, historical: string | null): ReviewEvidence {
  const none = (text: string): ReviewEvidence => ({ kind: "none", text });
  const v = thread.deliveryVerification;
  if (historical) return none("Sin comprobaciones vigentes para este estado.");
  if (thread.status !== "idle" || cp.state !== "ready") return none(thread.status === "error" ? "El encargo terminó con error: no hay entrega comprobada." : "Las comprobaciones se calculan al terminar el encargo.");
  if (!v || v.status === "not-required" || !isNewest(thread, cp)) return none("No hay capturas ni auditorías de este encargo.");
  const applied = new Set((cp.review?.roots ?? []).filter((r) => !r.removed).map((r) => r.id));
  const checked = v.roots.filter((r) => !r.removed);
  // Cada raíz aplicada debe estar comprobada. Raíces comprobadas de más solo se admiten si el encargo tiene cambios
  // globales (variables, temas, páginas, componentes) que las afectan; nunca se inventan como «cambiadas».
  const sameDocOnly = checked.every((r) => r.docId === cp.docId);
  const covered = [...applied].every((id) => checked.some((r) => r.rootId === id));
  const extra = checked.filter((r) => !applied.has(r.rootId)).length;
  // Alcance parcial: marca explícita del servidor o, en evidencia antigua sin ella, lista en el tope sin `verified`.
  if (sameDocOnly && (v.scopeIncomplete === true || (v.roots.length >= MAX_DELIVERY_ROOTS && v.status !== "verified"))) {
    return { kind: "missing", text: `La entrega supera el límite de raíces verificables: solo se comprobaron ${checked.length}; no está completa.` };
  }
  if (!sameDocOnly || !covered || !checked.length || (extra > 0 && !cp.review?.global)) return none("Las comprobaciones del hilo no corresponden exactamente a este encargo.");
  if (v.status === "stale") return { kind: "stale", text: "La captura o auditoría quedó desactualizada por un cambio posterior." };
  const captured = checked.filter((r) => r.captured).length;
  const audited = checked.filter((r) => r.audited).length;
  const counts = `Capturas: ${captured} de ${checked.length} · Auditorías: ${audited} de ${checked.length}`;
  const scope = extra > 0 ? ` (incluye ${plural(extra, "raíz afectada", "raíces afectadas")} por cambios globales)` : "";
  if (v.status === "verified") return { kind: "current", text: `Captura y auditoría actuales de cada raíz${scope}. ${counts}` };
  if (captured === checked.length && audited === checked.length && v.hasObjectiveDefects) return { kind: "findings", text: `Comprobaciones completas con incidencias estáticas en la auditoría${scope}. ${counts}` };
  return { kind: "missing", text: `Faltan comprobaciones${scope}. ${counts}` };
}

function interferenceOf(cp: CheckpointInfo): string | null {
  const e = cp.review?.laterEdits;
  if (!e) return null;
  const parts = [
    e.you ? `${plural(e.you, "unidad", "unidades")} con firma «Tú»` : "",
    e.sameAgent ? `${plural(e.sameAgent, "unidad", "unidades")} del mismo agente en otro encargo` : "",
    e.other ? `${plural(e.other, "unidad", "unidades")} de otra firma` : "",
  ].filter(Boolean);
  return parts.length ? `Cambiadas después: ${parts.join(" · ")}. Deshacer las respeta.` : null;
}

/** «Cambios globales: 2 variables · 1 componente»: recuentos sin inventar qué raíces afectan. */
export function globalText(cp: CheckpointInfo): string | null {
  const g = cp.review?.global;
  if (!g) return null;
  const parts = [
    g.variables ? plural(g.variables, "variable o guía", "variables o guías") : "",
    g.themes ? plural(g.themes, "eje de tema", "ejes de tema") : "",
    g.pages ? plural(g.pages, "página", "páginas") : "",
    g.components ? plural(g.components, "componente reutilizable", "componentes reutilizables") : "",
  ].filter(Boolean);
  return `Cambios globales: ${parts.join(" · ")}. Pueden afectar a raíces que no aparecen en la lista.`;
}

export function reviewModel(thread: ChatThread, cp: CheckpointInfo, ctx: ReviewContext): TaskReviewModel {
  const historical = historicalReason(thread, cp);
  const sameDoc = ctx.docId === cp.docId && ctx.doc !== null;
  const roots: ReviewRoot[] = (cp.review?.restored ? [] : cp.review?.roots ?? []).map((r) => {
    if (r.removed) return { id: r.id, name: r.id, state: "removed" };
    const at = sameDoc ? locate(ctx.doc!, r.id) : null;
    if (at && !at.parent) return { id: r.id, name: at.node.name || r.id, state: "present", pageId: at.page.id };
    return { id: r.id, name: r.id, state: sameDoc ? "missing" : "unknown" };
  });
  const open = thread.status === "running" || cp.state === "open";
  return {
    roots,
    truncated: !!cp.review?.rootsTruncated || !!cp.tooBig,
    historical,
    evidence: evidenceOf(thread, cp, historical),
    interference: interferenceOf(cp),
    notice: thread.status === "error" ? "El encargo terminó con error; revisa solo lo que llegó a aplicarse." : open ? "El encargo sigue abierto." : null,
    canSelect: sameDoc,
    canAccept: !historical && !open,
  };
}

/**
 * Estado de la aceptación local frente al encargo actual. Una aceptación guardada deja de valer en cuanto la tarjeta
 * es histórica (el documento cambió, se deshizo o se reinició): se muestra como anulada y solo se puede retirar.
 */
export type AcceptanceView = "none" | "accepted" | "invalidated";
export function acceptanceView(stored: string | null, freshness: string, m: Pick<TaskReviewModel, "historical" | "canAccept">): AcceptanceView {
  if (!stored) return "none";
  // La aceptación guarda la clave del resumen que se aceptó: cualquier commit posterior (o un valor antiguo) la anula.
  return m.historical || stored !== freshness ? "invalidated" : "accepted";
}

/**
 * Lo que ofrece hoy la comparación. No existe una instantánea previa por encargo (crearla sería almacenamiento nuevo):
 * el botón abre el historial de versiones guardadas del documento y lo dice, sin prometer un antes/después del encargo.
 */
export const COMPARISON_NOTE = "No hay comparación antes/después de este encargo: el historial compara versiones guardadas del documento.";

/**
 * Identidad de frescura del resumen de un encargo. Incluye la revisión sincronizada del documento del encargo cuando
 * está abierto: cualquier commit (también del mismo agente o de filas distintas con recuentos iguales) cambia la
 * clave. Con otro documento abierto quedan el estado del punto y la interferencia que difunde el servidor.
 */
export function reviewFreshnessKey(thread: Pick<ChatThread, "id" | "status">, cp: CheckpointInfo, ctx: { docId: string; revision: number | null }): string {
  const r = cp.review;
  return JSON.stringify([
    thread.id, thread.status, cp.id, cp.docId, cp.state, cp.changed, cp.tooBig ?? false,
    r ? [r.laterCommits > 0, r.laterEdits, r.restored ?? false, r.rootsTruncated ?? false, r.global ?? null] : null,
    ctx.docId === cp.docId ? ctx.revision : null,
  ]);
}

/**
 * Una sola petición en vuelo y solo la última clave cuenta: las claves que llegan mientras tanto se funden en una
 * petición al terminar, y una respuesta de una clave ya superada se descarta.
 */
export function createLatestGate<T>(run: (key: string) => Promise<T>, apply: (key: string, value: T) => void, fail: (key: string, error: unknown) => void) {
  let wanted: string | null = null;
  let inFlight: string | null = null;
  let settled: string | null = null;
  let disposed = false;
  const pump = () => {
    if (disposed || inFlight !== null || wanted === null || wanted === settled) return;
    const key = wanted;
    inFlight = key;
    run(key).then(
      (value) => { inFlight = null; if (!disposed && key === wanted) { settled = key; apply(key, value); } pump(); },
      (error: unknown) => { inFlight = null; if (!disposed && key === wanted) { settled = key; fail(key, error); } pump(); },
    );
  };
  return {
    request(key: string) { wanted = key; pump(); },
    /** Reintento explícito de la clave actual (tras un error). */
    retry() { settled = null; pump(); },
    dispose() { disposed = true; },
  };
}
