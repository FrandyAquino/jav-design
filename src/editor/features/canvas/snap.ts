/**
 * Imanes del canvas (spec 014 · D5): alinear lo que se mueve o se redimensiona con los bordes y centros
 * de los hermanos visibles y del padre. Puro: la recogida de rectángulos (DOM) la hace `Canvas`.
 * Todo en coordenadas del mundo; `Canvas` pasa las guías a pantalla.
 */

export type WorldRect = { x: number; y: number; w: number; h: number };
/** Guía en el mundo: línea vertical (`w = 0`) u horizontal (`h = 0`). */
export type WorldGuide = WorldRect;

export interface SnapTargets {
  xs: { v: number; r: WorldRect }[];
  ys: { v: number; r: WorldRect }[];
}

/** Umbral de los imanes en px de pantalla (en el mundo: `SNAP_PX / zoom`). */
export const SNAP_PX = 6;

/** Bordes y centros de cada rectángulo, por eje. */
export function snapTargetsFrom(rects: WorldRect[]): SnapTargets {
  return {
    xs: rects.flatMap((r) => [r.x, r.x + r.w / 2, r.x + r.w].map((v) => ({ v, r }))),
    ys: rects.flatMap((r) => [r.y, r.y + r.h / 2, r.y + r.h].map((v) => ({ v, r }))),
  };
}

type Hit = { delta: number; v: number; r: WorldRect };

/** El objetivo más cercano a alguno de los rasgos dentro del umbral (empate: el primero). */
function best(features: number[], cands: SnapTargets["xs"], limit: number): Hit | null {
  let hit: Hit | null = null;
  for (const f of features) for (const c of cands) {
    const delta = c.v - f;
    if (Math.abs(delta) <= limit && (!hit || Math.abs(delta) < Math.abs(hit.delta))) hit = { delta, v: c.v, r: c.r };
  }
  return hit;
}

/** Guía vertical en `x = v` que abarca la caja y el objetivo. */
function vGuide(v: number, box: WorldRect, r: WorldRect): WorldGuide {
  const top = Math.min(box.y, r.y);
  const bottom = Math.max(box.y + box.h, r.y + r.h);
  return { x: v, y: top, w: 0, h: bottom - top };
}

/** Guía horizontal en `y = v` que abarca la caja y el objetivo. */
function hGuide(v: number, box: WorldRect, r: WorldRect): WorldGuide {
  const left = Math.min(box.x, r.x);
  const right = Math.max(box.x + box.w, r.x + r.w);
  return { x: left, y: v, w: right - left, h: 0 };
}

/**
 * Imán al mover (comportamiento histórico de `Canvas`): bordes y centro de la caja movida contra los
 * objetivos; devuelve el desplazamiento corregido (redondeado con `round`, enteros por defecto) y las guías.
 */
export function snapMove(
  box: WorldRect,
  dx: number,
  dy: number,
  targets: SnapTargets,
  limit: number,
  round: (v: number) => number = Math.round,
): { dx: number; dy: number; guides: WorldGuide[] } {
  const moved = { x: box.x + dx, y: box.y + dy, w: box.w, h: box.h };
  const hx = best([moved.x, moved.x + moved.w / 2, moved.x + moved.w], targets.xs, limit);
  const hy = best([moved.y, moved.y + moved.h / 2, moved.y + moved.h], targets.ys, limit);
  const ndx = dx + (hx?.delta ?? 0);
  const ndy = dy + (hy?.delta ?? 0);
  const final = { x: box.x + ndx, y: box.y + ndy, w: box.w, h: box.h };
  const guides: WorldGuide[] = [];
  if (hx) guides.push(vGuide(hx.v, final, hx.r));
  if (hy) guides.push(hGuide(hy.v, final, hy.r));
  return { dx: round(ndx), dy: round(ndy), guides };
}

/** Bordes que mueve un tirador: `min` = izquierdo/superior, `max` = derecho/inferior. */
export interface SnapEdges {
  x?: "min" | "max";
  y?: "min" | "max";
}

/** Imanta un eje de la caja; `null` si no hay objetivo o dejaría la caja por debajo de 1 px. */
function snapAxis(
  start: number,
  size: number,
  edge: "min" | "max",
  cands: SnapTargets["xs"],
  limit: number,
  mirror: boolean,
): { start: number; size: number; hit: Hit } | null {
  const hit = best([edge === "min" ? start : start + size], cands, limit);
  if (!hit) return null;
  const d = hit.delta;
  let next: { start: number; size: number };
  if (edge === "max") next = mirror ? { start: start - d, size: size + 2 * d } : { start, size: size + d };
  else next = mirror ? { start: start + d, size: size - 2 * d } : { start: start + d, size: size - d };
  return next.size < 1 ? null : { ...next, hit };
}

/**
 * Imán al redimensionar: solo los bordes que mueve el tirador (`edges`) se imantan al objetivo más
 * cercano dentro de `limit`; el resto de la caja no cambia. Con `mirror` (Alt, desde el centro) el
 * borde opuesto se mueve lo mismo en sentido contrario. Sin redondeo: `Canvas` lo convierte a delta
 * y vuelve a llamar a `resizeBox`.
 */
export function snapResize(
  box: WorldRect,
  edges: SnapEdges,
  targets: SnapTargets,
  limit: number,
  mirror = false,
): { box: WorldRect; guides: WorldGuide[] } {
  const out = { ...box };
  const sx = edges.x ? snapAxis(box.x, box.w, edges.x, targets.xs, limit, mirror) : null;
  const sy = edges.y ? snapAxis(box.y, box.h, edges.y, targets.ys, limit, mirror) : null;
  if (sx) {
    out.x = sx.start;
    out.w = sx.size;
  }
  if (sy) {
    out.y = sy.start;
    out.h = sy.size;
  }
  const guides: WorldGuide[] = [];
  if (sx) guides.push(vGuide(sx.hit.v, out, sx.hit.r));
  if (sy) guides.push(hGuide(sy.hit.v, out, sy.hit.r));
  return { box: out, guides };
}

/**
 * Objetivos de las guías manuales de la página (Sprint 6 · A): una guía vertical imanta en x y una horizontal en y.
 * Su rectángulo abarca todo el mundo: la guía de imán se dibuja a lo largo, encima de la propia guía.
 */
export function guideSnapTargets(guides: readonly { axis: "x" | "y"; at: number }[], extent = 100_000): SnapTargets {
  const xs: SnapTargets["xs"] = [];
  const ys: SnapTargets["ys"] = [];
  for (const g of guides) {
    if (g.axis === "x") xs.push({ v: g.at, r: { x: g.at, y: -extent, w: 0, h: 2 * extent } });
    else ys.push({ v: g.at, r: { x: -extent, y: g.at, w: 2 * extent, h: 0 } });
  }
  return { xs, ys };
}

/** Une objetivos (hermanos, contenedor, columnas, guías). */
export const mergeTargets = (...all: (SnapTargets | null | undefined)[]): SnapTargets | null => {
  const list = all.filter((t): t is SnapTargets => !!t);
  if (!list.length) return null;
  return { xs: list.flatMap((t) => t.xs), ys: list.flatMap((t) => t.ys) };
};
