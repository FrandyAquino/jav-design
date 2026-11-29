import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import type { ManualGuide } from "../../../core/model/precision.ts";
import { useEditor } from "../../state/store.ts";
import { changeGuide } from "./guideActions.ts";
import { rulerStep } from "./precisionModel.ts";

export function Rulers({ viewport }: { viewport: RefObject<HTMLDivElement | null> }) {
  const surface = useRef<HTMLDivElement>(null);
  const camera = useEditor((s) => s.camera);
  const docId = useEditor((s) => s.docId), pageId = useEditor((s) => s.pageId);
  const shown = useEditor((s) => s.showRulers);
  const guides = useEditor((s) => s.doc?.pages.find((p) => p.id === s.pageId)?.guides);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [preview, setPreview] = useState<(Omit<ManualGuide, "id"> & { id?: string }) | null>(null);
  const gesture = useRef<{ guide: Omit<ManualGuide, "id"> & { id?: string }; docId: string; pageId: string; target: HTMLElement; pointer: number } | null>(null);
  const cancel = () => {
    const g = gesture.current;
    gesture.current = null; setPreview(null);
    if (g?.target.hasPointerCapture(g.pointer)) g.target.releasePointerCapture(g.pointer);
  };
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, [viewport]);
  useEffect(() => {
    const unsub = useEditor.subscribe((s, prev) => {
      if (s.docId !== prev.docId || s.pageId !== prev.pageId || s.tool !== prev.tool || s.camera !== prev.camera || s.showRulers !== prev.showRulers) cancel();
    });
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && gesture.current) { e.preventDefault(); e.stopImmediatePropagation(); cancel(); } };
    window.addEventListener("keydown", key, true); window.addEventListener("blur", cancel);
    return () => { unsub(); window.removeEventListener("keydown", key, true); window.removeEventListener("blur", cancel); };
  }, []);
  if (!shown) return null;
  const pos = (e: PointerEvent, axis: "x" | "y") => {
    const r = viewport.current!.getBoundingClientRect(), c = useEditor.getState().camera;
    return ((axis === "x" ? e.clientX - r.left : e.clientY - r.top) - c[axis]) / c.zoom;
  };
  const start = (e: PointerEvent<HTMLButtonElement>, guide: Omit<ManualGuide, "id"> & { id?: string }) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    surface.current!.setPointerCapture(e.pointerId);
    gesture.current = { guide: { ...guide, position: pos(e, guide.axis) }, docId, pageId, target: surface.current!, pointer: e.pointerId };
    setPreview(gesture.current.guide);
  };
  const handlers = {
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
      const g = gesture.current; if (!g) return;
      e.stopPropagation(); g.guide = { ...g.guide, position: pos(e, g.guide.axis) }; setPreview(g.guide);
    },
    onPointerUp: (e: PointerEvent<HTMLDivElement>) => {
      const g = gesture.current; if (!g) return;
      e.stopPropagation(); const r = viewport.current!.getBoundingClientRect();
      const remove = g.guide.axis === "x" ? e.clientX - r.left <= 20 : e.clientY - r.top <= 20;
      changeGuide(g.docId, g.pageId, { ...g.guide, position: pos(e, g.guide.axis) }, remove);
      cancel();
    },
    onPointerCancel: cancel, onLostPointerCapture: cancel,
  };
  const step = rulerStep(camera.zoom);
  const ticks = (axis: "x" | "y", length: number) => {
    const first = Math.ceil(-camera[axis] / camera.zoom / step) * step;
    return Array.from({ length: Math.min(200, Math.ceil(length / (step * camera.zoom)) + 1) }, (_, i) => {
      const value = first + i * step, pixel = value * camera.zoom + camera[axis];
      return <span key={value} className="pointer-events-none absolute text-[11px] text-muted tabular-nums" style={axis === "x" ? { left: pixel, top: 0, borderLeft: "1px solid var(--color-muted)", paddingLeft: 2 } : { top: pixel, left: 0, borderTop: "1px solid var(--color-muted)", writingMode: "vertical-rl", paddingTop: 2 }}>{Math.round(value * 100) / 100}</span>;
    });
  };
  const visible = [...(guides ?? []).filter((g) => g.id !== preview?.id), ...(preview ? [preview] : [])];
  return <div ref={surface} {...handlers} data-jav-ignore="" data-jav-rulers="" className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
    {visible.map((g, i) => {
      const p = g.position * camera.zoom + camera[g.axis];
      return <button key={g.id ?? `new-${i}`} aria-label={`Guía ${g.axis === "x" ? "vertical" : "horizontal"} ${g.position.toFixed(1)}`} data-jav-guide={g.id ?? "preview"}
        className="pointer-events-auto absolute border-0 bg-transparent outline-offset-[-2px]" style={g.axis === "x" ? { left: p - 12, top: 20, width: 24, bottom: 0, cursor: "ew-resize" } : { top: p - 12, left: 20, height: 24, right: 0, cursor: "ns-resize" }}
        onPointerDown={(e) => start(e, g)}
        onKeyDown={(e) => {
          if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); e.stopPropagation(); changeGuide(docId, pageId, g, true); }
          const delta = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : 0;
          if (delta) { e.preventDefault(); e.stopPropagation(); changeGuide(docId, pageId, g, false, delta * (e.shiftKey ? 10 : 1)); }
        }}>
        <span className="pointer-events-none absolute bg-accent" style={g.axis === "x" ? { left: 12, top: 0, width: 1, bottom: 0 } : { top: 12, left: 0, height: 1, right: 0 }} />
      </button>;
    })}
    <button key="horizontal-ruler" aria-label="Regla horizontal: arrastrar para crear guía horizontal" className="pointer-events-auto absolute top-0 right-0 left-0 h-5 overflow-hidden border-b border-line bg-panel" onPointerDown={(e) => start(e, { axis: "y", position: 0 })}>{ticks("x", size.w)}</button>
    <button key="vertical-ruler" aria-label="Regla vertical: arrastrar para crear guía vertical" className="pointer-events-auto absolute top-5 bottom-0 left-0 w-5 overflow-hidden border-r border-line bg-panel" onPointerDown={(e) => start(e, { axis: "x", position: 0 })}><span className="absolute -top-5 left-0 h-full w-full">{ticks("y", size.h)}</span></button>
  </div>;
}
