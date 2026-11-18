export interface BranchInfo {
  id: string;
  sourceId: string;
  branchId: string;
  name: string;
  createdAt: string;
  merged: boolean;
  pending?: boolean;
}
export interface BranchReview {
  branch: BranchInfo;
  changes: string[];
  details: { path: string; before: string; after: string }[];
  conflicts: string[];
  token: string | null;
  offset: number;
  totalChanges: number;
  totalConflicts: number;
  nextCursor: string | null;
}
export const BRANCH_LIMITS = { count: 50, bytes: 12 * 1024 * 1024, reviewMs: 300_000, reviews: 100, pageSize: 1000 } as const;
export class BranchError extends Error {}
export const BRANCH_ERRORS = {
  missing: "La rama o su documento ya no están disponibles.",
  stale: "El documento cambió o la revisión caducó. Vuelve a revisar la rama.",
  conflict: "Hay conflictos. Resuélvelos en los documentos y vuelve a revisar.",
  unavailable: "No se pudo completar la operación de ramas.",
  pending: "Hay una fusión pendiente cuyo resultado no coincide con el original actual. Conserva el respaldo y revisa el original antes de continuar; no se repetirá la escritura.",
  busy: "El documento tiene trabajo en curso. Espera antes de fusionar.",
} as const;
