import { nearestOnPath, type Vec } from "../../../core/model/path.ts";
import { shapeOutline, type ShapeRadius } from "../../../core/model/shapes.ts";
import { apply, invert, type Mat2 } from "../../../core/model/transform.ts";
import type { JavDocument, JavNode, PathPoint, SubPath } from "../../../core/model/types.ts";
import { PATH_KEYS } from "../../../core/model/vector.ts";
import { addSubpath, appendPoint, closeSubpath, moveHandle, type PointRef } from "../../../core/operations/pathEdit.ts";
import { resolveNumber } from "../../../core/render/resolve.ts";
import { modesAt } from "../../../core/render/theme.ts";

/**
 * Modo edición de puntos (spec 020 · D11), parte pura: cómo se pasa de la pantalla a la caja del nodo y al
 * revés, qué hay bajo el puntero y qué se pinta. Todo lo que mide la persona (tolerancias) va en px de
 * pantalla; la geometría editada va en px de la caja sin girar (lo que esperan las funciones de `pathEdit.ts`).
 */

/**
 * Caja del nodo en pantalla: centro relativo al viewport (`cx`, `cy`), tamaño sin girar ni zoom (`w`, `h`,
 * px de la caja), zoom de la cámara y matriz lineal acumulada del nodo y sus ancestros (giro y volteo).
 */
export interface EditFrame {
  cx: number;
  cy: number;
  w: number;
  h: number;
  zoom: number;
  m: Mat2;
}

/** Tolerancias en px de pantalla (no cambian con el zoom). */
export const HIT_HANDLE = 6;
export const HIT_POINT = 6;
export const HIT_SEGMENT = 6;
/** Arrastre mínimo para que un clic de Pluma cuente como curva (D10). */
export const PEN_DRAG_MIN = 3;
/** Por encima de esta cifra solo se pintan los puntos del subtrayecto con puntos seleccionados (Estados · Lleno). */
export const DENSE_POINTS = 500;

/** px de la caja → pantalla: `c + M · ((p − tamaño/2) · zoom)`. */
export function boxToScreen(f: EditFrame, p: Vec): Vec {
  const d = apply(f.m, { x: (p.x - f.w / 2) * f.zoom, y: (p.y - f.h / 2) * f.zoom });
  return { x: f.cx + d.x, y: f.cy + d.y };
}

/** Pantalla → px de la caja (inversa de `boxToScreen`). */
export function screenToBox(f: EditFrame, s: Vec): Vec {
  const d = apply(invert(f.m), { x: s.x - f.cx, y: s.y - f.cy });
  return { x: d.x / f.zoom + f.w / 2, y: d.y / f.zoom + f.h / 2 };
}

/** Desplazamiento en pantalla (o en ejes del lienzo con zoom 1) → desplazamiento en px de la caja. */
export function screenDeltaToBox(f: EditFrame, d: Vec): Vec {
  const r = apply(invert(f.m), d);
  return { x: r.x / f.zoom, y: r.y / f.zoom };
}

const mapHandle = (f: EditFrame, h: [number, number] | undefined): [number, number] | undefined => {
  if (!h) return undefined;
  const r = apply(f.m, { x: h[0] * f.zoom, y: h[1] * f.zoom });
  return [r.x, r.y];
};

/**
 * Subtrayectos en pantalla. El mapa es afín, así que las béziers se transforman exactas moviendo sus puntos
 * de control: un `t` de `nearestOnPath` en pantalla vale tal cual para `insertPoint` en la caja.
 */
export function pathsToScreen(f: EditFrame, paths: readonly SubPath[]): SubPath[] {
  return paths.map((s) => {
    const points = s.points.map((p) => {
      const q: PathPoint = { ...boxToScreen(f, p) };
      const hin = mapHandle(f, p.in), hout = mapHandle(f, p.out);
      if (hin) q.in = hin;
      if (hout) q.out = hout;
      if (p.type) q.type = p.type;
      return q;
    });
    return s.closed ? { points, closed: true } : { points };
  });
}

/** Radio de esquina resuelto (variables con los modos del nodo) para el contorno exacto de rect, polígono y estrella. */
export function editRadius(doc: JavDocument, node: JavNode): ShapeRadius | undefined {
  const r = node.radius;
  if (r === undefined) return undefined;
  const modes = modesAt(doc, node.id);
  if (Array.isArray(r)) {
    const [a, b, c, d] = r.map((v) => Math.max(0, resolveNumber(doc, v, 0, modes)));
    return [a!, b!, c!, d!];
  }
  return Math.max(0, resolveNumber(doc, r, 0, modes));
}

