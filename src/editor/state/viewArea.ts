import { useEditor } from "./store.ts";

export interface WorldBox { x: number; y: number; w: number; h: number }

/** Lo que se ve del lienzo, en coordenadas del mundo. */
export function visibleWorld(): WorldBox {
  const { camera } = useEditor.getState();
  const el = typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-jav-viewport]");
  const zoom = camera.zoom || 1;
  return { x: -camera.x / zoom, y: -camera.y / zoom, w: (el?.clientWidth ?? 1200) / zoom, h: (el?.clientHeight ?? 800) / zoom };
}

/** Centro de lo que se ve del lienzo, en coordenadas del mundo. */
export function viewCenter(): { x: number; y: number } {
  const v = visibleWorld();
  return { x: v.x + v.w / 2, y: v.y + v.h / 2 };
}

/** Cuánto mover unas cajas para verlas: nada si alguna ya asoma; si no, el conjunto al centro de la vista. */
export function shiftIntoView(boxes: readonly WorldBox[], view: WorldBox): { dx: number; dy: number } {
  const seen = (b: WorldBox) => b.x < view.x + view.w && b.x + b.w > view.x && b.y < view.y + view.h && b.y + b.h > view.y;
  if (!boxes.length || boxes.some(seen)) return { dx: 0, dy: 0 };
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
  const right = Math.max(...boxes.map((b) => b.x + b.w)), bottom = Math.max(...boxes.map((b) => b.y + b.h));
  return { dx: Math.round(view.x + view.w / 2 - (x + right) / 2), dy: Math.round(view.y + view.h / 2 - (y + bottom) / 2) };
}
