import { apply, flipPatch, groupResizeRect, invert, resizeAcross, resizeAnchor, resizeBox, type Box, type GroupItem, type Handle, type Mat2, type TransformProps } from "../../../core/model/transform.ts";
import { clampSize, sizeLimits, type SizeLimits } from "../../../core/model/layout.ts";
import type { JavDocument, NodeProps } from "../../../core/model/types.ts";
import type { Bounds } from "../../../core/operations/edit.ts";
import { opsFromPlan, scalePatches, SCALE_MAX, SCALE_MIN, type ScalePlan, type ScaleResult } from "../../../core/operations/scale.ts";
import { isAbsolute } from "../../lib/doc.ts";
import { isLockedInEditor, locateInEditor } from "../../lib/documentLookup.ts";
import { linearMatrixOf, nodeEl } from "../../lib/dom.ts";
import type { WorldGuide, WorldRect } from "./snap.ts";
import { MIRRORED, childPatches, constraintCtxOf, handleSign, isIdentity, parentMatrix, resizePatch, snapDelta, snapEdgesFor, withoutSize, worldRectOfEl, type ConstraintCtx, type Mods, type Point, type ResizeDrag, type SnapFn } from "./transformDrag.ts";

/**
 * Arrastres de varias capas a la vez y de la herramienta Escala (spec 014 · D6, D7). Las cuentas son puras
 * (exportadas para las pruebas); solo `startGroupResize` y `startScale` miden el DOM.
 */

export type GroupResizeDrag = {
  kind: "group-resize";
  handle: Handle;
  start: Point;
  /** Caja común (unión de las AABB visuales) en el mundo al empezar. */
  box: WorldRect;
  /** `limits` y `constraints` (spec 015 · D7): mín./máx. de la capa y, si es un frame con hijos libres, su contexto. */
  items: { id: string; item: GroupItem; limits?: SizeLimits; constraints?: ConstraintCtx | null; turn?: Turn }[];
};

/** Lo que cambia en una capa cuando la selección cruza al otro lado: su giro y, si tiene dibujo propio, su volteo. */
type Turn = { t: TransformProps; mirrors: boolean };
type Crossed = { x: boolean; y: boolean };

export type ScaleDrag = {
  kind: "scale";
  handle: Handle;
  start: Point;
  doc: JavDocument;
  ids: string[];
  /** Caja en el sistema de los tiradores: la común (sin girar) o, con una sola capa, la suya sin girar centrada en su centro visual. */
  box: Box;
  /** Orientación de los tiradores: identidad con varias capas; la matriz acumulada con una sola. */
  m: Mat2;
  /** AABB visuales en el mundo (con `inner` = tamaño sin girar), para `scaleOps`. */
  bounds: Record<string, Bounds & { inner?: Bounds }>;
  /** Mundo → padre de cada capa. */
  toParent: Record<string, Mat2>;
  /** Último factor y ancla (mundo) calculados: lo que envía `scaleCommit`. */
  factor: number;
  anchor: Point;
  /** Caché de la última vista previa (mismo factor y ancla → mismos patches). */
  last: { factor: number; anchor: Point; plan: ScalePlan } | null;
};

const IDENTITY: Mat2 = [1, 0, 0, 1];

/** Capas que se transforman: existen, no bloqueadas (ni por un ancestro), no internas de instancia y sin las que ya van dentro de otra. */
export function transformableIds(doc: JavDocument, ids: readonly string[]): string[] {
  const found = new Set<string>();
  for (const id of ids) {
    if (id.includes("/") || found.has(id)) continue;
    if (locateInEditor(doc, id) && !isLockedInEditor(doc, id)) found.add(id);
  }
  // Basta recorrer los ancestros de la selección: no volver a visitar miles de descendientes por frame.
  const inside = new Map<string, boolean>();
  const hasSelectedAncestor = (id: string): boolean => {
    const cached = inside.get(id);
    if (cached !== undefined) return cached;
    const parent = locateInEditor(doc, id)?.parent;
    const value = !!parent && (found.has(parent.id) || hasSelectedAncestor(parent.id));
    inside.set(id, value);
    return value;
  };
  return [...found].filter((id) => !hasSelectedAncestor(id));
}