/**
 * Geometría editable en px de la caja `w × h` (la medida en el canvas): un trazado por su `viewBox`; un rect,
 * elipse, polígono o estrella por su contorno (D11: no se convierte al entrar). Otros tipos: null.
 */
export function editablePaths(doc: JavDocument, node: JavNode, w: number, h: number): SubPath[] | null {
  return shapeOutline(node, w, h, editRadius(doc, node));
}

/**
 * Nodo de `replace` para la primera edición de una forma que no es trazado: mismo id y las claves que admite un
 * path (estilo, posición, restricciones…), sin las que describían la forma (radio, lados…). La geometría la pone
 * quien llama (`rebasePath`).
 */
export function pathReplacement(node: JavNode, geometry: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const src = node as unknown as Record<string, unknown>;
  for (const key of PATH_KEYS) if (src[key] !== undefined) out[key] = src[key];
  // Una máscara rect/elipse sigue siéndolo al convertirse en trazado (spec 023 · D8).
  if (src.mask !== undefined) out.mask = src.mask;
  return { ...out, ...geometry, id: node.id, type: "path", fillRule: "nonzero" };
}

const refKey = (r: PointRef) => `${r.sub}:${r.point}`;

export const sameRef = (a: PointRef, b: PointRef) => a.sub === b.sub && a.point === b.point;

export const hasRef = (refs: readonly PointRef[], r: PointRef) => refs.some((x) => sameRef(x, r));

/** Todos los puntos (⌘A). */
export function allRefs(paths: readonly SubPath[]): PointRef[] {
  return paths.flatMap((s, sub) => s.points.map((_, point) => ({ sub, point })));
}

/** Quita las referencias que ya no existen (un agente cambió los `paths`) y las repetidas. */
export function clampRefs(paths: readonly SubPath[], refs: readonly PointRef[]): PointRef[] {
  const seen = new Set<string>();
  return refs.filter((r) => {
    const ok = !!paths[r.sub]?.points[r.point] && !seen.has(refKey(r));
    seen.add(refKey(r));
    return ok;
  });
}

/** Mayús/clic: alterna un punto en la selección. */
export function toggleRef(refs: readonly PointRef[], r: PointRef): PointRef[] {
  return hasRef(refs, r) ? refs.filter((x) => !sameRef(x, r)) : [...refs, r];
}

const neighborIndices = (s: SubPath, i: number): { prev: number | null; next: number | null } => {
  const n = s.points.length;
  const prev = i > 0 ? i - 1 : s.closed && n > 2 ? n - 1 : null;
  const next = i < n - 1 ? i + 1 : s.closed && n > 2 ? 0 : null;
  return { prev, next };
};

const hasLength = (h: [number, number] | undefined) => !!h && (h[0] !== 0 || h[1] !== 0);

export interface HandleRef {
  ref: PointRef;
  which: "in" | "out";
}

/**
 * Manejadores visibles (y pulsables): los dos del punto seleccionado y, de cada vecino, el que controla el
 * tramo compartido con él (como Figma). Sin selección, ninguno.
 */
export function visibleHandles(paths: readonly SubPath[], selected: readonly PointRef[]): HandleRef[] {
  const out: HandleRef[] = [];
  const seen = new Set<string>();
  const push = (ref: PointRef, which: "in" | "out") => {
    const p = paths[ref.sub]?.points[ref.point];
    const key = `${refKey(ref)}:${which}`;
    if (!p || !hasLength(p[which]) || seen.has(key)) return;
    seen.add(key);
    out.push({ ref, which });
  };
  for (const r of selected) {
    const s = paths[r.sub];
    if (!s?.points[r.point]) continue;
    push(r, "in");
    push(r, "out");
    const { prev, next } = neighborIndices(s, r.point);
    if (prev !== null) push({ sub: r.sub, point: prev }, "out");
    if (next !== null) push({ sub: r.sub, point: next }, "in");
  }
  return out;
}

/**
 * Puntos que se pintan: todos, salvo en trazados de más de `DENSE_POINTS` puntos, donde solo los de los
 * subtrayectos con algún punto seleccionado (el hit-test sigue viéndolos todos).
 */
