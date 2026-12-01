import type { PageGuide } from "../../../core/model/types.ts";
import { MAX_PAGE_GUIDES, PageGuidesSchema } from "../../../core/model/canvasGuides.ts";
import type { Op } from "../../../core/operations/ops.ts";

/**
 * Reglas y guías del lienzo (Sprint 6 · A). Puro: marcas de las reglas según zoom y desplazamiento, coordenadas
 * pantalla ↔ mundo de una guía y las listas nuevas que se envían con `updatePage` (un lote, un ⌘Z).
 * Convención: `axis: "x"` es una línea vertical; se saca de la regla izquierda y su marca va en la de arriba.
 */

/** Grosor de las reglas en px de pantalla. */
export const RULER_SIZE = 20;

/** Un gesto no puede trasladarse a otro documento/página ni pisar guías cambiadas entretanto. */
export function sameGuideContext(start: { docId: string; pageId: string; base: readonly PageGuide[] }, docId: string, pageId: string | undefined, guides: readonly PageGuide[]): boolean {
  return start.docId === docId && start.pageId === pageId && start.base.length === guides.length && start.base.every((g, i) => g.axis === guides[i]!.axis && g.at === guides[i]!.at);
}
/** Separación mínima entre números de la regla, en px de pantalla. */
export const RULER_LABEL_PX = 60;
/** Separación mínima entre marcas menores, en px de pantalla. */
const MINOR_PX = 6;
/** Pasos «redondos» de las reglas (unidades del mundo). */
const NICE = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 50000, 100000] as const;

export interface RulerTick {
  /** Posición en px de pantalla desde el borde del viewport. */
  pos: number;
  value: number;
  /** Marca mayor: lleva número. */
  major: boolean;
}

/** Paso con número: el menor «redondo» que deja al menos `RULER_LABEL_PX` px de pantalla entre números. */
export function rulerStep(zoom: number): number {
  const z = zoom > 0 && Number.isFinite(zoom) ? zoom : 1;
  return NICE.find((s) => s * z >= RULER_LABEL_PX) ?? NICE[NICE.length - 1]!;
}

/** Subdivisión del paso: 10, 5 o 2 partes, la más fina que deja `MINOR_PX` entre marcas (o ninguna). */
export function rulerMinor(step: number, zoom: number): number {
  for (const parts of [10, 5, 2]) if ((step / parts) * zoom >= MINOR_PX && Number.isInteger(step / parts)) return step / parts;
  return step;
}

/**
 * Marcas visibles de una regla de `length` px cuyo origen del mundo está en `offset` px (`camera.x` o `camera.y`).
 * El número de marcas está acotado por `length / MINOR_PX`, así que nunca crece con el zoom.
 */
export function rulerTicks(offset: number, zoom: number, length: number): RulerTick[] {
  if (!(zoom > 0) || !(length > 0)) return [];
  const step = rulerStep(zoom);
  const minor = rulerMinor(step, zoom);
  const first = Math.ceil(-offset / zoom / minor);
  const last = Math.floor((length - offset) / zoom / minor);
  const out: RulerTick[] = [];
  for (let i = first; i <= last; i++) {
    const value = i * minor;
    // `+ 0` evita «-0» en el número de la marca del origen.
    out.push({ pos: value * zoom + offset, value: value + 0, major: Math.abs(value % step) < 1e-9 });
  }
  return out;
}

/** Número de una marca o guía: hasta dos decimales (coma), separador de miles («1 200») y signo menos tipográfico. */
export function formatRulerValue(v: number): string {
  const n = Math.round(v * 100) / 100 + 0;
  const [int, dec] = String(Math.abs(n)).split(".");
  const s = int!.replace(/\B(?=(\d{3})+(?!\d))/g, " ") + (dec ? `,${dec}` : "");
  return n < 0 ? `−${s}` : s;
}

/** Coordenada del mundo de un punto de pantalla en un eje; redondeada al píxel (o a la centésima sin ajuste a píxeles). */
export function screenToWorld(screen: number, offset: number, zoom: number, pixel: boolean): number {
  const v = (screen - offset) / zoom;
  return pixel ? Math.round(v) : Math.round(v * 100) / 100;
}

export const worldToScreen = (v: number, offset: number, zoom: number): number => v * zoom + offset;

/**
 * Al soltar una guía: se borra si vuelve a la regla de la que sale (la izquierda para `x`, la de arriba para `y`)
 * o sale del viewport. `local` = puntero relativo al viewport.
 */
export function dropRemovesGuide(axis: PageGuide["axis"], local: { x: number; y: number }, size: { w: number; h: number }): boolean {
  if (local.x < 0 || local.y < 0 || local.x > size.w || local.y > size.h) return true;
  return axis === "x" ? local.x < RULER_SIZE : local.y < RULER_SIZE;
}

export const addGuide = (guides: readonly PageGuide[], g: PageGuide): PageGuide[] | null =>
  guides.length >= MAX_PAGE_GUIDES ? null : [...guides, { axis: g.axis, at: g.at }];

export const moveGuide = (guides: readonly PageGuide[], index: number, at: number): PageGuide[] =>
  guides.map((g, i) => (i === index ? { axis: g.axis, at } : g));

export const removeGuide = (guides: readonly PageGuide[], index: number): PageGuide[] => guides.filter((_, i) => i !== index);

/** Op del lote: lista vacía = `null` (sin la clave en la página). */
export const guidesOp = (pageId: string, guides: readonly PageGuide[]): Op => ({
  op: "updatePage",
  page: pageId,
  props: { guides: guides.length ? guides.map((g) => ({ axis: g.axis, at: g.at })) : null },
});

/** Texto accesible de una guía. */
export const guideLabel = (g: PageGuide): string => `Guía ${g.axis === "x" ? "vertical en x" : "horizontal en y"} = ${formatRulerValue(g.at)}`;

export interface GuideContext { docId: string; pageId: string; base: readonly PageGuide[] }
export type GuideEdit = { action: "add"; axis: PageGuide["axis"] } | { action: "set"; index: number; at: number } | { action: "remove"; index: number };

/** Los índices solo identifican la guía mientras la lista sigue siendo la que abrió el campo. */
export function planGuideEdit(origin: GuideContext, current: GuideContext, edit: GuideEdit): Op {
  if (!sameGuideContext(origin, current.docId, current.pageId, current.base)) throw new Error("Las guías o la página cambiaron. Revisa la lista antes de editar.");
  if (edit.action !== "add" && (!Number.isInteger(edit.index) || !current.base[edit.index])) throw new Error("La guía ya no existe.");
  const next = edit.action === "add" ? addGuide(current.base, { axis: edit.axis, at: 0 })
    : edit.action === "remove" ? removeGuide(current.base, edit.index) : moveGuide(current.base, edit.index, edit.at);
  if (!next || !PageGuidesSchema.safeParse(next).success) throw new Error("La posición o el número de guías supera los límites del documento.");
  return guidesOp(current.pageId, next);
}