/** Unión de cajas; `null` si no hay ninguna. */
export function unionRect(rects: WorldRect[]): WorldRect | null {
  if (!rects.length) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.w));
  const bottom = Math.max(...rects.map((r) => r.y + r.h));
  return { x, y, w: right - x, h: bottom - y };
}

// ---------- Redimensionado múltiple (D6) ----------

export function startGroupResize(doc: JavDocument, ids: string[], handle: Handle, world: Point): GroupResizeDrag | null {
  const items: GroupResizeDrag["items"] = [];
  const rects: WorldRect[] = [];
  for (const id of transformableIds(doc, ids)) {
    const node = locateInEditor(doc, id)!.node;
    const el = nodeEl(id);
    if (!el) continue;
    const r = worldRectOfEl(el);
    rects.push(r);
    const toParent = invert(parentMatrix(el));
    items.push({
      id,
      item: {
        box: { x: node.x ?? 0, y: node.y ?? 0, w: el.offsetWidth, h: el.offsetHeight },
        center: { x: r.x + r.w / 2, y: r.y + r.h / 2 },
        A: linearMatrixOf(el),
        toParent,
        absolute: isAbsolute(doc, id),
      },
      // Dentro de un padre girado el espejo de la pantalla no es el de sus ejes: ahí solo se recoloca.
      ...(isIdentity(toParent) ? { turn: { t: { rotation: node.rotation, flipX: node.flipX, flipY: node.flipY }, mirrors: MIRRORED.has(node.type) } } : {}),
      limits: sizeLimits(node),
      constraints: constraintCtxOf(doc, id, el),
    });
  }
  const box = unionRect(rects);
  return box ? { kind: "group-resize", handle, start: world, box, items } : null;
}

/** Caja común nueva (enteros, como `resizeBox`) con modificadores e imán; los ejes que no toca el tirador se conservan. */
export function groupBoxAt(d: Pick<GroupResizeDrag, "box" | "handle" | "start">, world: Point, mods: Mods, snap?: SnapFn, round?: (v: number) => number, across = false): { box: WorldRect; guides: WorldGuide[]; crossed: Crossed } {
  let delta = { x: world.x - d.start.x, y: world.y - d.start.y };
  let guides: WorldGuide[] = [];
  if (snap && !mods.noSnap) {
    const s = snapDelta(d.box, d.handle, delta, mods, snap, across);
    delta = s.delta;
    guides = s.guides;
  }
  const { patch: r, crossed } = (across ? resizeAcross : resizeWithin)(d.box, {}, d.handle, delta, { absolute: true, keepRatio: mods.shift, fromCenter: mods.alt, round });
  const box = { x: r.x ?? d.box.x, y: r.y ?? d.box.y, w: r.width ?? d.box.w, h: r.height ?? d.box.h };
  // `resizeBox` redondea a enteros: un eje que no se movió conserva la caja común sin redondear, o cada
  // capa recibiría un factor ≠ 1 en ese eje (y un texto hug o un hijo fill pasarían a tamaño fijo).
  if (!mods.shift && !mods.alt) {
    if (delta.x === 0) Object.assign(box, { x: d.box.x, w: d.box.w });
    if (delta.y === 0) Object.assign(box, { y: d.box.y, h: d.box.h });
  }
  return { box, guides, crossed };
}

const resizeWithin: typeof resizeAcross = (...args) => ({ patch: resizeBox(...args), crossed: { x: false, y: false } });

/** Recorta un tamaño a los límites de la capa (claves cortas de `sizeLimits`). */
const clampTo = (l: SizeLimits, axis: "width" | "height", v: number): number =>
  Math.max(1, clampSize({ minWidth: l.minW, maxWidth: l.maxW, minHeight: l.minH, maxHeight: l.maxH }, axis, v));

