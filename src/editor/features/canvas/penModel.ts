import { pathD, type Vec } from "../../../core/model/path.ts";
import type { JavDocument, JavNode, PathPoint, SubPath } from "../../../core/model/types.ts";
import { apply, type Mat2 } from "../../../core/model/transform.ts";
import { rebasePath } from "../../../core/operations/pathEdit.ts";

/**
 * Pluma y formas nuevas (spec 020 · D9, D10), puro. El borrador vive en coordenadas de mundo (las del
 * canvas sin cámara); solo al terminar pasa a las del contenido del padre y se «hornea» con `rebasePath`.
 * Las tolerancias van en px de pantalla: se dividen por el zoom.
 */

/** Borrador de la Pluma: puntos en coordenadas de mundo, manejadores relativos (como en `PathPoint`). */
export interface PenDraft {
  points: PathPoint[];
}

export interface PenMods {
  shift: boolean;
  alt: boolean;
}

export const EMPTY_DRAFT: PenDraft = { points: [] };
/** Radio (px de pantalla) del primer punto para cerrar el trazado. */
export const CLOSE_RADIUS = 8;
/** Arrastre mínimo (px de pantalla) para que un punto pase a curva. */
export const DRAG_PX = 3;
/** Arrastre mínimo (px de pantalla) para que una línea no sea un clic. */
const LINE_CLICK_PX = 4;
const DEFAULT_LINE = 100;
const DEFAULT_SHAPE = 100;

const r2 = (v: number) => Math.round(v * 100) / 100 || 0;

/** Restringe `to` a múltiplos de 45° alrededor de `from` (conserva la distancia proyectada). */
export function snap45(from: Vec, to: Vec): Vec {
  const dx = to.x - from.x, dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return { x: to.x, y: to.y };
  const step = Math.PI / 4;
  const a = Math.round(Math.atan2(dy, dx) / step) * step;
  const proj = dx * Math.cos(a) + dy * Math.sin(a);
  return { x: r2(from.x + Math.cos(a) * proj), y: r2(from.y + Math.sin(a) * proj) };
}

/** ¿El puntero está sobre el primer punto de un borrador que ya se puede cerrar (≥ 2 puntos)? */
export function hitsFirst(draft: PenDraft, world: Vec, zoom: number): boolean {
  const first = draft.points[0];
  if (!first || draft.points.length < 2) return false;
  return Math.hypot(world.x - first.x, world.y - first.y) * zoom <= CLOSE_RADIUS;
}

/** Dónde cae el próximo punto: el puntero, o con Mayús a 45° del anterior. */
export function placeAt(draft: PenDraft, world: Vec, shift: boolean): Vec {
  const last = draft.points[draft.points.length - 1];
  return shift && last ? snap45(last, world) : { x: world.x, y: world.y };
}

export function addPoint(draft: PenDraft, world: Vec, shift: boolean): PenDraft {
  const p = placeAt(draft, world, shift);
  return { points: [...draft.points, { x: p.x, y: p.y }] };
}

/**
 * Arrastre tras pulsar sobre el punto `index` de `base` (el borrador en el momento de pulsar). Por debajo de
 * `DRAG_PX` no cambia nada. Normal: punto suave con `out` = arrastre e `in` = −arrastre; con ⌥ solo `out`
 * (esquina con un manejador). Al cerrar (pulsar sobre el primero) solo se ajusta su `in`. Mayús: 45°.
 */
export function dragHandle(base: PenDraft, index: number, world: Vec, mods: PenMods, zoom: number, closing: boolean): PenDraft {
  const p = base.points[index];
  if (!p) return base;
  const end = mods.shift ? snap45(p, world) : world;
  const dx = r2(end.x - p.x), dy = r2(end.y - p.y);
  if (Math.hypot(dx, dy) * zoom < DRAG_PX) return base;
  const q: PathPoint = { ...p };
  if (closing) q.in = [-dx || 0, -dy || 0];
  else if (mods.alt) {
    q.out = [dx, dy];
    delete q.type;
  } else {
    q.out = [dx, dy];
    q.in = [-dx || 0, -dy || 0];
    q.type = "smooth";
  }
  const points = base.points.slice();
  points[index] = q;
  return { points };
}

