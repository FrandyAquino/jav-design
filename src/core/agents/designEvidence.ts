import type { DesignAudit } from "./designAudit.ts";

export const OBJECTIVE_AUDIT_KINDS = ["contrast", "missing-token"] as const;

/** Solo estos dos detectores prueban defectos estáticos; el resto necesita contexto o medición visual. */
export function auditEvidence(audit: DesignAudit) {
  const objectiveByKind = Object.fromEntries(OBJECTIVE_AUDIT_KINDS.map((kind) => [kind, audit.summary.byKind[kind] ?? 0]));
  const objective = Object.values(objectiveByKind).reduce((a, b) => a + b, 0);
  const contextual = Object.entries(audit.summary.byKind)
    .filter(([kind]) => !Object.hasOwn(objectiveByKind, kind))
    .reduce((sum, [, count]) => sum + (count ?? 0), 0);
  return { objective, objectiveByKind, contextual, truncated: audit.truncated };
}
