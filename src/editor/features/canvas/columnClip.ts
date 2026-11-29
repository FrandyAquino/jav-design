import { apply, invert } from "../../../core/model/transform.ts";
import type { OrientedRect } from "../../lib/dom.ts";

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
      const a = local[i], b = local[(i + 1) % local.length];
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