/** ⌘Z o ⌫ durante el borrador: quita el último punto (no toca el historial). */
export function undoPoint(draft: PenDraft): PenDraft {
  return { points: draft.points.slice(0, -1) };
}

/** ¿Se puede terminar? Un trazado necesita al menos dos puntos. */
export const canFinish = (draft: PenDraft): boolean => draft.points.length >= 2;

/** Subtrayectos del trazado terminado, o null con menos de dos puntos (se descarta). */
export function finishPaths(draft: PenDraft, closed: boolean): SubPath[] | null {
  if (!canFinish(draft)) return null;
  const points = draft.points.map((p) => ({ ...p }));
  return [closed ? { points, closed: true } : { points }];
}

/** Dónde se inserta lo dibujado: padre (frame bajo el primer clic), origen de su contenido en mundo y si tiene auto layout. */
export interface DrawTarget {
  parent: string | null;
  origin: Vec;
  flow: boolean;
  /** Padre girado o volteado: inversa de su matriz, centro en mundo y centro en su contenido. */
  turn?: { m: Mat2; center: Vec; half: Vec };
}

/** Punto del mundo en el contenido del padre. */
export function toLocal(t: Pick<DrawTarget, "origin" | "turn">, p: Vec): Vec {
  if (!t.turn) return { x: p.x - t.origin.x, y: p.y - t.origin.y };
  const v = apply(t.turn.m, { x: p.x - t.turn.center.x, y: p.y - t.turn.center.y });
  return { x: v.x + t.turn.half.x, y: v.y + t.turn.half.y };
}
/** Esquina de una caja dibujada: en un padre girado conserva centro y tamaño, con la orientación del padre. */
export function boxToLocal(t: Pick<DrawTarget, "origin" | "turn">, b: { x: number; y: number; w: number; h: number }): Vec {
  const c = toLocal(t, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
  return { x: c.x - b.w / 2, y: c.y - b.h / 2 };
}

const tokenOr = (doc: JavDocument | null, name: string, fallback: string) => (doc?.variables[name] ? `$${name}` : fallback);
const inkStroke = (doc: JavDocument | null) => ({ color: tokenOr(doc, "jav.ink", "#14131A"), width: 2 });

/** El punto con sus manejadores, que solo giran. */
function localPoint(t: DrawTarget, p: PathPoint): PathPoint {
  const out: PathPoint = { ...p, ...toLocal(t, p) };
  if (t.turn) for (const key of ["in", "out"] as const) { const h = p[key]; if (h) { const v = apply(t.turn.m, { x: h[0], y: h[1] }); out[key] = [v.x, v.y]; } }
  return out;
}

/** Mundo → contenido del padre, con `rebasePath` (caja = límites exactos). En auto layout entra `absolute`. */
function bakePath(paths: SubPath[], target: DrawTarget): Partial<JavNode> {
  const local = paths.map((s) => ({ ...s, points: s.points.map((p) => localPoint(target, p)) }));
  const baked = rebasePath({ x: 0, y: 0, width: 0, height: 0 }, local, { free: true });
  return { ...baked, ...(target.flow ? { absolute: true } : {}) };
}

/** Nodo (sin id) del trazado de la Pluma: borde de tinta de 2 px, uniones y remates redondos. */
export function penNode(doc: JavDocument | null, paths: SubPath[], target: DrawTarget): Omit<JavNode, "id"> {
  return { type: "path", name: "Trazado", stroke: inkStroke(doc), strokeJoin: "round", strokeCap: "round", ...bakePath(paths, target) } as Omit<JavNode, "id">;
}

/** `d` en pantalla del borrador y del tramo elástico hasta el puntero (null sin puntos o sin puntero). */
export function draftD(draft: PenDraft, hover: Vec | null, toScreen: (p: Vec) => Vec): { drawn: string; elastic: string | null } {
  const pts = draft.points;
  const drawn = pts.length >= 2 ? pathD([{ points: pts }], toScreen) : "";
  const last = pts[pts.length - 1];
  const elastic = last && hover ? pathD([{ points: [{ ...last, in: undefined }, { x: hover.x, y: hover.y }] }], toScreen) : null;
  return { drawn, elastic };
}

// ── Formas (D9) ──────────────────────────────────────────────────────────────

export const LINE_TOOLS: ReadonlySet<string> = new Set(["line", "arrow"]);
const BOX_TOOLS: ReadonlySet<string> = new Set(["polygon", "star"]);
/** Herramientas cuya caja obedece a Mayús (1:1) y ⌥ (desde el centro) al dibujar. */
export const isBoxTool = (tool: string): boolean => BOX_TOOLS.has(tool) || tool === "rect" || tool === "ellipse" || tool === "frame";
/** ¿Esta herramienta la dibuja `drawnShape`? (las de siempre, rect/elipse/frame/texto, siguen en Canvas). */
export const isDrawnShape = (tool: string): boolean => LINE_TOOLS.has(tool) || BOX_TOOLS.has(tool);

/** Fin de una línea: con Mayús, a múltiplos de 45° del inicio. */
export const lineEnd = (start: Vec, current: Vec, shift: boolean): Vec => (shift ? snap45(start, current) : current);

/** Caja de un arrastre de polígono o estrella: Mayús = 1:1, ⌥ = desde el centro. */
export function shapeBox(start: Vec, current: Vec, mods: PenMods): { x: number; y: number; w: number; h: number } {
  let dx = current.x - start.x, dy = current.y - start.y;
  if (mods.shift) {
    const m = Math.max(Math.abs(dx), Math.abs(dy));
    dx = (dx < 0 ? -1 : 1) * m;
    dy = (dy < 0 ? -1 : 1) * m;
  }
  if (mods.alt) return { x: start.x - Math.abs(dx), y: start.y - Math.abs(dy), w: Math.abs(dx) * 2, h: Math.abs(dy) * 2 };
  return { x: Math.min(start.x, start.x + dx), y: Math.min(start.y, start.y + dy), w: Math.abs(dx), h: Math.abs(dy) };
}

export interface ShapeDrag extends DrawTarget {
  tool: string;
  start: Vec;
  current: Vec;
}

/**
 * Nodo (sin id) de un polígono, estrella, línea o flecha dibujados; null para las herramientas de siempre.
 * Clic sin arrastrar: polígono/estrella de 100 × 100 centrados en el clic; línea de 100 px horizontal.
 */
export function drawnShape(doc: JavDocument | null, d: ShapeDrag, mods: PenMods, zoom: number): Omit<JavNode, "id"> | null {
  if (LINE_TOOLS.has(d.tool)) {
    const start = { x: Math.round(d.start.x), y: Math.round(d.start.y) };
    let end = lineEnd(start, d.current, mods.shift);
    if (Math.hypot(end.x - start.x, end.y - start.y) * zoom < LINE_CLICK_PX) end = { x: start.x + DEFAULT_LINE, y: start.y };
    end = { x: Math.round(end.x), y: Math.round(end.y) };
    const arrow = d.tool === "arrow";
    const geo = bakePath([{ points: [start, end] }], d);
    return { type: "path", name: arrow ? "Flecha" : "Línea", stroke: inkStroke(doc), strokeCap: "round", ...(arrow ? { endArrow: "line" } : {}), ...geo } as Omit<JavNode, "id">;
  }
  if (!BOX_TOOLS.has(d.tool)) return null;
  const b = shapeBox(d.start, d.current, mods);
  const box = b.w > 4 && b.h > 4 ? b : { x: d.start.x - DEFAULT_SHAPE / 2, y: d.start.y - DEFAULT_SHAPE / 2, w: DEFAULT_SHAPE, h: DEFAULT_SHAPE };
  const at = boxToLocal(d, box);
  const place = {
    x: Math.round(at.x),
    y: Math.round(at.y),
    width: Math.round(box.w),
    height: Math.round(box.h),
    ...(d.flow ? { absolute: true } : {}),
  };
  const fill = tokenOr(doc, "jav.violet.soft", "#ECE9FF");
  if (d.tool === "polygon") return { type: "polygon", name: "Polígono", pointCount: 3, fill, ...place } as Omit<JavNode, "id">;
  return { type: "star", name: "Estrella", pointCount: 5, innerRadius: 0.382, fill, ...place } as Omit<JavNode, "id">;
}
