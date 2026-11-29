import { apply, invert, type Mat2 } from "../../../core/model/transform.ts";
import type { NodeProps } from "../../../core/model/types.ts";
import { snapSpacing } from "./precisionModel.ts";
import { SNAP_PX, snapMove, type SnapTargets, type WorldRect } from "./snap.ts";

export type MoveItem = { id: string; x: number; y: number; toParent: Mat2 };
/** El origen del gesto permanece fijo; el ajuste nunca acumula redondeos entre eventos. */
export function movePreview(items: MoveItem[], box: WorldRect | null, siblings: WorldRect[], targets: SnapTargets | null,
  dx: number, dy: number, zoom: number, pixelSnap: boolean) {
  const aligned = box && targets ? snapMove(box, dx, dy, targets, SNAP_PX / zoom, false) : { dx, dy, guides: [] };
  const locked = { x: aligned.guides.some((g) => g.w === 0), y: aligned.guides.some((g) => g.h === 0) };
  const equal = box && targets ? snapSpacing(box, siblings, aligned.dx, aligned.dy, SNAP_PX / zoom, locked) : { dx, dy, gaps: [] };
  locked.x ||= equal.gaps.some((g) => g.h === 0);
  locked.y ||= equal.gaps.some((g) => g.w === 0);
  const patches: Record<string, Partial<NodeProps>> = {};
  for (const item of items) {
    const local = apply(item.toParent, { x: equal.dx, y: equal.dy });
    const x = item.x + local.x, y = item.y + local.y;
    // Un eje local girado puede contribuir a ambos ejes de pantalla: no romper sus imanes.
    const [a, b, c, d] = invert(item.toParent);
    const roundX = pixelSnap && !(locked.x && Math.abs(a) > 1e-8 || locked.y && Math.abs(b) > 1e-8);
    const roundY = pixelSnap && !(locked.x && Math.abs(c) > 1e-8 || locked.y && Math.abs(d) > 1e-8);
    patches[item.id] = { x: roundX ? Math.round(x) : x, y: roundY ? Math.round(y) : y };
  }
  return { patches, guides: aligned.guides, gaps: equal.gaps };
}
