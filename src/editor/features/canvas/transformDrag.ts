import { constraintPatches, type Size2 } from "../../../core/model/constraints.ts";
import { freeChildren, sizeLimits, type SizeLimits } from "../../../core/model/layout.ts";
import { apply, invert, isFlipped, normalizeRotation, resizeAcross, type Box, type Handle, type Mat2, type TransformProps } from "../../../core/model/transform.ts";
import type { JavDocument, NodeProps } from "../../../core/model/types.ts";
import { locate } from "../../../core/model/tree.ts";
import { findResolved } from "../../../core/render/resolve.ts";
import { isAbsolute } from "../../lib/doc.ts";
import { linearMatrixOf, measureSubtree, nodeEl, worldEl } from "../../lib/dom.ts";
import { useEditor } from "../../state/store.ts";
import { pointerAngle, rotationFromDrag } from "./handleModel.ts";
import type { SnapEdges, WorldGuide, WorldRect } from "./snap.ts";

/** Arrastres que transforman un nodo desde la caja de selección: redimensionar (specs 013 · D7 y 014) y rotar (013 · D6). */

export type Point = { x: number; y: number };

/** Modificadores del arrastre (spec 014 · D3): Mayús = proporción, Alt = desde el centro, ⌘/Ctrl = sin imanes. */
export type Mods = { shift: boolean; alt: boolean; noSnap: boolean };

/**
 * Imán inyectado por `Canvas` (spec 014 · D5): recibe la caja en el mundo y los bordes que mueve el tirador
 * y devuelve la caja imantada y las guías. Si Alt refleja el borde opuesto es cosa suya (`snapResize(…, mirror)`);
 * aquí solo se lee la posición del borde arrastrado.
 */
export type SnapFn = (box: WorldRect, edges: SnapEdges) => { box: WorldRect; guides: WorldGuide[] };

/**
 * Contexto de constraints de un frame redimensionado (spec 015 · D7): documento, tamaño (offset) y tamaños de
 * sus descendientes medidos al empezar el arrastre. Las cuentas parten siempre de aquí (sin deriva ni DOM).
 */
export type ConstraintCtx = {
  doc: JavDocument;
  from: Size2;
  sizes: Record<string, Size2>;
  /** Es un `group` (spec 016 · D6): escala todo su contenido y su patch nunca lleva width/height. */
  group?: boolean;
};

export type ResizeDrag = {
  kind: "resize";
  handle: Handle;
  start: Point;
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  absolute: boolean;
  t: TransformProps;
  /** Inversa de la matriz lineal acumulada de los ancestros: lleva deltas del mundo al sistema del padre. */
  toParent: Mat2;
  /** Caja visual (AABB) en el mundo al empezar: la que se imanta. */
  world0: WorldRect;
  /** Sin rotación ni volteo en toda la cadena: solo así hay imanes (D5). */
  aligned: boolean;
  /** Mín./máx. de ancho y alto del nodo (spec 015 · D7). */
  limits: SizeLimits;
  /** Solo si es un frame con hijos libres. */
  constraints: ConstraintCtx | null;
  /** Su dibujo se voltea al pasar el tirador del borde opuesto. */
  mirrors?: boolean;
};

export type RotateDrag = {
  kind: "rotate";
  id: string;
  /** Centro del nodo y punto de partida, en px de cliente. */
  center: Point;
  start: Point;
  angle0: number;
  r0: number;
  flippedParent: boolean;
  moved: boolean;
  /** Último ángulo calculado (lo que se envía al soltar). */
  rotation: number;
};

const IDENTITY: Mat2 = [1, 0, 0, 1];

export const isIdentity = (m: Mat2): boolean => m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1;

/** Matriz lineal acumulada de los ancestros del nodo (sin la suya); identidad en una raíz. */
export function parentMatrix(el: HTMLElement): Mat2 {
  const parent = el.parentElement?.closest("[data-jav-id], [data-jav-world]");
  return parent && !parent.hasAttribute("data-jav-world") ? linearMatrixOf(parent) : IDENTITY;
}

/** AABB visual de un elemento en coordenadas del mundo (la misma cuenta que `toWorld` de `Canvas`). */
export function worldRectOfEl(el: Element): WorldRect {
  const b = el.getBoundingClientRect();
  const vp = worldEl()?.parentElement?.getBoundingClientRect();
  const c = useEditor.getState().camera;
  return { x: (b.left - (vp?.left ?? 0) - c.x) / c.zoom, y: (b.top - (vp?.top ?? 0) - c.y) / c.zoom, w: b.width / c.zoom, h: b.height / c.zoom };
}

