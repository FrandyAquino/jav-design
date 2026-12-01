import { apply, invert } from "../../../core/model/transform.ts";
import { orientedRect, type OrientedRect } from "../../lib/dom.ts";

export type ClipPoint = { x: number; y: number };

/** Intersección con los semiplanos del scrollport, también si sus ancestros están girados. */
export function clipColumns(points: ClipPoint[], box: OrientedRect, clipX: boolean, clipY: boolean): ClipPoint[] {
  const inverse = invert(box.m);
  if (!inverse) return [];
  let local = points.map((p) => apply(inverse, { x: p.x - box.cx, y: p.y - box.cy }));
  for (const [axis, limit, sign] of [
    ...(clipX ? [["x", -box.w / 2, 1], ["x", box.w / 2, -1]] as const : []),
    ...(clipY ? [["y", -box.h / 2, 1], ["y", box.h / 2, -1]] as const : []),
  ]) {
    const result: ClipPoint[] = [];
    for (let i = 0; i < local.length; i++) {
      const a = local[i]!, b = local[(i + 1) % local.length]!;
      const da = (a[axis] - limit) * sign, db = (b[axis] - limit) * sign;
      if (da >= 0) result.push(a);
      if ((da >= 0) !== (db >= 0)) {
        const t = da / (da - db);
        result.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
    }
    local = result;
  }
  return local.map((p) => { const q = apply(box.m, p); return { x: q.x + box.cx, y: q.y + box.cy }; });
}

/** El overlay vive fuera del mundo; reproduce el recorte de los ancestros y sus scrollports. */
export function columnClipPath(el: HTMLElement, viewport: HTMLElement, bounds: DOMRect, zoom: number): string {
  let polygon: ClipPoint[] = [{ x: 0, y: 0 }, { x: bounds.width, y: 0 }, { x: bounds.width, y: bounds.height }, { x: 0, y: bounds.height }];
  for (let parent = el.parentElement; parent && parent !== viewport && !parent.hasAttribute("data-jav-world"); parent = parent.parentElement) {
    const css = getComputedStyle(parent);
    const clipX = css.overflowX !== "visible", clipY = css.overflowY !== "visible";
    if (!clipX && !clipY) continue;
    const box = orientedRect(parent, bounds, zoom);
    const offset = apply(box.m, { x: (parent.clientLeft + (parent.clientWidth - parent.offsetWidth) / 2) * zoom, y: (parent.clientTop + (parent.clientHeight - parent.offsetHeight) / 2) * zoom });
    polygon = clipColumns(polygon, { ...box, cx: box.cx + offset.x, cy: box.cy + offset.y, w: parent.clientWidth * zoom, h: parent.clientHeight * zoom }, clipX, clipY);
  }
  return polygon.length >= 3 ? `polygon(${polygon.map(p => `${p.x}px ${p.y}px`).join(",")})` : "polygon(0px 0px,0px 0px,0px 0px)";
}
