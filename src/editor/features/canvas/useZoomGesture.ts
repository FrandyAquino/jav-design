import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { useEditor, type Camera } from "../../state/store.ts";
import { zoomArea, zoomAt } from "./precisionModel.ts";
import type { WorldRect } from "./snap.ts";

export function useZoomGesture(viewport: RefObject<HTMLDivElement | null>, space: boolean) {
  const [area, setArea] = useState<WorldRect | null>(null);
  const gesture = useRef<{ start: { x: number; y: number }; current: { x: number; y: number }; camera: Camera; alt: boolean; pointer: number } | null>(null);
  const cancel = () => {
    const g = gesture.current;
    gesture.current = null;
    setArea(null);
    if (g && viewport.current?.hasPointerCapture(g.pointer)) viewport.current.releasePointerCapture(g.pointer);
  };
  useEffect(() => {
    const unsub = useEditor.subscribe((s, prev) => {
      if (s.docId !== prev.docId || s.pageId !== prev.pageId || s.tool !== prev.tool || s.camera !== prev.camera) cancel();
    });
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && gesture.current) { e.preventDefault(); e.stopImmediatePropagation(); cancel(); }
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", cancel);
    return () => { unsub(); window.removeEventListener("keydown", key, true); window.removeEventListener("blur", cancel); };
  }, []);
  const point = (e: PointerEvent) => {
    const r = viewport.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const rect = (g: NonNullable<typeof gesture.current>): WorldRect => ({ x: Math.min(g.start.x, g.current.x), y: Math.min(g.start.y, g.current.y), w: Math.abs(g.start.x - g.current.x), h: Math.abs(g.start.y - g.current.y) });
  return { area, handlers: {
    onPointerDownCapture: (e: PointerEvent<HTMLDivElement>) => {
      if (useEditor.getState().tool !== "zoom" || space || e.button !== 0 || (e.target as Element).closest("[data-jav-ignore], input, textarea, [contenteditable=true]")) return;
      e.stopPropagation(); e.preventDefault();
      const p = point(e);
      gesture.current = { start: p, current: p, camera: useEditor.getState().camera, alt: e.altKey, pointer: e.pointerId };
      viewport.current!.setPointerCapture(e.pointerId);
    },
    onPointerMoveCapture: (e: PointerEvent<HTMLDivElement>) => {
      const g = gesture.current;
      if (!g) return;
      e.stopPropagation(); g.current = point(e);
      if (Math.hypot(g.current.x - g.start.x, g.current.y - g.start.y) > 4) setArea(rect(g));
    },
    onPointerUpCapture: (e: PointerEvent<HTMLDivElement>) => {
      const g = gesture.current;
      if (!g) return;
      e.stopPropagation(); g.current = point(e);
      const r = rect(g), vp = viewport.current!.getBoundingClientRect();
      useEditor.getState().setCamera(r.w > 4 && r.h > 4 ? zoomArea(g.camera, r, { w: vp.width, h: vp.height }) : zoomAt(g.camera, g.start, g.alt ? 0.5 : 2));
      cancel();
    },
    onPointerCancelCapture: cancel,
    onLostPointerCapture: cancel,
  } };
}