/** Espejo de una capa en cada eje cruzado: gira al revés y, si tiene dibujo propio, se voltea. */
function turnPatch({ t, mirrors }: Turn, crossed: Crossed): Partial<NodeProps> {
  if (!crossed.x && !crossed.y) return {};
  // Cada eje cambia el signo del giro: cruzar los dos lo deja como estaba.
  const rotation = crossed.x !== crossed.y ? flipPatch(t, "x").rotation : (t.rotation ?? null);
  const out: Record<string, unknown> = {};
  if ((rotation ?? 0) !== (t.rotation ?? 0)) out.rotation = rotation;
  if (mirrors && crossed.x) out.flipX = !t.flipX;
  if (mirrors && crossed.y) out.flipY = !t.flipY;
  return out as Partial<NodeProps>;
}

/**
 * Patches de cada capa para una caja común nueva (`groupResizeRect`); las que no cambian no salen. El tamaño se
 * recorta a mín./máx. manteniendo el centro (spec 015 · D7, aproximado) y cada frame con hijos libres añade los
 * patches de constraints de sus descendientes; un grupo, los de escala de su contenido y nada de width/height.
 */
export function groupPatchesFor(items: GroupResizeDrag["items"], from: WorldRect, to: WorldRect, round: (v: number) => number = Math.round, crossed: Crossed = { x: false, y: false }): Record<string, Partial<NodeProps>> {
  const patches: Record<string, Partial<NodeProps>> = {};
  for (const { id, item, limits, constraints, turn } of items) {
    const p: Partial<NodeProps> & ReturnType<typeof groupResizeRect> = groupResizeRect(item, from, to, round, crossed);
    if (turn) Object.assign(p, turnPatch(turn, crossed));
    if (limits) {
      for (const [axis, pos] of [["width", "x"], ["height", "y"]] as const) {
        const v = p[axis];
        if (v === undefined) continue;
        const c = clampTo(limits, axis, v);
        if (c === v) continue;
        p[axis] = c;
        if (p[pos] !== undefined) p[pos] = round(p[pos]! + (v - c) / 2);
      }
    }
    if (p.width !== undefined || p.height !== undefined) {
      Object.assign(patches, childPatches(constraints, id, { w: p.width ?? item.box.w, h: p.height ?? item.box.h }));
    }
    // Un grupo escala su contenido (spec 016 · D6): su patch lleva solo x/y.
    const own = constraints?.group ? withoutSize(p) : p;
    if (Object.keys(own).length) patches[id] = own;
  }
  return patches;
}

export function groupResizePatches(
  d: GroupResizeDrag,
  world: Point,
  mods: Mods,
  snap?: SnapFn,
  round?: (v: number) => number,
): { patches: Record<string, Partial<NodeProps>>; box: WorldRect; guides: WorldGuide[] } {
  // En auto layout el flujo coloca las capas: no hay otro lado al que pasar.
  const { box, guides, crossed } = groupBoxAt(d, world, mods, snap, round, d.items.every((i) => i.item.absolute));
  return { patches: groupPatchesFor(d.items, d.box, box, round, crossed), box, guides };
}

// ---------- Escala (D7) ----------

const round4 = (v: number): number => Math.round(v * 10000) / 10000;

/** Factor redondeado a 0.0001 y limitado a [SCALE_MIN, SCALE_MAX]; lo no finito → 1. */
export function clampFactor(f: number): number {
  if (!Number.isFinite(f)) return 1;
  return round4(Math.min(SCALE_MAX, Math.max(SCALE_MIN, f)));
}

/**
 * Factor de escala de un arrastre (siempre proporcional). `delta` va en los ejes de `box`. Esquina: manda el
 * eje con mayor cambio relativo; lado: el de ese eje. Con Alt el borde opuesto se mueve en sentido contrario.
 */
