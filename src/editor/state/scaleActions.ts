import { apply, invert, type Mat2 } from "../../core/model/transform.ts";
import type { Bounds } from "../../core/operations/edit.ts";
import { chunkScaleOps, scaleOps, type ScaleResult } from "../../core/operations/scale.ts";
import { isLocked } from "../lib/doc.ts";
import { linearMatrixOf, nodeEl, worldEl } from "../lib/dom.ts";
import { sendOps, showError } from "../services/net.ts";
import { useEditor } from "./store.ts";
import { pushToast } from "./toasts.ts";

/** Herramienta Escala (spec 014 · D7, D9): enviar el lote «Escalar» y avisar. */

export const SCALE_LABEL = "Escalar";

const IDENTITY: Mat2 = [1, 0, 0, 1];

/** «150 %»: entero o con 1 decimal. */
const percent = (factor: number): string => `${Math.round(factor * 1000) / 10} %`;

/** Aviso tras escalar: «Escalado al 150 %» y, si se desvinculó alguna variable, el recuento. */
export function scaleMessage(factor: number, detached: number): string {
  const base = `Escalado al ${percent(factor)}`;
  if (detached <= 0) return base;
  return detached === 1 ? `${base} · 1 valor de variable pasa a fijo` : `${base} · ${detached} valores de variables pasan a fijos`;
}

/**
 * Envía las ops de una escala (arrastre o campo) y muestra el aviso. Más de `MAX_OPS_EDITOR` capas elegidas no caben en
 * un lote: `chunkScaleOps` las reparte y cada lote sale en orden con el mismo nombre. Sin ops, nada.
 */
export function commitScale(result: ScaleResult, factor: number): boolean {
  if (!result.ops.length) return false;
  for (const lot of chunkScaleOps(result.ops)) sendOps(lot, SCALE_LABEL);
  pushToast({ message: scaleMessage(factor, result.detached), tone: "info", actions: [], duration: 2400, group: "scale" });
  return true;
}

/** Capas de la selección que se pueden escalar: existen en el documento, no bloqueadas ni internas de instancia. */
export function scalableIds(): string[] {
  const { doc, selection } = useEditor.getState();
  if (!doc) return [];
  return selection.filter((id) => !id.includes("/") && !isLocked(doc, id) && !!nodeEl(id));
}

/** Matriz lineal acumulada de los ancestros (sin la del nodo). */
function parentMatrix(el: HTMLElement): Mat2 {
  const parent = el.parentElement?.closest("[data-jav-id], [data-jav-world]");
  return parent && !parent.hasAttribute("data-jav-world") ? linearMatrixOf(parent) : IDENTITY;
}

/**
 * Campo «Escala»: escala la selección con `factor` desde la esquina superior izquierda de la caja común
 * (las AABB visuales en el MUNDO, como el arrastre). Devuelve si envió algo.
 */
export function scaleSelection(factor: number): boolean {
  const { doc, camera } = useEditor.getState();
  if (!doc || !Number.isFinite(factor) || factor <= 0 || factor === 1) return false;
  const vp = worldEl()?.parentElement?.getBoundingClientRect();
  const zoom = camera.zoom || 1;
  const bounds: Record<string, Bounds & { inner?: Bounds }> = {};
  const toParent: Record<string, Mat2> = {};
  let anchor: { x: number; y: number } | null = null;
  for (const id of scalableIds()) {
    const el = nodeEl(id)!;
    const b = el.getBoundingClientRect();
    const r = { x: (b.left - (vp?.left ?? 0) - camera.x) / zoom, y: (b.top - (vp?.top ?? 0) - camera.y) / zoom, w: b.width / zoom, h: b.height / zoom };
    bounds[id] = { ...r, inner: { x: r.x + (r.w - el.offsetWidth) / 2, y: r.y + (r.h - el.offsetHeight) / 2, w: el.offsetWidth, h: el.offsetHeight } };
    toParent[id] = invert(parentMatrix(el));
    anchor = anchor ? { x: Math.min(anchor.x, r.x), y: Math.min(anchor.y, r.y) } : { x: r.x, y: r.y };
  }
  if (!anchor) return false;
  try {
    const result = scaleOps(doc, Object.keys(bounds), bounds, anchor, factor, (id, w) => apply(toParent[id] ?? IDENTITY, w));
    return commitScale(result, factor);
  } catch (err) {
    showError((err as Error).message);
    return false;
  }
}
