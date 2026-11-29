import type { Camera } from "../../state/store.ts";
import type { WorldRect } from "./snap.ts";

export const clampZoom = (zoom: number) => Math.max(0.05, Math.min(8, zoom));
export function zoomAt(camera: Camera, point: { x: number; y: number }, factor: number): Camera {
  const zoom = clampZoom(camera.zoom * factor);
  const ratio = zoom / camera.zoom;
  return { zoom, x: point.x - (point.x - camera.x) * ratio, y: point.y - (point.y - camera.y) * ratio };
}
export function zoomArea(camera: Camera, area: WorldRect, viewport: { w: number; h: number }): Camera {
  const zoom = clampZoom(Math.min(viewport.w / Math.max(area.w, 1), viewport.h / Math.max(area.h, 1)) * camera.zoom);
  return { zoom, x: viewport.w / 2 - ((area.x + area.w / 2 - camera.x) / camera.zoom) * zoom,
    y: viewport.h / 2 - ((area.y + area.h / 2 - camera.y) / camera.zoom) * zoom };
}

export function rulerStep(zoom: number): number {
  const base = 10 ** Math.floor(Math.log10(80 / zoom));
  return [1, 2, 5, 10].map((n) => n * base).find((n) => n * zoom >= 60) ?? base * 10;
}

export type Distance = WorldRect & { value: number };
/** Distancias de cajas visuales: bordes cercanos si están separadas, márgenes si se contienen. */
export function distances(a: WorldRect, b: WorldRect): Distance[] {
  const out: Distance[] = [];
  const horizontal = (x1: number, x2: number, y: number) => out.push({ x: Math.min(x1, x2), y, w: Math.abs(x2 - x1), h: 0, value: Math.abs(x2 - x1) });
  const vertical = (y1: number, y2: number, x: number) => out.push({ x, y: Math.min(y1, y2), w: 0, h: Math.abs(y2 - y1), value: Math.abs(y2 - y1) });
  const cy = a.y + a.h / 2, cx = a.x + a.w / 2;
  if (a.x + a.w <= b.x) horizontal(a.x + a.w, b.x, cy);
  else if (b.x + b.w <= a.x) horizontal(b.x + b.w, a.x, cy);
  else { horizontal(a.x, b.x, cy); horizontal(a.x + a.w, b.x + b.w, cy); }
  if (a.y + a.h <= b.y) vertical(a.y + a.h, b.y, cx);
  else if (b.y + b.h <= a.y) vertical(b.y + b.h, a.y, cx);
  else { vertical(a.y, b.y, cx); vertical(a.y + a.h, b.y + b.h, cx); }
  return out.filter((d) => d.value > 0.001);
}

/** Candidatos de huecos adyacentes: orden estable, sin acumular ajustes de eventos anteriores. */
export function snapSpacing(box: WorldRect, siblings: WorldRect[], dx: number, dy: number, limit: number, locked: { x: boolean; y: boolean }) {
  const moved = { ...box, x: box.x + dx, y: box.y + dy };
  const gaps: Distance[] = [];
  for (const axis of ["x", "y"] as const) {
    if (locked[axis]) continue;
    const size = axis === "x" ? "w" : "h";
    const cross = axis === "x" ? "y" : "x";
    const crossSize = axis === "x" ? "h" : "w";
    const sorted = siblings.filter((r) => r[cross] < moved[cross] + moved[crossSize] && r[cross] + r[crossSize] > moved[cross])
      .map((r, index) => ({ r, index })).sort((a, b) => a.r[axis] - b.r[axis] || a.index - b.index).map(({ r }) => r);
    let best: { delta: number; value: number; a: WorldRect; b: WorldRect } | null = null;
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i], b = sorted[i + 1];
      const gap = b[axis] - a[axis] - a[size];
      if (gap < 0) continue;
      const candidates = [{ position: b[axis] + b[size] + gap, value: gap }, { position: a[axis] - gap - moved[size], value: gap }];
      if (gap >= moved[size]) candidates.push({ position: a[axis] + a[size] + (gap - moved[size]) / 2, value: (gap - moved[size]) / 2 });
      for (const c of candidates) {
        const delta = c.position - moved[axis];
        if (Math.abs(delta) <= limit && (!best || Math.abs(delta) < Math.abs(best.delta))) best = { delta, value: c.value, a, b };
      }
    }
    if (best) {
      moved[axis] += best.delta;
      if (axis === "x") dx += best.delta; else dy += best.delta;
      const ordered = [best.a, best.b, moved].sort((a, b) => a[axis] - b[axis]);
      for (let i = 0; i < 2; i++) {
        const a = ordered[i], b = ordered[i + 1], value = b[axis] - a[axis] - a[size];
        if (value < 0) continue;
        gaps.push(axis === "x" ? { x: a.x + a.w, y: moved.y + moved.h / 2, w: value, h: 0, value } : { x: moved.x + moved.w / 2, y: a.y + a.h, w: 0, h: value, value });
      }
    }
  }
  return { dx, dy, gaps };
}
