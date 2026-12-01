import { useEffect, useState, type RefObject } from "react";
import { columnRects } from "../../../core/model/canvasGuides.ts";
import { walk } from "../../../core/model/tree.ts";
import type { LayoutGrid } from "../../../core/model/types.ts";
import { pageRoots } from "../../lib/doc.ts";
import { nodeEl, orientedRect, type OrientedRect } from "../../lib/dom.ts";
import { useEditor, type Camera } from "../../state/store.ts";
import { pixelGridVisible } from "../../lib/camera.ts";
import { formatMeasure, type MeasureSegment } from "./measureModel.ts";
import { observeCanvas } from "./observeCanvas.ts";
import type { WorldGap } from "./spacingModel.ts";
import { columnClipPath } from "./columnClip.ts";

/**
 * Ayudas visuales del lienzo (Sprint 6): rejillas de columnas de los frames, medidas con Alt, separaciones del
 * espaciado inteligente y rejilla de píxeles. Solo pintan (sin puntero); nunca entran en capturas ni exportaciones
 * porque viven fuera de `[data-jav-world]`.
 */

const isIdentity = (m: OrientedRect["m"]) => m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1;

/** Columnas de cada frame visible de la página con `layoutGrid` visible, medidas en pantalla (giran con el frame). */
export function ColumnGrids({ viewportRef }: { viewportRef: RefObject<HTMLDivElement | null> }) {
  const [grids, setGrids] = useState<{ id: string; o: OrientedRect; cols: { x: number; w: number }[]; clipPath: string }[]>([]);
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    let last = "";
    // El recorrido del árbol solo se rehace si cambian las raíces de la página (no en cada pan o zoom).
    let roots: unknown = null;
    let found: { id: string; grid: LayoutGrid }[] = [];
    return observeCanvas(vp, () => {
      const s = useEditor.getState();
      const current = pageRoots(s.doc, s.pageId);
      if (current !== roots) {
        roots = current;
        found = [];
        // No se entra en capas ocultas: su rejilla tampoco se ve.
        walk(current, (n) => {
          if (n.visible === false) return false;
          if (n.type === "frame" && n.layoutGrid && n.layoutGrid.visible !== false) found.push({ id: n.id, grid: n.layoutGrid });
          return undefined;
        });
      }
      const box = vp.getBoundingClientRect();
      const zoom = s.camera.zoom || 1;
      const next = found.flatMap(({ id, grid }) => {
        const el = nodeEl(id);
        if (!el) return [];
        const o = orientedRect(el, box, zoom);
        // Columnas en px del frame (sin zoom) y luego a pantalla.
        const cols = columnRects(o.w / zoom, grid).map((c) => ({ x: c.x * zoom, w: c.w * zoom }));
        return [{ id, o, cols, clipPath: columnClipPath(el, vp, box, zoom) }];
      });
      const key = JSON.stringify(next);
      if (key !== last) {
        last = key;
        setGrids(next);
      }
    });
  }, [viewportRef]);
  return (
    <>
      {grids.map((g) => (
        <div key={g.id} data-jav-column-clip={g.id} className="absolute inset-0" style={{ clipPath: g.clipPath }}><div
          aria-hidden
          data-jav-columns={g.id}
          className="absolute overflow-hidden"
          style={{ left: g.o.cx - g.o.w / 2, top: g.o.cy - g.o.h / 2, width: g.o.w, height: g.o.h, ...(isIdentity(g.o.m) ? {} : { transform: `matrix(${g.o.m.join(", ")}, 0, 0)` }) }}
        >
          {g.cols.map((c, i) => (
            <div key={i} className="absolute inset-y-0 bg-danger/10" style={{ left: c.x, width: c.w }} />
          ))}
        </div></div>
      ))}
    </>
  );
}

function Pill({ x, y, text, className }: { x: number; y: number; text: string; className: string }) {
  return (
    <div
      className={`absolute rounded px-1 py-0.5 text-[10px] leading-none font-medium text-white tabular-nums ${className}`}
      style={{ left: x, top: y, transform: "translate(-50%, -50%)" }}
    >
      {text}
    </div>
  );
}

const sx = (c: Camera, v: number) => v * c.zoom + c.x;
const sy = (c: Camera, v: number) => v * c.zoom + c.y;

/** Medidas con Alt: líneas y valores en px del mundo (el texto no cambia con el zoom). */
export function MeasureLayer({ segments, camera }: { segments: MeasureSegment[]; camera: Camera }) {
  if (!segments.length) return null;
  return (
    <div data-jav-measure="" role="status" aria-label={`Distancias: ${segments.map((s) => formatMeasure(s.value)).join(", ")}`}>
      {segments.map((s, i) => {
        const x1 = sx(camera, s.x1);
        const y1 = sy(camera, s.y1);
        const x2 = sx(camera, s.x2);
        const y2 = sy(camera, s.y2);
        const horizontal = s.y1 === s.y2;
        return (
          <div key={i}>
            <div className="absolute bg-accent" style={horizontal ? { left: x1, top: y1 - 0.5, width: x2 - x1, height: 1 } : { left: x1 - 0.5, top: y1, width: 1, height: y2 - y1 }} />
            <Pill x={(x1 + x2) / 2} y={(y1 + y2) / 2} text={formatMeasure(s.value)} className="bg-accent" />
          </div>
        );
      })}
    </div>
  );
}

export function GapLayer({ gaps, camera }: { gaps: WorldGap[]; camera: Camera }) {
  if (!gaps.length) return null;
  return (
    <div data-jav-gaps="" aria-hidden>
      {gaps.map((g, i) => {
        const a = g.axis === "x" ? sx(camera, g.from) : sy(camera, g.from);
        const b = g.axis === "x" ? sx(camera, g.to) : sy(camera, g.to);
        const c = g.axis === "x" ? sy(camera, g.cross) : sx(camera, g.cross);
        const value = formatMeasure(g.to - g.from);
        return g.axis === "x" ? (
          <div key={i}>
            <div className="absolute border-x border-agent bg-agent/25" style={{ left: a, top: c - 3, width: b - a, height: 6 }} />
            <Pill x={(a + b) / 2} y={c + 12} text={value} className="bg-agent" />
          </div>
        ) : (
          <div key={i}>
            <div className="absolute border-y border-agent bg-agent/25" style={{ top: a, left: c - 3, height: b - a, width: 6 }} />
            <Pill x={c + 16} y={(a + b) / 2} text={value} className="bg-agent" />
          </div>
        );
      })}
    </div>
  );
}

/** Rejilla de 1 px del mundo con ajuste a píxeles y zoom ≥ 400 %: indica que todo cae en enteros. */
export function PixelGrid({ camera }: { camera: Camera }) {
  const pixel = useEditor((s) => s.pixelSnap);
  if (!pixelGridVisible(pixel, camera.zoom)) return null;
  const step = camera.zoom;
  return (
    <div
      aria-hidden
      data-jav-pixel-grid=""
      className="absolute inset-0"
      style={{
        backgroundImage: "linear-gradient(to right, rgb(128 128 128 / 0.18) 1px, transparent 1px), linear-gradient(to bottom, rgb(128 128 128 / 0.18) 1px, transparent 1px)",
        backgroundSize: `${step}px ${step}px`,
        backgroundPosition: `${camera.x}px ${camera.y}px`,
      }}
    />
  );
}
