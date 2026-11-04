import { ASSET_JOB_TEXT, type AssetJobKind, type AssetJobView } from "../../../core/assets/assets.ts";

/**
 * Lógica pura de los placeholders de assets en el lienzo (spec 034 · T6, D8): qué trabajos se pintan, su caja en
 * pantalla, el modo mínimo, los textos (visible, `aria-label` y `role="status"` cada 25 %) y cuándo revelar uno
 * que cae fuera de la vista. `AssetPlaceholders.tsx` solo mide el DOM y pinta lo que devuelve esto.
 */

/** Firma de la persona (la del WS): sin etiqueta de agente. */
export const USER_SIGNATURE = "Tú";
export const LOADING_MODEL_TEXT = "Cargando modelo…";
export const CANCEL_LABEL = "Cancelar";
export const CANCEL_TIP = "Cancelar generación";
/** Por debajo de esto en pantalla, solo `Loader2` y la X al pasar o con foco (§ Estados · Placeholder pequeño). */
export const MIN_FULL = { w: 88, h: 56 } as const;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Trabajos del documento y la página abiertos (los de otras páginas no se ven aquí). */
export function jobsForView(jobs: readonly AssetJobView[], docId: string, pageId: string): AssetJobView[] {
  return jobs.filter((j) => j.docId === docId && j.pageId === pageId);
}

/** Lo medido en el DOM para colocar un trabajo (px de pantalla relativos al viewport del lienzo). */
export interface PlaceholderMeasure {
  zoom: number;
  /** Esquina del mundo (`[data-jav-world]`): la raíz de la página. */
  world: { x: number; y: number };
  /** Origen del contenido del padre (`parentId`): esquina interior y su scroll; null si no está en el DOM. */
  parent: { x: number; y: number; scrollX: number; scrollY: number } | null;
  /** Caja de la imagen sobre la que va (`targetId`); null si no está en el DOM. */
  target: Rect | null;
}

/**
 * Caja en pantalla. Con `targetId` (procesos y «sustituir») es la de la imagen; si no, `box` en coordenadas del
 * padre (o de la raíz). null = no se puede colocar ahora (el nodo aún no está pintado o ya no existe).
 */
export function placeholderRect(job: Pick<AssetJobView, "targetId" | "parentId" | "box">, m: PlaceholderMeasure): Rect | null {
  if (job.targetId) {
    if (m.target) return m.target;
    if (!job.box) return null;
  }
  const b = job.box;
  if (!b) return null;
  const zoom = m.zoom > 0 ? m.zoom : 1;
  const origin = job.parentId ? (m.parent ? { x: m.parent.x - m.parent.scrollX * zoom, y: m.parent.y - m.parent.scrollY * zoom } : null) : m.world;
  if (!origin) return null;
  return { x: origin.x + b.x * zoom, y: origin.y + b.y * zoom, w: Math.max(1, b.width * zoom), h: Math.max(1, b.height * zoom) };
}

/** Modo mínimo: la caja es pequeña en pantalla, o es un icono (24 × 24 siempre). */
export function isMinimal(kind: AssetJobKind, r: Pick<Rect, "w" | "h">): boolean {
  return kind === "icon" || r.w < MIN_FULL.w || r.h < MIN_FULL.h;
}

/** Texto de estado: «Generando imagen…», o «Cargando modelo…» mientras ORT y el modelo se preparan. */
export function placeholderText(job: Pick<AssetJobView, "kind" | "step">, localStep: "model" | "running" | null = null): string {
  const loadingModel = job.step === "model" || (job.kind === "removeBackground" && localStep === "model");
  return loadingModel ? LOADING_MODEL_TEXT : ASSET_JOB_TEXT[job.kind];
}

const bare = (text: string) => text.replace(/…$/, "");

/** «40 %» con progreso; «12 s» si es indeterminado (cuenta desde `startedAt`). */
export function progressLabel(job: Pick<AssetJobView, "progress" | "startedAt">, now: number): string {
  if (job.progress !== null) return `${Math.round(Math.min(1, Math.max(0, job.progress)) * 100)} %`;
  return `${Math.max(0, Math.floor((now - job.startedAt) / 1000))} s`;
}

/** Ancho de la barra (0…100) o null si no hay progreso. */
export const progressPercent = (p: number | null): number | null => (p === null ? null : Math.round(Math.min(1, Math.max(0, p)) * 100));

/** Tramo de anuncio: 0, 1, 2, 3 o 4 (cada 25 %); null sin progreso. */
export const announceBucket = (p: number | null): number | null => (p === null ? null : Math.floor(Math.min(1, Math.max(0, p)) * 4));

/**
 * Texto del `role="status"`: «Generando imagen, 40 %». Solo cambia al pasar de tramo (cada 25 %): con el mismo
 * tramo devuelve `previous` tal cual, así el lector de pantalla no repite cada 250 ms.
 */
export function statusText(job: Pick<AssetJobView, "kind" | "step" | "progress">, previous: { bucket: number | null; text: string } | null, localStep: "model" | "running" | null = null): { bucket: number | null; text: string } {
  const base = bare(placeholderText(job, localStep));
  const bucket = announceBucket(job.progress);
  if (previous && previous.bucket === bucket && previous.text.startsWith(base)) return previous;
  const pct = progressPercent(job.progress);
  return { bucket, text: pct === null ? base : `${base}, ${pct} %` };
}

/** Etiqueta del agente que lo pidió (fuera de la caja); null si es la persona. */
export function agentTag(by: string): string | null {
  const t = by.trim();
  return t && t !== USER_SIGNATURE ? t : null;
}

/** Nombre accesible del placeholder: «Generando imagen · Nova · Diseñador». */
export function placeholderLabel(job: Pick<AssetJobView, "kind" | "step" | "by">, localStep: "model" | "running" | null = null): string {
  const tag = agentTag(job.by);
  return `${bare(placeholderText(job, localStep))}${tag ? ` · ${tag}` : ""}`;
}

/** ¿Asoma la caja en la vista? (basta con que se toquen). */
export function inView(r: Rect, view: { w: number; h: number }): boolean {
  return r.x < view.w && r.y < view.h && r.x + r.w > 0 && r.y + r.h > 0;
}

/**
 * Cámara que centra la caja sin cambiar el zoom (revelar sin seleccionar nada, Experiencia · 8); null si ya asoma.
 */
export function revealCamera<C extends { x: number; y: number; zoom: number }>(camera: C, r: Rect, view: { w: number; h: number }): C | null {
  if (inView(r, view)) return null;
  return { ...camera, x: Math.round(camera.x + view.w / 2 - (r.x + r.w / 2)), y: Math.round(camera.y + view.h / 2 - (r.y + r.h / 2)) };
}
