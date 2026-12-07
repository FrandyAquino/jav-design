import type { JavDocument, JavNode } from "../../../../core/model/types.ts";
import type { WorldBox } from "../../../lib/canvasMount.ts";
import { componentDeps, type NodeLookup } from "../cullModel.ts";

/**
 * Spike LOD «lienzo alejado» (docs/perf/ULTRAREVIEW.md · §6, F4). Por debajo de `LOD_ZOOM`, las raíces sin interacción
 * se pintan desde un mapa de bits cacheado (rasterizado una vez desde su DOM) y su DOM se desmonta. Rama descartable.
 */

/** Por debajo de este zoom el lienzo usa mapas de bits (a 2× de densidad, 0,125 × 2 = `LOD_SCALE`: 1:1 en el umbral). */
export const LOD_ZOOM = 0.125;
/** Escala de rasterizado de los mapas de bits (píxeles por unidad del mundo). */
export const LOD_SCALE = 0.25;
/** Lado de una tesela compuesta, en unidades del mundo (1024 px a `LOD_SCALE`). */
export const TILE_WORLD = 4096;
/** Raíces con mapa de bits que se montan por frame al acercarse por encima de `LOD_ZOOM` (el resto sigue en mapa de bits). */
export const LOD_MOUNT_BUDGET = 24;
/** Raíces por lote de rasterizado: una sola imagen SVG por lote amortiza las hojas de estilo. */
export const BATCH_ROOTS = 120;

/** Lo que hace válidos los píxeles de una raíz: identidad del nodo y de todo lo que su render lee del documento. */
export interface PixelDeps {
  node: JavNode;
  components: ReadonlyMap<string, JavNode>;
  missing: readonly string[];
  variables: unknown;
  themes: unknown;
  fonts: unknown;
}

export function pixelDeps(doc: JavDocument, root: JavNode, byId: NodeLookup): PixelDeps {
  const components = new Map<string, JavNode>();
  const missing: string[] = [];
  for (const [id, n] of componentDeps(root, byId)) {
    if (n) components.set(id, n);
    else missing.push(id);
  }
  return { node: root, components, missing, variables: doc.variables, themes: doc.themes, fonts: doc.fonts ?? null };
}

/** Más estricto que `depsValid` (geometría): cualquier cambio de pintura invalida el mapa de bits. */
export function pixelsValid(prev: PixelDeps, doc: JavDocument, root: JavNode, byId: NodeLookup): boolean {
  if (prev.node !== root || prev.variables !== doc.variables || prev.themes !== doc.themes || prev.fonts !== (doc.fonts ?? null)) return false;
  for (const [id, n] of prev.components) if (byId.get(id) !== n) return false;
  for (const id of prev.missing) if (byId.get(id) !== undefined) return false;
  return true;
}

export const intersects = (a: WorldBox, b: WorldBox) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export function unionBox(boxes: readonly WorldBox[]): WorldBox | null {
  if (!boxes.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of boxes) {
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Lotes de raíces vecinas (orden de lectura): cada lote se rasteriza como una sola región del mundo. */
export function batches<T extends { box: WorldBox }>(items: readonly T[], size = BATCH_ROOTS): T[][] {
  const sorted = [...items].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  const out: T[][] = [];
  for (let i = 0; i < sorted.length; i += size) out.push(sorted.slice(i, i + size));
  return out;
}

/** Teselas (clave `tx,ty`) que toca una caja del mundo. */
export function tilesOf(box: WorldBox): string[] {
  const out: string[] = [];
  const tx0 = Math.floor(box.x / TILE_WORLD), tx1 = Math.floor((box.x + box.w - 1e-6) / TILE_WORLD);
  const ty0 = Math.floor(box.y / TILE_WORLD), ty1 = Math.floor((box.y + box.h - 1e-6) / TILE_WORLD);
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) out.push(`${tx},${ty}`);
  return out;
}

export function tileBox(key: string): WorldBox {
  const [tx, ty] = key.split(",").map(Number) as [number, number];
  return { x: tx * TILE_WORLD, y: ty * TILE_WORLD, w: TILE_WORLD, h: TILE_WORLD };
}

/** Raíz pintada en el mapa de bits bajo un punto del mundo: la última en orden de pintado gana, como en el DOM. */
export function rootAt(order: readonly string[], boxes: ReadonlyMap<string, WorldBox>, x: number, y: number): string | null {
  for (let i = order.length - 1; i >= 0; i--) {
    const b = boxes.get(order[i]!);
    if (b && x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) return order[i]!;
  }
  return null;
}
