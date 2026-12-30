import type { AuditFinding, AuditKind, DesignAudit } from "../../../core/agents/designAudit.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { findResolvedInEditor, locateInEditor } from "../../lib/documentLookup.ts";

/**
 * Sobre local de un análisis: documento, página, alcance, snapshot (para nombres previos) y la revisión del
 * servidor que el editor confirmó tener aplicada al pedirlo. Solo se acredita «actual» si el servidor analizó
 * exactamente esa revisión y el editor sigue en la misma secuencia.
 */
export interface RevisionProof { revision: string; sequence: number }
export interface AuditEnvelope {
  docId: string;
  pageId: string;
  scopeIds: string[] | null;
  doc: JavDocument;
  proof: RevisionProof | null;
  /** Revisión que el servidor dice haber analizado (ausente en respuestas reutilizadas). */
  analyzedRevision: string | null;
}

export interface AuditSession { envelope: AuditEnvelope; report: DesignAudit; lastTarget: string | null }

export type AuditFreshness = "current" | "stale" | "unverified" | "foreign";

/** Máximo de capas enlazadas por hallazgo; el resto se cuenta sin listarse. */
export const MAX_LISTED_TARGETS = 8;

export interface EditorView { docId: string; pageId: string; doc: JavDocument | null; sequence: number | null }

export function createEnvelope(view: EditorView, scopeIds: string[] | null, proof: RevisionProof | null): AuditEnvelope | null {
  if (!view.doc) return null;
  return { docId: view.docId, pageId: view.pageId, scopeIds: scopeIds?.length ? [...scopeIds] : null, doc: view.doc, proof, analyzedRevision: null };
}

const verified = (e: AuditEnvelope): boolean => !!e.proof && e.analyzedRevision === e.proof.revision;

/**
 * Decide si una respuesta tardía puede mostrarse. Nunca se adjunta a otro documento ni a otra página;
 * si solo cambió la revisión, se conserva marcada como desactualizada.
 */
export function acceptAudit(envelope: AuditEnvelope, view: EditorView, analyzedRevision: string | undefined): AuditEnvelope | null {
  if (view.docId !== envelope.docId || view.pageId !== envelope.pageId || !view.doc) return null;
  return { ...envelope, analyzedRevision: typeof analyzedRevision === "string" ? analyzedRevision : null };
}

export function auditFreshness(envelope: AuditEnvelope, view: EditorView): AuditFreshness {
  if (view.docId !== envelope.docId) return "foreign";
  if (!verified(envelope)) return "unverified";
  // La secuencia puede repetirse tras reiniciar el servidor o reconectar: exige también el mismo snapshot inmutable
  // que existía al confirmar. Cualquier snapshot nuevo (delta, resync, reconexión) no se reacredita sin reconfirmar.
  return view.sequence === envelope.proof!.sequence && view.doc === envelope.doc ? "current" : "stale";
}

export type TargetResolution =
  | { status: "ok"; id: string; selectId: string; pageId: string; pageName: string; name: string; renamed: boolean; previousName: string; viaInstance: boolean; instanceName: string | null; otherPage: boolean }
  | { status: "missing"; id: string; previousName: string }
  | { status: "foreign"; id: string };

const nameOf = (doc: JavDocument, id: string): string => {
  const node = findResolvedInEditor(doc, id);
  return node?.name?.trim() || node?.id || id;
};

/**
 * Revalida un destino contra el snapshot vigente del mismo documento. Un id borrado queda como borrado:
 * nunca se busca por nombre ni en otro archivo. Las capas internas de una instancia conservan su ruta exacta
 * (`instancia/hijo`), que el editor selecciona y centra como cualquier capa.
 */
export function resolveTarget(envelope: AuditEnvelope, view: EditorView, id: string): TargetResolution {
  if (view.docId !== envelope.docId || !view.doc) return { status: "foreign", id };
  const previousName = nameOf(envelope.doc, id);
  const current = findResolvedInEditor(view.doc, id);
  const rootId = id.includes("/") ? id.split("/")[0]! : id;
  const root = locateInEditor(view.doc, rootId);
  if (!current || !root) return { status: "missing", id, previousName };
  const name = current.name?.trim() || current.id;
  return {
    status: "ok", id, selectId: id, pageId: root.page.id, pageName: root.page.name ?? root.page.id,
    name, renamed: name !== previousName, previousName, viaInstance: rootId !== id,
    instanceName: rootId !== id ? root.node.name?.trim() || root.node.id : null, otherPage: root.page.id !== view.pageId,
  };
}

export function boundedTargets(ids: readonly string[], max = MAX_LISTED_TARGETS): { shown: string[]; hidden: number } {
  const unique = [...new Set(ids)];
  return { shown: unique.slice(0, max), hidden: Math.max(0, unique.length - max) };
}

export const SEVERITY_LABELS: Record<AuditFinding["severity"], string> = { error: "Error", warning: "Advertencia", info: "Información" };

export const RULE_LABELS: Record<AuditKind, string> = {
  "contrast": "Contraste de texto",
  "contrast-unknown": "Contraste no evaluable",
  "small-text": "Texto pequeño",
  "image-description": "Descripción de imagen",
  "missing-token": "Token inexistente",
  "unused-token": "Token sin uso",
  "typography-inconsistency": "Tipografía inconsistente",
  "color-inconsistency": "Color inconsistente",
  "instance-unchecked": "Instancia sin revisar",
  "spacing-off-scale": "Espaciado fuera de escala",
  "literal-instead-of-token": "Valor suelto en lugar de token",
  "radius-inconsistency": "Radios inconsistentes",
  "clipped-content": "Contenido recortado",
  "text-overflow": "Texto desbordado",
  "touch-target": "Área táctil",
  "type-scale": "Escala tipográfica",
  "near-alignment": "Casi alineado",
};

/** Evidencia en texto plano: solo valores que la auditoría devolvió, sin inventar medidas del render. */
export function findingEvidence(finding: AuditFinding): string[] {
  const out: string[] = [];
  if (finding.ratio !== undefined) out.push(`Contraste ${finding.ratio.toFixed(2)}:1${finding.requiredRatio !== undefined ? ` (mínimo ${finding.requiredRatio}:1)` : ""}`);
  if (finding.value !== undefined) out.push(`Valor: ${finding.value}`);
  if (finding.variable) out.push(`Token: ${finding.variable}`);
  if (finding.mode) out.push(`Aparece en ${finding.mode}`);
  out.push(finding.measurement === "estimated" ? "Estimación por caracteres: sin medir el render; confírmalo visualmente." : "Calculado sobre el modelo del documento, no sobre el render.");
  return out;
}

export function freshnessLabel(freshness: AuditFreshness, envelope: AuditEnvelope): string {
  if (freshness === "current") return "Revisión actual";
  if (freshness === "foreign") return "Informe de otro documento";
  if (freshness === "unverified") return envelope.proof && envelope.analyzedRevision
    ? "Sin verificar: el servidor analizó otra revisión que la de este editor"
    : "Sin verificar: no se pudo confirmar qué revisión se analizó";
  return "Desactualizado: el documento cambió después del análisis";
}

/** Último informe por documento abierto; reabrir las herramientas lo recupera sin mezclar archivos. */
let session: AuditSession | null = null;
export function rememberAudit(next: AuditSession | null): void { session = next; }
export function recallAudit(docId: string): AuditSession | null {
  if (session && session.envelope.docId !== docId) session = null;
  return session;
}
