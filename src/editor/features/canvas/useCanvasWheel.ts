// Rueda del lienzo (spec 017 · D5): pan, scroll de frames (Interactuar o ⌥ en diseño) y zoom hacia el cursor.
// Las reglas son de `wheelModel.ts`; aquí solo se lee el DOM y se aplica el plan.
import { useEffect, type RefObject } from "react";
import { notePointer, scrollersAt, setActiveScroller } from "../../state/interactActions.ts";
import { useEditor } from "../../state/store.ts";
import { onScrollbar } from "./interactModel.ts";
import { normalizeDelta, wheelPlan, type Latch, type Scroller } from "./wheelModel.ts";

function scrollerOf(el: HTMLElement): Scroller {
  const axis = el.dataset.javScroll;
  return {
    id: el.dataset.javId ?? "",
    axis: axis === "x" || axis === "y" ? axis : "both",
    left: el.scrollLeft,
    top: el.scrollTop,
    maxLeft: el.scrollWidth - el.clientWidth,
    maxTop: el.scrollHeight - el.clientHeight,
  };
}

/** ¿El punto cae en la barra de scroll nativa de un frame? Ahí Interactuar no captura el puntero (D4). */
export function pointerOnScrollbar(x: number, y: number, zoom: number): boolean {
  return scrollersAt(x, y).some((el) =>
    onScrollbar(el.getBoundingClientRect(), { left: el.clientLeft, top: el.clientTop, width: el.clientWidth, height: el.clientHeight }, zoom, { x, y }),
  );
}

export function useCanvasWheel(viewportRef: RefObject<HTMLDivElement | null>, clampZoom: (zoom: number) => number) {
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    let latch: Latch | null = null;
    const onWheel = (e: WheelEvent) => {
      // Siempre: el navegador nunca desplaza nada por su cuenta, todo pasa por `scrollTo` (D5 · 6).
      e.preventDefault();
      const s = useEditor.getState();
      const c = s.camera;
      const mode = s.tool === "interact" ? "interact" : "design";
      const zoomKey = e.ctrlKey || e.metaKey;
      // La cadena solo se mide si la rueda puede desplazar un frame (una consulta al DOM por evento).
      const els = !zoomKey && (mode === "interact" || e.altKey) ? scrollersAt(e.clientX, e.clientY) : [];
      const { dx, dy } = normalizeDelta(e, e.shiftKey);
      const chain = els.map(scrollerOf);
      const r = wheelPlan({ mode, zoomKey, alt: e.altKey, shift: e.shiftKey, dx, dy, zoom: c.zoom, chain, latch, now: e.timeStamp });
      latch = r.latch;
      const plan = r.plan;
      if (plan.kind === "zoom") {
        const b = vp.getBoundingClientRect();
        const px = e.clientX - b.left;
        const py = e.clientY - b.top;
        const zoom = clampZoom(c.zoom * Math.exp(-e.deltaY * 0.01));
        const k = zoom / c.zoom;
        s.setCamera({ zoom, x: px - (px - c.x) * k, y: py - (py - c.y) * k });
      } else if (plan.kind === "pan") {
        s.setCamera({ ...c, x: c.x - plan.dx, y: c.y - plan.dy });
      } else if (plan.kind === "scroll") {
        els[chain.findIndex((x) => x.id === plan.id)]?.scrollTo({ left: plan.left, top: plan.top, behavior: "instant" });
      }
      // El frame enganchado (aunque esté en su borde) es el que desplazan luego las flechas (D4).
      const owner = latch ? els[chain.findIndex((x) => x.id === latch!.id)] : undefined;
      if (owner) setActiveScroller(owner);
    };
    const onMove = (e: PointerEvent) => notePointer(e.clientX, e.clientY);
    vp.addEventListener("wheel", onWheel, { passive: false });
    vp.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      vp.removeEventListener("wheel", onWheel);
      vp.removeEventListener("pointermove", onMove);
    };
  }, [viewportRef, clampZoom]);
}
