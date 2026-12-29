/**
 * Núcleo puro del panel Librerías: a dónde va un componente o icono al insertarlo
 * (clic o soltar) y búsqueda. Sin DOM: el editor aporta las cajas medidas (`rectOf`).
 * Coordenadas "mundo" = unidades del canvas sin zoom.
 */
import { foldText } from "../model/text.ts";
import { isFreeChild } from "../model/layout.ts";
import { isSlotFrame, parseSlotRef, slotHostId } from "../model/slots.ts";
import { locate, walk } from "../model/tree.ts";
import { findResolved } from "../render/resolve.ts";
import type { JavDocument, JavNode } from "../model/types.ts";

export interface Point {
  x: number;
  y: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Desplazamiento del contenido (scrollLeft/scrollTop) si el nodo es un frame con scroll; 0 si falta. */
  scrollX?: number;
  scrollY?: number;
}
export interface InsertionTarget {
  /** null = raíz. */
  parent: string | null;
  /** Solo en auto layout (undefined = al final). */
  index?: number;
  /** Solo en frame libre o raíz, relativos al padre, redondeados. */
  x?: number;
  y?: number;
  /** Línea de inserción en mundo (w=0 u h=0), solo auto layout. */
  marker?: Rect;
}

type Size = { w: number; h: number };
type RectOf = (id: string) => Rect | null;

/** Ids de los componentes que `ref` usa, directa o transitivamente (incluido él mismo). */
function usedComponents(doc: JavDocument, ref: string): Set<string> {
  const seen = new Set<string>();
  const queue = [ref];
  while (queue.length) {
    const id = queue.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = locate(doc, id)?.node;
    if (!node) continue;
    walk([node], (n) => {
      if (n.type === "instance" && n.ref && !seen.has(n.ref)) queue.push(n.ref);
    });
  }
  return seen;
}

/** ¿Puede `parentId` recibir una instancia de `ref`? */
export function canContain(doc: JavDocument, parentId: string, ref?: string): boolean {
  // Slot de una instancia (spec 030 · D3): `inst/slot` recibe contenido; el ciclo se mira desde la instancia.
  const slot = parentId.includes("/") ? parseSlotRef(doc, parentId) : null;
  if (parentId.includes("/") && !slot) return false;
  const found = locate(doc, slot ? slot.inst.id : parentId);
  if (!found) return false;
  // Un slot del componente se deja vacío: lo que se suelta encima va al contenedor de fuera.
  if (!slot && (found.node.type !== "frame" || isSlotFrame(found.node))) return false;
  if (!ref) return true;
  // Si el padre (o un ancestro) es un componente que `ref` ya usa, la instancia crearía un ciclo.
  const used = usedComponents(doc, ref);
  let cur: JavNode | null = found.node;
  while (cur) {
    if (cur.reusable && used.has(cur.id)) return false;
    cur = locate(doc, cur.id)?.parent ?? null;
  }
  return true;
}

const isFlow = (n: JavNode) => (n.layout ?? "none") !== "none";

/** Destino dentro de `parent` (frame ya validado) según el punto de referencia. */
function placeIn(parent: JavNode, point: Point, size: Size, rectOf: RectOf): InsertionTarget {
  if (!isFlow(parent)) {
    const origin = rectOf(parent.id) ?? { x: 0, y: 0, w: 0, h: 0 };
    // x/y de los hijos son del contenido, no de la vista: en un frame desplazado se suma su scroll (spec 017 · D9).
    const sx = origin.scrollX ?? 0;
    const sy = origin.scrollY ?? 0;
    return { parent: parent.id, x: Math.round(point.x - size.w / 2 - origin.x + sx), y: Math.round(point.y - size.h / 2 - origin.y + sy) };
  }
  // Auto layout: mismo criterio que reorderTarget del canvas (primer hijo visible cuyo centro supera el punto).
  // Limitaciones conocidas:
  // - `wrap` se trata como un solo eje (el del layout); con varias filas el índice puede no ser el esperado.
  // - Los hijos `absolute` están fuera del flujo (`isFreeChild`): se saltan para el índice y la línea de inserción.
  // - Los hijos `visible:false` no tienen caja: se saltan al medir, pero `index` se calcula sobre la lista completa
  //   (el elemento queda justo antes del siguiente hijo visible, después de los ocultos que lo preceden).
  const horizontal = parent.layout === "horizontal";
  const kids = parent.children ?? [];
  const rects = kids.filter((k) => k.visible !== false && !isFreeChild(k, parent)).map((k) => ({ id: k.id, r: rectOf(k.id) }));
  for (const { id, r } of rects) {
    if (!r) continue;
    const mid = horizontal ? r.x + r.w / 2 : r.y + r.h / 2;
    if ((horizontal ? point.x : point.y) < mid) {
      return {
        parent: parent.id,
        index: kids.findIndex((k) => k.id === id),
        marker: horizontal ? { x: r.x, y: r.y, w: 0, h: r.h } : { x: r.x, y: r.y, w: r.w, h: 0 },
      };
    }
  }
  const last = [...rects].reverse().find((x) => x.r)?.r;
  const marker = last
    ? horizontal
      ? { x: last.x + last.w, y: last.y, w: 0, h: last.h }
      : { x: last.x, y: last.y + last.h, w: last.w, h: 0 }
    : undefined;
  return { parent: parent.id, ...(marker ? { marker } : {}) };
}

const rootTarget = (point: Point, size: Size): InsertionTarget => ({
  parent: null,
  x: Math.round(point.x - size.w / 2),
  y: Math.round(point.y - size.h / 2),
});

