import { WEB_LIMITS, WEB_MAX_COORD } from "./webTree.ts";
import { MAX_PAGE_PANES } from "./snapshot/pageProjection.ts";

export const PAGE_DECISION_MS = 120_000;
export const PAGE_COMMIT_MS = 15_000;
export const PAGE_PROCESS_MS = 30_000;
export const PAGE_PREPARE = { maxSteps: 20, maxMs: 5000, maxHeight: WEB_LIMITS.maxPageHeight } as const;

export const PAGE_PARTIAL_REASONS = {
  panes: "Hay paneles con desplazamiento independiente.",
  virtual: "La lista solo mantiene montado un intervalo de filas.",
  end: "No se pudo establecer el final del contenido.",
  limit: "Se alcanzó un límite de captura.",
  images: "Faltan imágenes en la región importada.",
  geometry: "Parte de la geometría fuera de pantalla no se pudo verificar.",
} as const;

export type PagePartialReason = keyof typeof PAGE_PARTIAL_REASONS;
export interface PagePane {
  w: number;
  h: number;
  extent: number;
}
export interface PageCoverage {
  reasons: PagePartialReason[];
  start: number;
  end: number;
  extent: number;
  steps: number;
  pendingImages: number;
  missingImages: number;
  /** Paneles seleccionables en el mismo orden de la propuesta. */
  panes: PagePane[];
}
export interface PagePreparationProgress {
  steps: number;
  end: number;
  extent: number;
}

export function readPagePreparation(raw: unknown): PagePreparationProgress | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  const count = (v: unknown, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;
  if (!count(p.steps, PAGE_PREPARE.maxSteps) || !count(p.end, PAGE_PREPARE.maxHeight) || !count(p.extent, WEB_MAX_COORD) || p.end > p.extent) return null;
  return { steps: p.steps, end: p.end, extent: p.extent };
}

export interface PageProposal {
  id: string;
  decisionMs: number;
  coverage: PageCoverage;
}

export function readPageCoverage(raw: unknown): PageCoverage | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  const count = (v: unknown, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;
  if (!Array.isArray(c.reasons) || c.reasons.length > Object.keys(PAGE_PARTIAL_REASONS).length
    || !c.reasons.every(reason => typeof reason === "string" && Object.hasOwn(PAGE_PARTIAL_REASONS, reason))
    || !count(c.start, WEB_MAX_COORD) || !count(c.end, WEB_MAX_COORD) || !count(c.extent, WEB_MAX_COORD) || c.start > c.end || c.end > c.extent
    || !count(c.steps, PAGE_PREPARE.maxSteps) || !count(c.pendingImages, 50_000) || !count(c.missingImages, 50_000)
    || !Array.isArray(c.panes) || c.panes.length > MAX_PAGE_PANES) return null;
  const panes: PagePane[] = [];
  for (const rawPane of c.panes) {
    if (!rawPane || typeof rawPane !== "object") return null;
    const p = rawPane as Record<string, unknown>;
    if (!count(p.w, WEB_MAX_COORD) || !count(p.h, WEB_MAX_COORD) || !count(p.extent, WEB_MAX_COORD) || !p.h || !p.w || p.extent <= p.h) return null;
    panes.push({ w: p.w, h: p.h, extent: p.extent });
  }
  return { reasons: c.reasons, start: c.start, end: c.end, extent: c.extent, steps: c.steps, pendingImages: c.pendingImages, missingImages: c.missingImages, panes };
}
