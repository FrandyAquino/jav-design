// Escenario de Presentar (spec 036 · D6, D7): cuentas puras que comparten `PresentStage`, `PresentOverlays` y
// `PresentTools`. Sin DOM, store ni React.
import { isNoteNode } from "../../../core/model/note.ts";
import { pageById } from "../../../core/model/pages.ts";
import type { JavDocument, JavNode } from "../../../core/model/types.ts";
import {
  ZOOM_STEP,
  fitRect,
  pageRect,
  slideLimits,
  slideRect,
  tourLimits,
  tourRect,
  zoomRect,
  type StageFit,
  type WorldRect,
  type ZoomLimits,
} from "../../lib/presentCamera.ts";
import type { InkStroke, LaserPoint } from "../../lib/presentInk.ts";

export type StageMode = "slides" | "tour";
export type StageTool = "none" | "laser" | "draw" | "spotlight";

/** Grosor del trazo y distancia mínima entre puntos, en píxeles de pantalla (D6). */
export const INK_SCREEN_WIDTH = 4;
export const INK_MIN_SCREEN_DIST = 2;
/** Más de esto entre pulsar y soltar es un arrastre, no un clic que avanza. */
export const CLICK_SLOP = 3;
/** Grosor de la estela del láser en pantalla. */
export const TRAIL_SCREEN_WIDTH = 4;

export interface StageBox {
  /** Caja sin girar de la diapositiva actual. */
  slide: WorldRect;
  /** Cámara «encajada»: la diapositiva, o su `tourRect` en el tour. */
  base: WorldRect;
  limits: ZoomLimits;
}

/** Mismas cajas que usa la sesión (`presentSessionCore`), recalculadas aquí para encajar cada escenario. */
export function stageBox(doc: JavDocument | null, pageId: string, slideId: string, mode: StageMode): StageBox | null {
  if (!doc || !pageId || !slideId) return null;
  const slide = slideRect(doc, pageId, slideId);
  if (!slide) return null;
  if (mode === "slides") return { slide, base: slide, limits: slideLimits(slide) };
  return { slide, base: tourRect(slide), limits: tourLimits(pageRect(doc, pageId) ?? slide, slide) };
}

const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export interface TourRoot {
  id: string;
  rect: WorldRect;
  node: JavNode;
}

/** Raíces que pinta el tour: todas las visibles de la página salvo las notas adhesivas (D7). */
export function tourRoots(doc: JavDocument | null, pageId: string): TourRoot[] {
  const page = doc ? pageById(doc, pageId) : undefined;
  if (!page) return [];
  const out: TourRoot[] = [];
  for (const node of page.children) {
    if (node.visible === false || isNoteNode(node)) continue;
    const w = fin(node.width) && node.width > 0 ? node.width : 0;
    const h = fin(node.height) && node.height > 0 ? node.height : 0;
    out.push({ id: node.id, node, rect: { x: fin(node.x) ? node.x : 0, y: fin(node.y) ? node.y : 0, w, h } });
  }
  return out;
}

const EPS = 1e-6;

/** ¿Queda recorrido para acercar o alejar con el teclado? Lo decide el mismo `zoomRect` que aplica la sesión. */
export function zoomAvailability(camera: WorldRect | null, box: StageBox): { canIn: boolean; canOut: boolean } {
  const cur = camera ?? box.base;
  const center = { x: cur.x + cur.w / 2, y: cur.y + cur.h / 2 };
  const closer = zoomRect(cur, center, ZOOM_STEP, box.limits);
  const farther = zoomRect(cur, center, 1 / ZOOM_STEP, box.limits);
  return { canIn: closer.w < cur.w - EPS, canOut: farther.w > cur.w + EPS };
}

/** Encaje de lo que se ve en un escenario de `view` píxeles. */
export function stageFit(camera: WorldRect | null, box: StageBox | null, view: { w: number; h: number }): StageFit {
  const rect = camera ?? box?.base;
  return rect ? fitRect(rect, view) : { scale: 1, tx: 0, ty: 0 };
}

export function toScreen(fit: StageFit, p: { x: number; y: number }): { x: number; y: number } {
  return { x: p.x * fit.scale + fit.tx, y: p.y * fit.scale + fit.ty };
}

/** `transform` del mundo: un único elemento lleva la cámara. */
export function worldTransform(fit: StageFit): string {
  return `matrix(${fit.scale}, 0, 0, ${fit.scale}, ${fit.tx}, ${fit.ty})`;
}

/** Clase de cursor del escenario. */
export function stageCursor(tool: StageTool, zoomed: boolean, dragging: boolean): string {
  if (tool === "laser" || tool === "spotlight") return "cursor-none";
  if (tool === "draw") return "cursor-crosshair";
  if (zoomed) return dragging ? "cursor-grabbing" : "cursor-grab";
  return "";
}

/** Tinta que se ve: en diapositivas solo la de la actual; en el tour, toda (va pegada a su contenido). */
export function visibleInk(ink: readonly InkStroke[], mode: StageMode, slideId: string): readonly InkStroke[] {
  return mode === "tour" ? ink : ink.filter((s) => s.slideId === slideId);
}

/** Velo del foco en píxeles de pantalla: transparente dentro del círculo y `present-dim` fuera (borde de 1 px). */
export function spotlightBackground(center: { x: number; y: number }, radius: number): string {
  const r = Math.max(0, Math.round(radius * 10) / 10);
  const x = Math.round(center.x * 10) / 10;
  const y = Math.round(center.y * 10) / 10;
  return `radial-gradient(circle at ${x}px ${y}px, transparent ${r}px, var(--color-present-dim) ${r + 1}px)`;
}

export interface TrailSegment {
  key: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** 0…1: más antiguo, más transparente y más fino. */
  opacity: number;
  width: number;
}

/** Estela del láser en pantalla: un tramo por par de puntos, que se apaga con la edad respecto al último. */
export function trailSegments(trail: readonly LaserPoint[], fit: StageFit, spanMs: number): TrailSegment[] {
  const last = trail[trail.length - 1];
  if (!last || trail.length < 2 || !(spanMs > 0)) return [];
  const out: TrailSegment[] = [];
  for (let i = 1; i < trail.length; i++) {
    const a = trail[i - 1]!;
    const b = trail[i]!;
    const age = Math.min(1, Math.max(0, (last.t - b.t) / spanMs));
    const k = 1 - age;
    if (k <= 0) continue;
    const p = toScreen(fit, a);
    const q = toScreen(fit, b);
    out.push({ key: i, x1: p.x, y1: p.y, x2: q.x, y2: q.y, opacity: k * 0.9, width: TRAIL_SCREEN_WIDTH * (0.35 + 0.65 * k) });
  }
  return out;
}

/** Smart cambia también el encaje cuando las diapositivas tienen tamaños distintos, sin animar otra cámara. */
export function transitionStageBox(box: StageBox | null, transition: {
  from: JavNode; to: JavNode; config: { kind: string }; progress: number;
} | null): StageBox | null {
  if (!box || transition?.config.kind !== "smart" || (transition.from.layout ?? "none") !== (transition.to.layout ?? "none")) return box;
  const p = transition.progress, t = p * p * (3 - 2 * p);
  const w = typeof transition.from.width === "number" ? transition.from.width : box.slide.w;
  const h = typeof transition.from.height === "number" ? transition.from.height : box.slide.h;
  const slide = { ...box.slide, w: w + (box.slide.w - w) * t, h: h + (box.slide.h - h) * t };
  return { ...box, slide, base: slide };
}
