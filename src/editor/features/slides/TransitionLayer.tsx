import { useMemo } from "react";
import type { JavNode } from "../../../core/model/types.ts";
import { interpolateSlide, matchSlideLayers } from "../../../core/render/slideTransition.ts";
import type { WorldRect } from "../../lib/presentCamera.ts";
import type { SlideTransitionState } from "../../state/presentSessionTransition.ts";
import { NodeView } from "../canvas/NodeView.tsx";

function SlideTree({ node, rect, opacity = 1, offset = 0, blend = false, contain = false }: { node: JavNode; rect: WorldRect; opacity?: number; offset?: number; blend?: boolean; contain?: boolean }) {
  const origin = useMemo(() => ({ ...node, x: 0, y: 0 }), [node]);
  const w = typeof node.width === "number" && node.width > 0 ? node.width : rect.w;
  const h = typeof node.height === "number" && node.height > 0 ? node.height : rect.h;
  const scale = contain ? Math.min(rect.w / w, rect.h / h) : 1;
  const transform = contain ? `translate(${(rect.w - w * scale) / 2}px, ${(rect.h - h * scale) / 2}px) scale(${scale})` : undefined;
  return <div className="absolute overflow-hidden" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, opacity, mixBlendMode: blend ? "plus-lighter" : undefined, transform: offset ? `translateX(${offset}px)` : undefined }}>
    <div className="relative" style={{ width: rect.w, height: rect.h, transform, transformOrigin: "0 0" }}><NodeView node={origin} parentLayout="root" /></div>
  </div>;
}

/** Mismo renderer y mismas dependencias de pintura que el canvas; solo cambian copias efímeras. */
export function TransitionLayer({ node, rect, transition }: { node: JavNode; rect: WorldRect; transition: SlideTransitionState | null }) {
  const pairs = useMemo(() => transition?.config.kind === "smart" ? matchSlideLayers(transition.to, transition.from) : new Map<string, string>(), [transition?.from, transition?.to, transition?.config.kind]);
  const inverse = useMemo(() => new Map([...pairs].map(([a, b]) => [b, a])), [pairs]);
  if (!transition || transition.to.id !== node.id) return <SlideTree node={node} rect={rect} />;
  const { from, to, progress: p, config, legacy } = transition;
  const t = p * p * (3 - 2 * p);
  const smart = config.kind === "smart";
  const target = smart ? interpolateSlide(to, from, pairs, t) : to;
  const source = smart ? interpolateSlide(from, to, inverse, 1 - t) : from;
  const slide = config.kind === "slide";
  return <div style={{ isolation: "isolate" }} data-jav-transition={config.kind} data-jav-transition-progress={p}>
    {!legacy && <SlideTree node={source} rect={rect} contain={!smart} blend={!slide} opacity={slide ? 1 : 1 - t} offset={slide ? -rect.w * t : 0} />}
    <SlideTree node={target} rect={rect} blend={!slide} opacity={slide ? 1 : t} offset={slide ? rect.w * (1 - t) : 0} />
  </div>;
}
