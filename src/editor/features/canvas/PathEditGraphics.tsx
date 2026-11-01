import { pathD, segmentsOf, type Vec } from "../../../core/model/path.ts";
import type { PathPoint, SubPath } from "../../../core/model/types.ts";
import type { PointRef } from "../../../core/operations/pathEdit.ts";
import { hasRef, sameRef, visibleHandles, visiblePointRefs, type EditHit } from "./pathEditModel.ts";

/** Lo que pinta la Pluma dentro del modo: primer punto suelto, puntero y origen del tramo elástico (px de pantalla). */
export interface PenGraphics {
  pending: PathPoint | null;
  pointer: Vec | null;
  anchor: Vec | null;
}

/**
 * Lo que se pinta (todo en px de pantalla, sin transiciones: sigue al puntero 1:1): contorno de 1 px, tramo a
 * cortar en `danger` 2 px, manejadores (línea 1 px + círculo 5 px), puntos de 7 px y el punto fantasma.
 */
export function PathEditGraphics({
  paths,
  selected,
  hover,
  cutting,
  pen,
}: {
  paths: SubPath[];
  selected: readonly PointRef[];
  hover: EditHit | null;
  cutting: boolean;
  pen: PenGraphics | null;
}) {
  const handles = visibleHandles(paths, selected);
  const refs = visiblePointRefs(paths, selected);
  const cutSeg = cutting && hover?.kind === "segment" ? segmentsOf(paths[hover.sub]!, hover.sub).find((s) => s.index === hover.index) : null;
  const hovered = hover?.kind === "point" ? hover.ref : null;
  return (
    <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
      <path data-jav-edit-contour="" d={pathD(paths)} fill="none" className="stroke-accent" strokeWidth={1} />
      {cutSeg && (
        <path
          d={pathD([{ points: [{ x: cutSeg.p0.x, y: cutSeg.p0.y, out: [cutSeg.c1.x - cutSeg.p0.x, cutSeg.c1.y - cutSeg.p0.y] }, { x: cutSeg.p1.x, y: cutSeg.p1.y, in: [cutSeg.c2.x - cutSeg.p1.x, cutSeg.c2.y - cutSeg.p1.y] }] }])}
          fill="none"
          className="stroke-danger"
          strokeWidth={2}
        />
      )}
      {pen?.anchor && pen.pointer && (
        <line x1={pen.anchor.x} y1={pen.anchor.y} x2={pen.pointer.x} y2={pen.pointer.y} className="stroke-accent" strokeOpacity={0.6} strokeWidth={1} />
      )}
      {handles.map(({ ref, which }) => {
        const p = paths[ref.sub]!.points[ref.point]!;
        const v = p[which]!;
        return (
          <g key={`${ref.sub}:${ref.point}:${which}`}>
            <line x1={p.x} y1={p.y} x2={p.x + v[0]} y2={p.y + v[1]} className="stroke-accent" strokeWidth={1} />
            <circle data-jav-edit-handle={`${ref.sub}:${ref.point}:${which}`} cx={p.x + v[0]} cy={p.y + v[1]} r={2.5} className="fill-white stroke-accent" strokeWidth={1} />
          </g>
        );
      })}
      {pen?.pending && <PendingPoint p={pen.pending} />}
      {refs.map((r) => {
        const p = paths[r.sub]!.points[r.point]!;
        const on = hasRef(selected, r);
        const hot = !on && hovered && sameRef(hovered, r);
        return (
          <circle
            key={`${r.sub}:${r.point}`}
            data-jav-edit-point={`${r.sub}:${r.point}`}
            cx={p.x}
            cy={p.y}
            r={3.5}
            className={on ? "fill-accent stroke-white" : hot ? "fill-accent/30 stroke-accent" : "fill-white stroke-accent"}
            strokeWidth={1.5}
          />
        );
      })}
      {hover?.kind === "segment" && !cutting && !pen && <circle cx={hover.point.x} cy={hover.point.y} r={3} className="fill-accent/40 stroke-accent" strokeWidth={1} data-jav-edit-ghost="" />}
    </svg>
  );
}

/** Primer punto de un subtrayecto nuevo con la Pluma (aún local): seleccionado y con sus manejadores. */
function PendingPoint({ p }: { p: PathPoint }) {
  const hs = (["in", "out"] as const).filter((w) => p[w]);
  return (
    <g>
      {hs.map((w) => (
        <g key={w}>
          <line x1={p.x} y1={p.y} x2={p.x + p[w]![0]} y2={p.y + p[w]![1]} className="stroke-accent" strokeWidth={1} />
          <circle cx={p.x + p[w]![0]} cy={p.y + p[w]![1]} r={2.5} className="fill-white stroke-accent" strokeWidth={1} />
        </g>
      ))}
      <circle cx={p.x} cy={p.y} r={3.5} className="fill-accent stroke-white" strokeWidth={1.5} />
    </g>
  );
}
