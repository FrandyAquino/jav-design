import { apply, invert, multiply, type Mat2 } from "../../core/model/transform.ts";
import type { Bounds } from "../../core/operations/edit.ts";

export type { Mat2 };

export interface ScreenRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/*
 * `nodeEl` se llama varias veces por movimiento de puntero (reordenar, hover, imanes): un `querySelector` sobre el
 * mundo recorre miles de elementos (3,3 ms por movimiento con 13.335 nodos, plan de rendimiento 2026-11-28 · C6).
 * Caché por id, válida mientras no cambie la estructura del mundo: un MutationObserver (hijos y `data-jav-id`,
 * nunca estilos) la vacía, y `takeRecords()` la vacía también si la mutación es de esta misma tarea.
 * Mismo resultado que el `querySelector`: el primer elemento con ese id, o `null`.
 */
let world: HTMLElement | null = null;
let observer: MutationObserver | null = null;
const byId = new Map<string, HTMLElement | null>();

export function worldEl(): HTMLElement | null {
  if (world?.isConnected) return world;
  observer?.disconnect();
  observer = null;
  byId.clear();
  world = document.querySelector<HTMLElement>("[data-jav-world]");
  if (world && typeof MutationObserver !== "undefined") {
    observer = new MutationObserver(() => byId.clear());
    observer.observe(world, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-jav-id"] });
  }
  return world;
}

export function nodeEl(id: string): HTMLElement | null {
  const w = worldEl();
  if (!w) return null;
  if (!observer) return w.querySelector<HTMLElement>(`[data-jav-id="${CSS.escape(id)}"]`);
  if (observer.takeRecords().length) byId.clear();
  if (byId.has(id)) return byId.get(id)!;
  const el = w.querySelector<HTMLElement>(`[data-jav-id="${CSS.escape(id)}"]`);
  byId.set(id, el);
  return el;
}

/** Tamaño de una capa montada en sus propios ejes: sin giros ni zoom. */
export function layoutSize(id: string): { w: number; h: number } | undefined {
  const el = nodeEl(id);
  return el ? { w: el.offsetWidth, h: el.offsetHeight } : undefined;
}

/**
 * Elementos de las raíces de la página, en una sola pasada por los hijos directos del mundo. Con ids
 * únicos, el hijo directo es justo lo que devolvería `nodeEl` (el primero en orden de documento), pero
 * sin un `querySelector` sobre todo el lienzo por raíz: con miles de raíces eso era O(raíces × DOM)
 * en cada frame del Overlay.
 */
export function rootElements(world: Pick<Element, "children"> | null = worldEl()): Map<string, HTMLElement> {
  const out = new Map<string, HTMLElement>();
  if (!world) return out;
  for (const child of world.children) {
    const id = child.getAttribute("data-jav-id");
    if (id && !out.has(id)) out.set(id, child as HTMLElement);
  }
  return out;
}

/** Ids desde el nodo de primer nivel hasta el más profundo bajo el elemento. */
export function idPath(target: Element | null): string[] {
  const path: string[] = [];
  let el = target?.closest<HTMLElement>("[data-jav-id]") ?? null;
  while (el && !el.hasAttribute("data-jav-world")) {
    const id = el.getAttribute("data-jav-id");
    if (id) path.unshift(id);
    el = el.parentElement?.closest<HTMLElement>("[data-jav-id], [data-jav-world]") ?? null;
  }
  return path;
}

export function parentIdOf(id: string): string | null {
  const path = idPath(nodeEl(id));
  return path.length > 1 ? path[path.length - 2] : null;
}

/** Caja medida: AABB visual en el padre; `inner` = caja sin transformar, solo si hay rotación/volteo en la cadena. */
export type MeasuredBounds = Bounds & { inner?: Bounds };

/** Caja orientada en px de pantalla (relativa al contenedor): centro, tamaño sin transformar y matriz lineal acumulada. */
export interface OrientedRect {
  cx: number;
  cy: number;
  w: number;
  h: number;
  m: Mat2;
}

const identity = (): Mat2 => [1, 0, 0, 1];
const EPS = 1e-9;

const isIdentity = (m: Mat2) => Math.abs(m[0] - 1) < EPS && Math.abs(m[1]) < EPS && Math.abs(m[2]) < EPS && Math.abs(m[3] - 1) < EPS;

/**
 * Parte lineal de un `transform` computado. `getComputedStyle` siempre lo serializa como `none`,
 * `matrix(a, b, c, d, e, f)` o `matrix3d(…16)`; se lee a mano para no depender de `DOMMatrix`
 * (las pruebas corren en Node). Cualquier otra cosa cuenta como identidad.
 */
export function linearOfTransform(transform: string): Mat2 {
  const m = /^matrix(3d)?\(([^)]*)\)$/.exec(transform.trim());
  if (!m) return identity();
  const v = m[2].split(",").map(Number);
  if (v.some((n) => !Number.isFinite(n))) return identity();
  if (m[1]) return v.length === 16 ? [v[0], v[1], v[4], v[5]] : identity();
  return v.length === 6 ? [v[0], v[1], v[2], v[3]] : identity();
}

/**
 * Parte lineal acumulada de los `transform` computados del nodo y de sus ancestros con `data-jav-id`
 * (hasta el mundo, que no cuenta: el zoom de la cámara queda fuera). Sin transformaciones, identidad.
 */
