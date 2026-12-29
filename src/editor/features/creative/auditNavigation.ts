import type { AuditFinding, AuditKind, DesignAudit } from "../../../core/agents/designAudit.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { findResolvedInEditor, locateInEditor } from "../../lib/documentLookup.ts";

/**
 * Sobre local de un análisis: documento, página, alcance y el snapshot exacto que el editor tenía al pedirlo.
 * Los snapshots son inmutables: otro objeto `doc` significa que llegó al menos un cambio confirmado después.
 */
export interface AuditEnvelope {
  docId: string;
  pageId: string;
  scopeIds: string[] | null;
  doc: JavDocument;
  /** El documento cambió mientras el servidor analizaba: el informe nace desactualizado. */
  changedDuringRun: boolean;
}

export interface AuditSession { envelope: AuditEnvelope; report: DesignAudit; lastTarget: string | null }

export type AuditFreshness = "current" | "stale" | "foreign";

/** Máximo de capas enlazadas por hallazgo; el resto se cuenta sin listarse. */
export const MAX_LISTED_TARGETS = 8;

export interface EditorView { docId: string; pageId: string; doc: JavDocument | null }

export function createEnvelope(view: EditorView, scopeIds: string[] | null): AuditEnvelope | null {
  if (!view.doc) return null;
  return { docId: view.docId, pageId: view.pageId, scopeIds: scopeIds?.length ? [...scopeIds] : null, doc: view.doc, changedDuringRun: false };
}

/**
 * Decide si una respuesta tardía puede mostrarse. Nunca se adjunta a otro documento ni a otra página;
 * si solo cambió la revisión, se conserva marcada como desactualizada.
 */
export function acceptAudit(envelope: AuditEnvelope, view: EditorView): AuditEnvelope | null {
  if (view.docId !== envelope.docId || view.pageId !== envelope.pageId || !view.doc) return null;
  return view.doc === envelope.doc ? envelope : { ...envelope, changedDuringRun: true };
}

export function auditFreshness(envelope: AuditEnvelope, view: EditorView): AuditFreshness {
  if (view.docId !== envelope.docId) return "foreign";
  return !envelope.changedDuringRun && view.doc === envelope.doc ? "current" : "stale";
}

export type TargetResolution =
  | { status: "ok"; id: string; selectId: string; pageId: string; pageName: string; name: string; renamed: boolean; previousName: string; viaInstance: boolean; otherPage: boolean }
  | { status: "missing"; id: string; previousName: string }
  | { status: "foreign"; id: string };

const nameOf = (doc: JavDocument, id: string): string => {
  const node = findResolvedInEditor(doc, id);
  return node?.name?.trim() || node?.id || id;
};

/**
 * Revalida un destino contra el snapshot vigente del mismo documento. Un id borrado queda como borrado:
 * nunca se busca por nombre ni en otro archivo. Las capas internas de una instancia seleccionan la instancia.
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
    status: "ok", id, selectId: rootId === id ? id : rootId, pageId: root.page.id, pageName: root.page.name ?? root.page.id,
    name, renamed: name !== previousName, previousName, viaInstance: rootId !== id, otherPage: root.page.id !== view.pageId,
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
  return envelope.changedDuringRun ? "Desactualizado: el documento cambió durante el análisis" : "Desactualizado: el documento cambió después del análisis";
}

/** Último informe por documento abierto; reabrir las herramientas lo recupera sin mezclar archivos. */
let session: AuditSession | null = null;
export function rememberAudit(next: AuditSession | null): void { session = next; }
export function recallAudit(docId: string): AuditSession | null {
  if (session && session.envelope.docId !== docId) session = null;
  return session;
}
