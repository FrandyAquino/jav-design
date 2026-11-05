import { useCallback, useEffect, type RefObject } from "react";
import { pageRoots } from "../../lib/doc.ts";
import { nodeEl } from "../../lib/dom.ts";
import { useEditor } from "../../state/store.ts";
import { clampZoom } from "./cameraModel.ts";
import type { Point } from "./canvasDrag.ts";
import { unionRect } from "./groupDrag.ts";
import type { WorldRect } from "./snap.ts";

/**
 * Conversiones pantalla ↔ mundo con la cámara actual y el encuadre «Ajustar a pantalla» (`requestFit`).
 * Leen la cámara del store al momento: valen dentro de manejadores sin depender del render.
 */
export function useCanvasView(viewportRef: RefObject<HTMLDivElement | null>) {
  const fitRequest = useEditor((s) => s.fitRequest);

  const toWorld = useCallback((clientX: number, clientY: number): Point => {
    const r = viewportRef.current!.getBoundingClientRect();
    const c = useEditor.getState().camera;
    return { x: (clientX - r.left - c.x) / c.zoom, y: (clientY - r.top - c.y) / c.zoom };
  }, [viewportRef]);

  const worldRectOf = useCallback(
    (el: Element): WorldRect => {
      const b = el.getBoundingClientRect();
      const p = toWorld(b.left, b.top);
      const z = useEditor.getState().camera.zoom;
      return { x: p.x, y: p.y, w: b.width / z, h: b.height / z };
    },
    [toWorld],
  );

  const toScreen = useCallback((p: Point): Point => {
    const c = useEditor.getState().camera;
    return { x: p.x * c.zoom + c.x, y: p.y * c.zoom + c.y };
  }, []);

  const fit = useCallback(() => {
    const vp = viewportRef.current;
    const s = useEditor.getState();
    const kids = pageRoots(s.doc, s.pageId);
    const fitTarget = s.fitTarget;
    if (!vp) return;
    // Página vacía: vista por defecto (no se hereda la cámara de la página anterior).
    if (kids.length === 0) return s.setCamera({ x: 80, y: 80, zoom: 0.6 });
    const r = vp.getBoundingClientRect();
    const ids = fitTarget ?? kids.map((n) => n.id);
    const box = unionRect(ids.map((id) => nodeEl(id)).filter((el) => !!el).map(worldRectOf));
    if (!box) return;
    const pad = 80;
    // Todo el documento no pasa del 100 %; una selección pequeña puede acercarse más.
    const zoom = clampZoom(Math.min((r.width - pad * 2) / Math.max(box.w, 1), (r.height - pad * 2) / Math.max(box.h, 1), fitTarget ? 4 : 1));
    useEditor.getState().setCamera({ zoom, x: (r.width - box.w * zoom) / 2 - box.x * zoom, y: (r.height - box.h * zoom) / 2 - box.y * zoom });
  }, [viewportRef, worldRectOf]);

  useEffect(() => {
    if (!fitRequest) return;
    let raf = requestAnimationFrame(() => { raf = requestAnimationFrame(fit); });
    return () => cancelAnimationFrame(raf);
  }, [fitRequest, fit]);

  return { toWorld, worldRectOf, toScreen };
}