export function scaleFactor(box: Box, handle: Handle, delta: Point, fromCenter: boolean): number {
  const s = handleSign(handle);
  const k = fromCenter ? 2 : 1;
  const fx = box.w > 0 ? (box.w + s.x * delta.x * k) / box.w : 1;
  const fy = box.h > 0 ? (box.h + s.y * delta.y * k) / box.h : 1;
  let f: number;
  if (s.x === 0) f = fy;
  else if (s.y === 0) f = fx;
  else f = Math.abs(fx - 1) >= Math.abs(fy - 1) ? fx : fy;
  return clampFactor(f);
}

/** Ancla de la escala en el sistema de `box`: lo opuesto al tirador (en un lado, el otro eje centrado) o, con Alt, el centro. */
export function scaleAnchorLocal(box: Box, handle: Handle, fromCenter: boolean): Point {
  const a = resizeAnchor(handle, fromCenter);
  return { x: box.x + ((1 + a.x) * box.w) / 2, y: box.y + ((1 + a.y) * box.h) / 2 };
}

/**
 * Factor y ancla (mundo) de un arrastre de escala. `box` y `m` son la caja de los tiradores y su orientación
 * (`box` centrada en el centro visual). Imanes solo con `m` identidad: se imanta el borde que manda y el
 * factor sale de su posición imantada.
 */
export function scaleAt(
  d: Pick<ScaleDrag, "box" | "m" | "handle" | "start">,
  world: Point,
  mods: Mods,
  snap?: SnapFn,
): { factor: number; anchor: Point; guides: WorldGuide[] } {
  const worldDelta = { x: world.x - d.start.x, y: world.y - d.start.y };
  const local = apply(invert(d.m), worldDelta);
  const cx = d.box.x + d.box.w / 2;
  const cy = d.box.y + d.box.h / 2;
  const a = scaleAnchorLocal(d.box, d.handle, mods.alt);
  // Ancla en el mundo: el centro más el desplazamiento local girado con `m`.
  const off = apply(d.m, { x: a.x - cx, y: a.y - cy });
  const anchor = { x: cx + off.x, y: cy + off.y };
  let factor = scaleFactor(d.box, d.handle, local, mods.alt);
  let guides: WorldGuide[] = [];
  if (snap && !mods.noSnap && isIdentity(d.m)) {
    const s = handleSign(d.handle);
    // Esquina: el eje que manda con la misma regla que `scaleFactor`.
    const edges = snapEdgesFor(d.box, d.handle, local, true, mods.alt);
    const scaled = {
      x: anchor.x + (d.box.x - anchor.x) * factor,
      y: anchor.y + (d.box.y - anchor.y) * factor,
      w: d.box.w * factor,
      h: d.box.h * factor,
    };
    const r = snap(scaled, edges);
    let edge: number | null = null;
    let edge0 = 0;
    let anchorV = 0;
    if (edges.x) {
      edge = edges.x === "max" ? r.box.x + r.box.w : r.box.x;
      edge0 = s.x > 0 ? d.box.x + d.box.w : d.box.x;
      anchorV = anchor.x;
    } else if (edges.y) {
      edge = edges.y === "max" ? r.box.y + r.box.h : r.box.y;
      edge0 = s.y > 0 ? d.box.y + d.box.h : d.box.y;
      anchorV = anchor.y;
    }
    if (edge !== null && edge0 !== anchorV && r.guides.length) {
      factor = clampFactor((edge - anchorV) / (edge0 - anchorV));
      guides = r.guides;
    }
  }
  return { factor, anchor, guides };
}

export function startScale(doc: JavDocument, ids: string[], handle: Handle, world: Point): ScaleDrag | null {
  const chosen = transformableIds(doc, ids);
  const bounds: ScaleDrag["bounds"] = {};
  const toParent: ScaleDrag["toParent"] = {};
  const rects: WorldRect[] = [];
  let single: { box: Box; m: Mat2 } | null = null;
  for (const id of chosen) {
    const el = nodeEl(id);
    if (!el) continue;
    const r = worldRectOfEl(el);
    rects.push(r);
    bounds[id] = { ...r, inner: { x: r.x + (r.w - el.offsetWidth) / 2, y: r.y + (r.h - el.offsetHeight) / 2, w: el.offsetWidth, h: el.offsetHeight } };
    toParent[id] = invert(parentMatrix(el));
    single = { box: bounds[id].inner!, m: linearMatrixOf(el) };
  }
  const common = unionRect(rects);
  if (!common) return null;
  // Una capa: los tiradores van en sus ejes locales (D8); varias: caja común alineada a los ejes.
  const frame = rects.length === 1 && single ? single : { box: common, m: IDENTITY };
  return {
    kind: "scale",
    handle,
    start: world,
    doc,
    ids: Object.keys(bounds),
    box: frame.box,
    m: frame.m,
    bounds,
    toParent,
    factor: 1,
    anchor: scaleAnchorLocal(frame.box, handle, false),
    last: null,
  };
}

