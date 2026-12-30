import type { JavNode } from "../../../core/model/types.ts";
import { intersects, viewBox, type Camera, type WorldBox } from "./cullModel.ts";

/** Por debajo de este tamaño en pantalla, volver al mismo zoom dejaría un punto: se ajusta la capa. */
const MIN_SCREEN = 48;

/**
 * Raíz visible más cercana cuando no queda nada de la página a la vista; `null` si algo se ve, si la página está
 * vacía o si falta alguna caja (sin medida no se puede afirmar que esté fuera).
 */
export function nearestOffscreen(
  roots: readonly JavNode[],
  boxOf: (node: JavNode) => WorldBox | null,
  camera: Camera,
  size: { w: number; h: number },
): { id: string; box: WorldBox } | null {
  if (!size.w || !size.h) return null;
  const view = viewBox(camera, size.w, size.h, 0);
  const cx = view.x + view.w / 2, cy = view.y + view.h / 2;
  let best: { id: string; box: WorldBox } | null = null;
  let distance = Infinity;
  for (const node of roots) {
    if (node.visible === false || node.opacity === 0) continue;
    const box = boxOf(node);
    if (!box || intersects(box, view)) return null;
    const dx = Math.max(box.x - cx, 0, cx - box.x - box.w), dy = Math.max(box.y - cy, 0, cy - box.y - box.h);
    const d = Math.hypot(dx, dy);
    if (d < distance) { distance = d; best = { id: node.id, box }; }
  }
  return best;
}

/** Cámara que centra la caja sin tocar el zoom, o `null` si a ese zoom no cabe o casi no se ve. */
export function centerOn(box: WorldBox, camera: Camera, size: { w: number; h: number }): Camera | null {
  const w = box.w * camera.zoom, h = box.h * camera.zoom;
  if (w > size.w || h > size.h || Math.max(w, h) < MIN_SCREEN) return null;
  return { zoom: camera.zoom, x: size.w / 2 - (box.x + box.w / 2) * camera.zoom, y: size.h / 2 - (box.y + box.h / 2) * camera.zoom };
}