export function linearMatrixOf(el: Element): Mat2 {
  let acc: Mat2 = identity();
  let cur: Element | null = el.closest("[data-jav-id]");
  while (cur && !cur.hasAttribute("data-jav-world")) {
    if (cur.hasAttribute("data-jav-id")) acc = multiply(linearOfTransform(getComputedStyle(cur).transform), acc);
    cur = cur.parentElement?.closest("[data-jav-id], [data-jav-world]") ?? null;
  }
  return acc;
}

/**
 * Caja orientada del nodo en px de pantalla relativos a `container`. El centro del AABB es el de la
 * caja (toda rotación/volteo va alrededor del centro); `w/h` = tamaño sin transformar con el zoom.
 * Sin transformaciones coincide con `rectIn` y `m = [1, 0, 0, 1]`.
 */
export function orientedRect(el: HTMLElement, container: DOMRect, zoom: number): OrientedRect {
  const r = el.getBoundingClientRect();
  return {
    cx: r.left + r.width / 2 - container.left,
    cy: r.top + r.height / 2 - container.top,
    w: el.offsetWidth * zoom,
    h: el.offsetHeight * zoom,
    m: linearMatrixOf(el),
  };
}

/**
 * Caja de un elemento en coordenadas locales de su padre (unidades del canvas, sin zoom). Son coordenadas
 * del contenido: si el padre es un frame desplazado, se suma su scroll (spec 017 · D9; sin scroll, +0).
 */
function measure(el: HTMLElement, parent: HTMLElement, zoom: number): MeasuredBounds {
  const r = el.getBoundingClientRect();
  const p = parent.getBoundingClientRect();
  const sx = parent.scrollLeft || 0;
  const sy = parent.scrollTop || 0;
  const box: MeasuredBounds = { x: (r.left - p.left) / zoom + sx, y: (r.top - p.top) / zoom + sy, w: r.width / zoom, h: r.height / zoom };
  if (isIdentity(linearMatrixOf(el))) return box;
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  // Centro del nodo en el sistema local del padre: si el padre (o un ancestro) gira, se deshace su
  // matriz alrededor del centro del padre. Sin transformación arriba, es el centro del AABB.
  const dx = (r.left + r.width / 2 - (p.left + p.width / 2)) / zoom;
  const dy = (r.top + r.height / 2 - (p.top + p.height / 2)) / zoom;
  const pm = parent.hasAttribute("data-jav-id") ? linearMatrixOf(parent) : identity();
  let cx = box.x + box.w / 2;
  let cy = box.y + box.h / 2;
  if (!isIdentity(pm) && Math.abs(pm[0] * pm[3] - pm[1] * pm[2]) > EPS) {
    const local = apply(invert(pm), { x: dx, y: dy });
    // Sin giro en el padre, cx/cy salen de `box` (ya con scroll); aquí parten de la vista del padre.
    cx = parent.offsetWidth / 2 + local.x + sx;
    cy = parent.offsetHeight / 2 + local.y + sy;
  }
  box.inner = { x: cx - w / 2, y: cy - h / 2, w, h };
  return box;
}

/**
 * Caja de un nodo en coordenadas locales de su padre (unidades del canvas, sin zoom): la AABB visual
 * (alinear, distribuir, imanes) y, si el nodo o un ancestro está girado o volteado, `inner`.
 */
export function localBounds(id: string, zoom: number): MeasuredBounds | null {
  const el = nodeEl(id);
  if (!el) return null;
  const parent = el.parentElement?.closest<HTMLElement>("[data-jav-id], [data-jav-world]");
  if (!parent) return null;
  return measure(el, parent, zoom);
}

export function boundsOf(ids: string[], zoom: number): Record<string, MeasuredBounds> {
  const out: Record<string, MeasuredBounds> = {};
  for (const id of ids) {
    const b = localBounds(id, zoom);
    if (b) out[id] = b;
  }
  return out;
}

export function rectIn(el: Element, container: DOMRect): ScreenRect {
  const r = el.getBoundingClientRect();
  return { x: r.left - container.left, y: r.top - container.top, w: r.width, h: r.height };
}

/**
 * Tamaño sin transformar (`offsetWidth/offsetHeight`, unidades del canvas) de cada descendiente de
 * `rootId` con elemento en el canvas (spec 015 · D7: contexto de constraints medido al empezar un
 * redimensionado). El propio `rootId` no sale. Los internos de instancia (`inst/hijo`) se saltan: su
 * contenido es del componente y no sigue constraints. Los ocultos (`offsetParent === null`) tampoco: medirían 0.
 * Sin elemento, `{}`.
 */
export function measureSubtree(rootId: string): Record<string, { w: number; h: number }> {
  const out: Record<string, { w: number; h: number }> = {};
  const root = nodeEl(rootId);
  if (!root) return out;
  for (const el of root.querySelectorAll<HTMLElement>("[data-jav-id]")) {
    const id = el.getAttribute("data-jav-id");
    if (!id || id === rootId || id.includes("/") || Object.hasOwn(out, id)) continue;
    // Oculto (o con un ancestro oculto) mide 0: sin medida, el hijo usa su width/height (constraints.ts).
    if (el.offsetParent === null) continue;
    out[id] = { w: el.offsetWidth, h: el.offsetHeight };
  }
  return out;
}