const planOf = (d: ScaleDrag): ScalePlan => {
  if (d.last && d.last.factor === d.factor && d.last.anchor.x === d.anchor.x && d.last.anchor.y === d.anchor.y) return d.last.plan;
  const plan = scalePatches(d.doc, d.ids, d.bounds, d.anchor, d.factor, (id, w) => apply(d.toParent[id] ?? IDENTITY, w));
  d.last = { factor: d.factor, anchor: d.anchor, plan };
  return plan;
};

/** Vista previa de la escala: actualiza el factor y el ancla del arrastre y devuelve los patches de todos los nodos afectados. */
export function scalePreview(
  d: ScaleDrag,
  world: Point,
  mods: Mods,
  snap?: SnapFn,
): { patches: Record<string, Partial<NodeProps>>; factor: number; guides: WorldGuide[] } {
  const r = scaleAt(d, world, mods, snap);
  d.factor = r.factor;
  d.anchor = r.anchor;
  return { patches: planOf(d).patches, factor: r.factor, guides: r.guides };
}

/**
 * Ops del lote «Escalar» con el último factor (f = 1 → sin ops; por encima del tope: `chunkScaleOps`), sobre el
 * documento ACTUAL: los `replace` llevan el subárbol entero, y planificar sobre la copia del inicio del arrastre
 * desharía lo que otro (un agente, otra pestaña) cambió mientras tanto. La geometría (`bounds`, `toParent`)
 * sigue siendo la del inicio: si alguien mueve la capa durante el arrastre, la posición sale de esa instantánea.
 */
export function scaleCommit(d: ScaleDrag, doc: JavDocument = d.doc): ScaleResult {
  const plan = doc === d.doc ? planOf(d) : scalePatches(doc, d.ids, d.bounds, d.anchor, d.factor, (id, w) => apply(d.toParent[id] ?? IDENTITY, w));
  return { ops: opsFromPlan(doc, plan), detached: plan.detached };
}

export type TransformDrag = ResizeDrag | GroupResizeDrag | ScaleDrag;

/** Capas que transforma un arrastre de tirador (para los objetivos del imán). */
export const transformDragIds = (d: TransformDrag): string[] => (d.kind === "resize" ? [d.id] : d.kind === "scale" ? d.ids : d.items.map((i) => i.id));

/** Con Alt el imán refleja el borde opuesto, salvo en auto layout (ahí Alt se ignora, D3). */
export const snapMirrors = (d: TransformDrag, mods: Mods): boolean => mods.alt && (d.kind !== "resize" || d.absolute);

/** Vista previa de un arrastre de tirador: patches, guías y, con Escala, el factor (D2–D7). */
export function transformPreview(
  d: TransformDrag,
  world: Point,
  mods: Mods,
  snap?: SnapFn,
  round?: (v: number) => number,
): { patches: Record<string, Partial<NodeProps>>; guides: WorldGuide[]; factor: number | null } {
  // El redondeo elegido se comparte entre el redimensionado individual y múltiple.
  if (d.kind === "resize") {
    const r = resizePatch(d, world, mods, snap, round);
    return { patches: { ...r.children, [d.id]: r.patch }, guides: r.guides, factor: null };
  }
  if (d.kind === "group-resize") return { ...groupResizePatches(d, world, mods, snap, round), factor: null };
  return scalePreview(d, world, mods, snap);
}