export const transformOf = (n: { rotation?: unknown; flipX?: unknown; flipY?: unknown }): TransformProps => ({
  rotation: typeof n.rotation === "number" && Number.isFinite(n.rotation) ? n.rotation : undefined,
  flipX: n.flipX === true || undefined,
  flipY: n.flipY === true || undefined,
});

/**
 * Contexto de constraints de `id` si es un frame con hijos libres o un grupo con hijos (las instancias no: su
 * contenido es del componente).
 */
export function constraintCtxOf(doc: JavDocument, id: string, el: HTMLElement): ConstraintCtx | null {
  const node = locate(doc, id)?.node;
  if (!node || (node.type !== "frame" && node.type !== "group") || !freeChildren(node).length) return null;
  const ctx: ConstraintCtx = { doc, from: { w: el.offsetWidth, h: el.offsetHeight }, sizes: measureSubtree(id) };
  if (node.type === "group") ctx.group = true;
  return ctx;
}

/** Patches de los descendientes libres de `id` cuando su caja pasa de `ctx.from` a `to` (un grupo los escala todos). */
export function childPatches(ctx: ConstraintCtx | null | undefined, id: string, to: Size2): Record<string, Partial<NodeProps>> {
  if (!ctx) return {};
  return constraintPatches(ctx.doc, id, ctx.from, to, (cid) => ctx.sizes[cid] ?? null, { scaleAll: ctx.group === true });
}

/** Un grupo no tiene width/height (su caja es la unión de sus hijos): se quitan del patch tras usarlos para escalar. */
export function withoutSize(patch: Partial<NodeProps>): Partial<NodeProps> {
  const { width: _w, height: _h, ...rest } = patch;
  return rest;
}

export const MIRRORED = new Set(["path", "polygon", "star", "image", "icon"]);

export function startResize(doc: JavDocument, id: string, handle: Handle, world: Point): ResizeDrag | null {
  // Como siempre, solo nodos del documento (los internos de instancias no se redimensionan desde el canvas).
  const node = locate(doc, id)?.node;
  const el = nodeEl(id);
  if (!node || !el) return null;
  return {
    kind: "resize",
    handle,
    start: world,
    id,
    x: node.x ?? 0,
    y: node.y ?? 0,
    w: el.offsetWidth,
    h: el.offsetHeight,
    absolute: isAbsolute(doc, id),
    t: transformOf(node),
    toParent: invert(parentMatrix(el)),
    world0: worldRectOfEl(el),
    aligned: isIdentity(linearMatrixOf(el)),
    limits: sizeLimits(node),
    constraints: constraintCtxOf(doc, id, el),
    mirrors: MIRRORED.has(node.type),
  };
}

/** Signo del tirador por eje: −1 = borde de inicio (w/n), 1 = borde final (e/s), 0 = no lo toca. */
export const handleSign = (h: Handle): { x: -1 | 0 | 1; y: -1 | 0 | 1 } => ({
  x: h.includes("w") ? -1 : h.includes("e") ? 1 : 0,
  y: h.includes("n") ? -1 : h.includes("s") ? 1 : 0,
});

/**
 * Bordes que se imantan (D5): los que mueve el tirador; con Mayús en una esquina, solo el del eje que manda
 * (mayor cambio relativo, la misma regla que `resizeBox`). `delta` en los ejes de `box`.
 */
export function snapEdgesFor(box: Box, handle: Handle, delta: Point, keepRatio: boolean, fromCenter: boolean): SnapEdges {
  const s = handleSign(handle);
  const edges: SnapEdges = {};
  let useX = s.x !== 0;
  let useY = s.y !== 0;
  if (keepRatio && useX && useY && box.w >= 1 && box.h >= 1) {
    const k = fromCenter ? 2 : 1;
    const widthLeads = Math.abs(s.x * delta.x * k) / box.w >= Math.abs(s.y * delta.y * k) / box.h;
    useX = widthLeads;
    useY = !widthLeads;
  }
  if (useX) edges.x = s.x < 0 ? "min" : "max";
  if (useY) edges.y = s.y < 0 ? "min" : "max";
  return edges;
}

/**
 * Corrige un delta del mundo con el imán: redimensiona `box` (alineada a los ejes) sin redondeo, imanta los
 * bordes del tirador y devuelve el delta que lleva el borde arrastrado a su sitio imantado.
 */