/** Destino al soltar: el frame más profundo de `path` que `canContain`; si ninguno, raíz. */
export function dropTarget(doc: JavDocument, path: string[], point: Point, size: Size, rectOf: RectOf, ref?: string): InsertionTarget {
  for (let i = path.length - 1; i >= 0; i--) {
    const id = path[i];
    if (!canContain(doc, id, ref)) continue;
    return placeIn(containerNode(doc, id)!, point, size, rectOf);
  }
  return rootTarget(point, size);
}

/**
 * Nodo contenedor por id: el frame slot expandido para `inst/slot` (su id ya es `inst/slot`, así que
 * `placeIn` devuelve ese `parent`, `index` dentro del slot y x/y relativos al frame slot); si no, el nodo.
 */
function containerNode(doc: JavDocument, id: string): JavNode | null {
  return id.includes("/") ? findResolved(doc, id) : (locate(doc, id)?.node ?? null);
}

/** Siguiente contenedor hacia fuera: el slot del contenido de un slot; desde un slot, el padre de su instancia. */
function outerOf(doc: JavDocument, id: string): { node: JavNode | null; after: string } {
  const slot = id.includes("/") ? parseSlotRef(doc, id) : null;
  if (slot) return { node: locate(doc, slot.inst.id)?.parent ?? null, after: slot.inst.id };
  const host = slotHostId(doc, id);
  if (host) return { node: findResolved(doc, host), after: id };
  return { node: locate(doc, id)?.parent ?? null, after: id };
}

/** Destino al hacer clic: frame seleccionado → dentro; nodo no frame → su padre, tras él; si no, raíz en `center`. */
export function clickTarget(doc: JavDocument, selection: string[], center: Point, size: Size, rectOf: RectOf, ref?: string): InsertionTarget {
  if (selection.length !== 1) return rootTarget(center, size);
  let candidate: JavNode | null;
  let after: string | null;
  const slotSel = selection[0].includes("/") ? parseSlotRef(doc, selection[0]) : null;
  if (slotSel) {
    // Slot de una instancia seleccionado (spec 030): dentro de él.
    candidate = findResolved(doc, selection[0]);
    after = null;
  } else {
    // Un nodo interno de instancia ("inst/hijo") no admite hijos: se parte de la propia instancia.
    const sel = locate(doc, selection[0].split("/")[0]);
    if (!sel) return rootTarget(center, size);
    if (sel.node.type === "frame") {
      candidate = sel.node;
      after = null;
    } else {
      const outer = outerOf(doc, sel.node.id);
      candidate = outer.node;
      after = outer.after;
    }
  }
  while (candidate && !canContain(doc, candidate.id, ref)) {
    const outer = outerOf(doc, candidate.id);
    after = outer.after;
    candidate = outer.node;
  }
  if (!candidate) return rootTarget(center, size);

  if (isFlow(candidate)) {
    const idx = after ? (candidate.children ?? []).findIndex((c) => c.id === after) : -1;
    return { parent: candidate.id, ...(idx >= 0 ? { index: idx + 1 } : {}) };
  }
  const box = rectOf(candidate.id);
  const inside = !box || (center.x >= box.x && center.x <= box.x + box.w && center.y >= box.y && center.y <= box.y + box.h);
  const point = inside || !box ? center : { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  return placeIn(candidate, point, size, rectOf);
}


/** Búsqueda sin mayúsculas ni tildes; todas las palabras deben aparecer. Query vacía = true. */
export function matchesQuery(text: string, query: string): boolean {
  const words = foldText(query).split(/[\s\-_/]+/).filter(Boolean);
  if (!words.length) return true;
  const hay = foldText(text);
  return words.every((w) => hay.includes(w));
}

export type InsertionMode = "canvas" | "free" | "flow-end" | "flow-after";
export interface InsertionPreview {
  target: InsertionTarget;
  parentName: string | null;
  mode: InsertionMode;
  /** Hermano tras el que se insertará en auto layout. */
  afterName?: string;
}

/**
 * Destino de un clic en Librerías sin medir el lienzo: llama a `clickTarget` (la misma función que inserta),
 * así el padre, el índice y el modo mostrados son los que se usarán. Las cajas solo afectan a x/y, que aquí
 * no se muestran. Al confirmar se vuelve a calcular con el documento y la selección vigentes.
 */
export function previewClickTarget(doc: JavDocument, selection: string[], ref?: string): InsertionPreview {
  const target = clickTarget(doc, selection, { x: 0, y: 0 }, { w: 0, h: 0 }, () => null, ref);
  if (target.parent === null) return { target, parentName: null, mode: "canvas" };
  const parent = containerNode(doc, target.parent);
  const parentName = parent?.name ?? target.parent.split("/").pop() ?? target.parent;
  if (!parent || !isFlow(parent)) return { target, parentName, mode: "free" };
  if (target.index === undefined) return { target, parentName, mode: "flow-end" };
  const after = parent.children?.[target.index - 1];
  return { target, parentName, mode: "flow-after", ...(after ? { afterName: after.name ?? after.id } : {}) };
}

/** Frase en español del destino. Nombres del documento como texto, nunca HTML. */
export function describeInsertion(p: InsertionPreview): { place: string; detail: string } {
  switch (p.mode) {
    case "canvas":
      return { place: "Lienzo de la página", detail: "Centrado en la vista. Selecciona un frame para insertar dentro." };
    case "free":
      return { place: `«${p.parentName}»`, detail: "Layout libre: se centra en la parte visible y puede quedar encima de otras capas. Jav no cambia el layout." };
    case "flow-end":
      return { place: `«${p.parentName}»`, detail: "Al final del auto layout." };
    case "flow-after":
      return { place: `«${p.parentName}»`, detail: p.afterName ? `En el auto layout, después de «${p.afterName}».` : "En el auto layout." };
  }
}