export function visiblePointRefs(paths: readonly SubPath[], selected: readonly PointRef[], limit = DENSE_POINTS): PointRef[] {
  const all = allRefs(paths);
  if (all.length <= limit) return all;
  const subs = new Set(selected.map((r) => r.sub));
  return all.filter((r) => subs.has(r.sub));
}

export type EditHit =
  | { kind: "handle"; ref: PointRef; which: "in" | "out" }
  | { kind: "point"; ref: PointRef }
  | { kind: "segment"; sub: number; index: number; t: number; point: Vec };

export interface HitOptions {
  handle?: number;
  point?: number;
  segment?: number;
  /** false: no mira los tramos (Pluma). */
  segments?: boolean;
}

/**
 * Qué hay bajo `s` (px de pantalla), con prioridad manejador > punto > tramo: un manejador encima de su
 * punto se puede seguir agarrando, y un punto gana al tramo que pasa por él. Dentro de cada clase, el más
 * cercano. `screenPaths` = `pathsToScreen(frame, paths)` (se pasa hecho: el render ya lo calcula).
 */
export function hitTest(screenPaths: readonly SubPath[], s: Vec, selected: readonly PointRef[], o: HitOptions = {}): EditHit | null {
  const th = o.handle ?? HIT_HANDLE, tp = o.point ?? HIT_POINT, ts = o.segment ?? HIT_SEGMENT;
  let best: EditHit | null = null;
  let bestD = Infinity;
  for (const h of visibleHandles(screenPaths, selected)) {
    const p = screenPaths[h.ref.sub]!.points[h.ref.point]!;
    const v = p[h.which]!;
    const d = Math.hypot(p.x + v[0] - s.x, p.y + v[1] - s.y);
    if (d <= th && d < bestD) {
      best = { kind: "handle", ref: h.ref, which: h.which };
      bestD = d;
    }
  }
  if (best) return best;
  screenPaths.forEach((sp, sub) =>
    sp.points.forEach((p, point) => {
      const d = Math.hypot(p.x - s.x, p.y - s.y);
      if (d <= tp && d < bestD) {
        best = { kind: "point", ref: { sub, point } };
        bestD = d;
      }
    }),
  );
  if (best || o.segments === false) return best;
  const near = nearestOnPath(screenPaths, s, ts);
  // En los extremos del tramo está el punto (ya descartado): solo cuenta el interior.
  if (near && near.t > 1e-3 && near.t < 1 - 1e-3) return { kind: "segment", sub: near.sub, index: near.index, t: near.t, point: near.point };
  return null;
}

/**
 * Extremo de un subtrayecto abierto que continúa la Pluma dentro del modo: exactamente un punto seleccionado
 * y es el primero o el último de un abierto (con un solo punto, cuenta como el final).
 */
export function openEndpoint(paths: readonly SubPath[], selected: readonly PointRef[]): { sub: number; atStart: boolean } | null {
  if (selected.length !== 1) return null;
  const r = selected[0]!;
  const s = paths[r.sub];
  if (!s || s.closed) return null;
  const last = s.points.length - 1;
  if (r.point === last) return { sub: r.sub, atStart: false };
  if (r.point === 0) return { sub: r.sub, atStart: true };
  return null;
}

/** El otro extremo del mismo subtrayecto abierto (clic ahí con la Pluma lo cierra). */
export function otherEndpoint(paths: readonly SubPath[], end: { sub: number; atStart: boolean }): PointRef | null {
  const s = paths[end.sub];
  if (!s || s.closed || s.points.length < 2) return null;
  return { sub: end.sub, point: end.atStart ? s.points.length - 1 : 0 };
}

/** Mayús: lleva `to` al múltiplo de 45° más cercano visto desde `from` (misma distancia proyectada). */
export function constrain45(from: Vec, to: Vec): Vec {
  const dx = to.x - from.x, dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return { ...to };
  const step = Math.PI / 4;
  const a = Math.round(Math.atan2(dy, dx) / step) * step;
  const ux = Math.cos(a), uy = Math.sin(a);
  const proj = dx * ux + dy * uy;
  const r = (v: number) => (Math.abs(v) < 1e-9 ? 0 : v);
  return { x: from.x + r(ux * proj), y: from.y + r(uy * proj) };
}