export function snapDelta(box: WorldRect, handle: Handle, delta: Point, mods: Mods, snap: SnapFn, across = false): { delta: Point; guides: WorldGuide[] } {
  const s = handleSign(handle);
  const k = mods.alt ? 2 : 1;
  const edges = snapEdgesFor(box, handle, delta, mods.shift, mods.alt);
  if (!edges.x && !edges.y) return { delta, guides: [] };
  // Caja provisional: el borde arrastrado sigue al puntero; con Alt el opuesto se refleja.
  const w = box.w + s.x * delta.x * k;
  const h = box.h + s.y * delta.y * k;
  const x = s.x < 0 ? box.x + delta.x : mods.alt ? box.x - s.x * delta.x : box.x;
  const y = s.y < 0 ? box.y + delta.y : mods.alt ? box.y - s.y * delta.y : box.y;
  const moved = { x, y, w: Math.max(1, w), h: Math.max(1, h) };
  // Pasado el borde opuesto, el que sigue al puntero es el del otro lado.
  if (across && w < 0) { moved.x = x + w; moved.w = -w; if (edges.x) edges.x = edges.x === "max" ? "min" : "max"; }
  if (across && h < 0) { moved.y = y + h; moved.h = -h; if (edges.y) edges.y = edges.y === "max" ? "min" : "max"; }
  const r = snap(moved, edges);
  const out = { ...delta };
  if (edges.x === "max") out.x += r.box.x + r.box.w - (moved.x + moved.w);
  if (edges.x === "min") out.x += r.box.x - moved.x;
  if (edges.y === "max") out.y += r.box.y + r.box.h - (moved.y + moved.h);
  if (edges.y === "min") out.y += r.box.y - moved.y;
  return { delta: out, guides: r.guides };
}

/**
 * Vista previa del redimensionado (spec 014 · D2–D5): el ancla (lo opuesto al tirador o, con Alt, el centro)
 * queda fija en el padre y solo se escriben los ejes tocados. El tamaño respeta mín./máx. y, en un frame con
 * hijos libres, `children` lleva sus patches de constraints (spec 015 · D7); en un grupo, los de escala y el patch
 * sin width/height (spec 016 · D6). Imanes solo si la cadena no gira (`aligned`)
 * y se pasa `snap`. Alt se ignora en auto layout (el flujo coloca la caja).
 */
export function resizePatch(
  d: ResizeDrag,
  world: Point,
  mods: Mods,
  snap?: SnapFn,
  round?: (v: number) => number,
): { patch: Partial<NodeProps>; guides: WorldGuide[]; children: Record<string, Partial<NodeProps>> } {
  const start = { x: d.x, y: d.y, w: d.w, h: d.h };
  let worldDelta = { x: world.x - d.start.x, y: world.y - d.start.y };
  const m = { ...mods, alt: mods.alt && d.absolute };
  let guides: WorldGuide[] = [];
  if (snap && !m.noSnap && d.aligned) {
    const s = snapDelta(d.world0, d.handle, worldDelta, m, snap, d.absolute);
    worldDelta = s.delta;
    guides = s.guides;
  }
  const { patch: box, crossed } = resizeAcross(start, d.t, d.handle, apply(d.toParent, worldDelta), {
    absolute: d.absolute,
    keepRatio: m.shift,
    fromCenter: m.alt,
    limits: d.limits,
    round,
  });
  const patch: Partial<NodeProps> & typeof box = box;
  // Un dibujo se voltea al cruzar; un texto o una pantalla solo cambian de lado.
  if (d.mirrors && crossed.x) patch.flipX = !d.t.flipX;
  if (d.mirrors && crossed.y) patch.flipY = !d.t.flipY;
  // Constraints (spec 015 · D6): el eje no tocado conserva el tamaño del inicio.
  const children = childPatches(d.constraints, d.id, { w: patch.width ?? d.w, h: patch.height ?? d.h });
  // Un grupo escala su contenido (spec 016 · D6): su patch lleva solo x/y.
  return { patch: d.constraints?.group ? withoutSize(patch) : patch, guides, children };
}

export function startRotate(doc: JavDocument, id: string, client: Point): RotateDrag | null {
  const node = findResolved(doc, id);
  const el = nodeEl(id);
  if (!node || !el) return null;
  const r = el.getBoundingClientRect();
  // Toda rotación y volteo va alrededor del centro: el del AABB es el de la caja.
  const center = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  const r0 = normalizeRotation(transformOf(node).rotation ?? 0);
  return {
    kind: "rotate",
    id,
    center,
    start: client,
    angle0: pointerAngle(center, client),
    r0,
    flippedParent: isFlipped(parentMatrix(el)),
    moved: false,
    rotation: r0,
  };
}

/** Actualiza el arrastre de rotación; devuelve `null` mientras el puntero no se haya movido 2 px. */
export function rotateTo(d: RotateDrag, client: Point, shift: boolean): number | null {
  if (!d.moved && Math.hypot(client.x - d.start.x, client.y - d.start.y) < 2) return null;
  d.moved = true;
  d.rotation = rotationFromDrag(d.r0, d.angle0, pointerAngle(d.center, client), d.flippedParent, shift);
  return d.rotation;
}
