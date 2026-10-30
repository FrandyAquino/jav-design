import { apply, invert, isFlipped, normalizeRotation, resizeRotated, type Corner, type Mat2, type TransformProps } from "../../../core/model/transform.ts";
import type { JavDocument, NodeProps } from "../../../core/model/types.ts";
import { locate } from "../../../core/model/tree.ts";
import { findResolved } from "../../../core/render/resolve.ts";
import { isAbsolute } from "../../lib/doc.ts";
import { linearMatrixOf, nodeEl } from "../../lib/dom.ts";
import { pointerAngle, rotationFromDrag } from "./handleModel.ts";

/** Arrastres que transforman un nodo desde la caja de selección: redimensionar (D7) y rotar (D6). */

type Point = { x: number; y: number };

export type ResizeDrag = {
  kind: "resize";
  handle: Corner;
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

/** Matriz lineal acumulada de los ancestros del nodo (sin la suya); identidad en una raíz. */
function parentMatrix(el: HTMLElement): Mat2 {
  const parent = el.parentElement?.closest("[data-jav-id], [data-jav-world]");
  return parent && !parent.hasAttribute("data-jav-world") ? linearMatrixOf(parent) : IDENTITY;
}

const transformOf = (n: { rotation?: unknown; flipX?: unknown; flipY?: unknown }): TransformProps => ({
  rotation: typeof n.rotation === "number" && Number.isFinite(n.rotation) ? n.rotation : undefined,
  flipX: n.flipX === true || undefined,
  flipY: n.flipY === true || undefined,
});

export function startResize(doc: JavDocument, id: string, handle: Corner, world: Point): ResizeDrag | null {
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
  };
}

/** Patch de vista previa del redimensionado: la esquina local opuesta queda fija en el padre. */
export function resizePatch(d: ResizeDrag, world: Point): Partial<NodeProps> {
  const delta = apply(d.toParent, { x: world.x - d.start.x, y: world.y - d.start.y });
  return resizeRotated({ x: d.x, y: d.y, w: d.w, h: d.h }, d.t, d.handle, delta, d.absolute);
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