/** Mayús al mover puntos: solo el eje con más recorrido (en ejes de pantalla, los que ve la persona). */
export function constrainAxis(d: Vec): Vec {
  return Math.abs(d.x) >= Math.abs(d.y) ? { x: d.x, y: 0 } : { x: 0, y: d.y };
}

/**
 * Punto de Pluma (D10) en px de la caja: clic = esquina; arrastre (`drag` en px de la caja, ya ≥ umbral) =
 * suave con `out` = arrastre e `in` = −arrastre; con ⌥ solo `out` (esquina con un manejador).
 */
export function penPoint(at: Vec, drag: Vec | null, alt: boolean): PathPoint {
  const p: PathPoint = { x: at.x, y: at.y };
  if (!drag || (drag.x === 0 && drag.y === 0)) return p;
  p.out = [drag.x, drag.y];
  if (!alt) {
    p.in = [-drag.x || 0, -drag.y || 0];
    p.type = "smooth";
  }
  return p;
}

/** Anuncio del lector de pantalla al borrar puntos. */
export function deletedAnnouncement(n: number): string {
  return n === 1 ? "1 punto borrado" : `${n} puntos borrados`;
}

/** Punto (px de la caja) en pantalla, con sus manejadores. */
export function screenPoint(f: EditFrame, p: PathPoint): PathPoint {
  return pathsToScreen(f, [{ points: [p] }])[0]!.points[0]!;
}

/** Desde dónde sale el tramo elástico de la Pluma: el primer punto suelto o el extremo seleccionado. */
export function penAnchor(paths: readonly SubPath[], selected: readonly PointRef[], pending: PathPoint | null): Vec | null {
  if (pending) return pending;
  const end = openEndpoint(paths, selected);
  if (!end) return null;
  const pts = paths[end.sub]!.points;
  return pts[end.atStart ? 0 : pts.length - 1]!;
}

/** Qué hace un clic de Pluma: primer punto suelto, segundo (crea el subtrayecto), seguir un extremo o cerrar. */
export type PenTarget =
  | { type: "first" }
  | { type: "second"; pending: PathPoint }
  | { type: "append"; sub: number; atStart: boolean }
  | { type: "close"; sub: number; atStart: boolean; ref: PointRef };

/**
 * Geometría de un gesto de Pluma (px de la caja; `null` con el primer punto de un subtrayecto, que es local).
 * `at` = dónde se pulsó, `drag` = arrastre desde ahí (o `null` si es un clic) y `alt` = ⌥ (esquina con un manejador).
 */
export function penGesturePaths(base: readonly SubPath[], t: PenTarget, at: Vec, drag: Vec | null, alt: boolean): SubPath[] | null {
  if (t.type === "first") return null;
  if (t.type === "close") {
    const closed = closeSubpath(base, t.sub);
    if (!drag) return closed;
    // Arrastrar al cerrar ajusta el manejador que mira al tramo de cierre (el de entrada en el orden del trazo).
    const pt = closed[t.sub]!.points[t.ref.point]!;
    return moveHandle(closed, t.ref, t.atStart ? "out" : "in", { x: pt.x - drag.x, y: pt.y - drag.y }, true);
  }
  const point = penPoint(at, drag, alt);
  if (t.type === "second") return appendPoint(addSubpath(base, t.pending), base.length, false, point);
  return appendPoint(base, t.sub, t.atStart, point);
}

/** Huella de la geometría de una capa en las claves que escribe una edición de puntos (comparable entre revisiones). */
export function geometrySignature(props: object | null | undefined, keys: readonly string[]): string | null {
  if (!props) return null;
  const record = props as Record<string, unknown>;
  return JSON.stringify(keys.map((k) => record[k] ?? null));
}

/**
 * ¿El empujón pendiente se calculó sobre una geometría que ya no es la del documento? Vale la de cuando empezó
 * (`start`) y la que enviamos nosotros y aún esperamos de vuelta (`own`); cualquier otra la escribió otro
 * participante o un agente, y confirmar entonces pisaría su cambio con la geometría vieja.
 */
export function isNudgeStale(now: string | null, start: string | null, own: string | null): boolean {
  return now === null || (now !== start && now !== own);
}

export const STALE_NUDGE_ANNOUNCE = "Otro participante cambió el trazado: el movimiento con flechas se descartó. Pulsa la flecha de nuevo.";
