import { useMemo, useRef } from "react";
import type { StageFit, WorldRect } from "../../lib/presentCamera.ts";
import { LASER_TRAIL_MS, spotlightRadius, strokePath } from "../../lib/presentInk.ts";
import { usePresentSession } from "../../state/presentationSession.ts";
import { spotlightBackground, toScreen, trailSegments, visibleInk, type StageMode } from "./presentStageModel.ts";

export interface PresentOverlaysProps {
  /** Encaje de la cámara en este escenario (pantalla = mundo · scale + t). */
  fit: StageFit;
  /** Tamaño del escenario en píxeles. */
  view: { w: number; h: number };
  /** Lo que enseña la cámara en mundo (la base si está encajada): da el radio del foco, igual en las dos ventanas. */
  camera: WorldRect;
  mode: StageMode;
  slideId: string;
}

/**
 * Capas efímeras sobre la diapositiva (spec 036 · D6), en este orden: tinta, foco y láser. Hermanas del mundo
 * memorizado de `PresentStage`: el láser a 60 Hz no vuelve a pintar los nodos. Nunca reciben el puntero.
 */
export function PresentOverlays({ fit, view, camera, mode, slideId }: PresentOverlaysProps) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      <InkLayer fit={fit} mode={mode} slideId={slideId} />
      <SpotlightLayer fit={fit} view={view} camera={camera} />
      <LaserLayer fit={fit} />
    </div>
  );
}

/** Tinta en coordenadas del mundo bajo la misma matriz que la cámara: sigue pegada al contenido al hacer zoom. */
function InkLayer({ fit, mode, slideId }: { fit: StageFit; mode: StageMode; slideId: string }) {
  const ink = usePresentSession((s) => s.ink);
  const strokes = useMemo(() => visibleInk(ink, mode, slideId), [ink, mode, slideId]);
  if (!strokes.length) return null;
  return (
    <svg className="absolute inset-0 size-full overflow-visible" data-jav-present-ink="">
      <g
        transform={`matrix(${fit.scale} 0 0 ${fit.scale} ${fit.tx} ${fit.ty})`}
        className="fill-none stroke-present-ink"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {strokes.map((s) => (
          <path key={s.id} d={strokePath(s)} strokeWidth={s.width} />
        ))}
      </g>
    </svg>
  );
}

function SpotlightLayer({ fit, view, camera }: { fit: StageFit; view: { w: number; h: number }; camera: WorldRect }) {
  const on = usePresentSession((s) => s.tool === "spotlight");
  const pointer = usePresentSession((s) => s.pointer);
  // Si el puntero sale del escenario (a la barra, a la otra ventana), el círculo se queda donde estaba: el público
  // no ve parpadear el velo cada vez que la persona va a un botón.
  const last = useRef<{ x: number; y: number } | null>(null);
  if (!on) {
    last.current = null;
    return null;
  }
  if (pointer) last.current = pointer;
  const at = last.current ? toScreen(fit, last.current) : { x: view.w / 2, y: view.h / 2 };
  const radius = spotlightRadius(camera) * fit.scale;
  return <div data-jav-present-spotlight="" className="absolute inset-0" style={{ background: spotlightBackground(at, radius) }} />;
}

function LaserLayer({ fit }: { fit: StageFit }) {
  const laser = usePresentSession((s) => s.laser);
  const tip = laser[laser.length - 1];
  if (!tip) return null;
  const dot = toScreen(fit, tip);
  const segments = trailSegments(laser, fit, LASER_TRAIL_MS);
  return (
    <>
      {segments.length > 0 && (
        // Remontar el grupo con cada punto reinicia el desvanecido: moviéndose se ve entera; quieta, se apaga en 250 ms.
        <svg className="absolute inset-0 size-full overflow-visible motion-reduce:hidden">
          <g key={tip.t} className="animate-present-trail stroke-present-ink" strokeLinecap="round">
            {segments.map((s) => (
              <line key={s.key} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} strokeWidth={s.width} strokeOpacity={s.opacity} />
            ))}
          </g>
        </svg>
      )}
      <div
        data-jav-present-laser=""
        className="absolute top-0 left-0"
        style={{ transform: `translate3d(${dot.x}px, ${dot.y}px, 0)` }}
      >
        <span className="absolute size-7 -translate-x-1/2 -translate-y-1/2 rounded-full bg-present-ink/35 blur-[6px]" />
        <span className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-present-ink ring-2 ring-white" />
      </div>
    </>
  );
}
