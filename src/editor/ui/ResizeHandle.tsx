import { useCallback, useEffect, useRef, useState } from "react";

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

function read(key: string, fallback: number) {
  try {
    const v = Number(localStorage.getItem(`jav.panel.${key}`));
    return Number.isFinite(v) && v > 0 ? v : fallback;
  } catch {
    return fallback;
  }
}

/** Ancho de un panel lateral, recordado por navegador. */
export function usePanelWidth(key: string, initial: number, min: number, max: number) {
  const [width, setWidth] = useState(() => clamp(read(key, initial), min, max));
  const set = useCallback(
    (next: number) => {
      const v = clamp(Math.round(next), min, max);
      setWidth(v);
      try {
        localStorage.setItem(`jav.panel.${key}`, String(v));
      } catch {
        // Sin almacenamiento disponible.
      }
    },
    [key, min, max],
  );
  return { width, setWidth: set, reset: () => set(initial), min, max };
}

/**
 * Borde arrastrable de un panel. `edge` indica de qué lado del panel está:
 * en un panel derecho el borde está a la izquierda y arrastrar a la izquierda lo ensancha.
 */
export function ResizeHandle({ panel, edge, label }: { panel: ReturnType<typeof usePanelWidth>; edge: "left" | "right"; label: string }) {
  const [dragging, setDragging] = useState(false);
  const stopDrag = useRef<((updateState?: boolean) => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(false), []);
  const sign = edge === "right" ? 1 : -1;

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || stopDrag.current) return;
    e.preventDefault();
    const startX = e.clientX;
    const startW = panel.width;
    const el = e.currentTarget;
    const pointerId = e.pointerId;
    el.setPointerCapture(pointerId);
    setDragging(true);
    const previousCursor = document.body.style.cursor;
    const previousPriority = document.body.style.getPropertyPriority("cursor");
    document.body.style.cursor = "col-resize";
    const move = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) panel.setWidth(startW + (ev.clientX - startX) * sign);
    };
    const finish = (updateState = true) => {
      stopDrag.current = null;
      if (updateState) setDragging(false);
      // Otro gesto puede haber cambiado el cursor: solo restauramos el que este separador tomó prestado.
      if (document.body.style.cursor === "col-resize") document.body.style.setProperty("cursor", previousCursor, previousPriority);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("lostpointercapture", up);
      if (el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId);
    };
    const up = (ev: PointerEvent) => { if (ev.pointerId === pointerId) finish(); };
    stopDrag.current = finish;
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("lostpointercapture", up);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={panel.width}
      aria-valuemin={panel.min}
      aria-valuemax={panel.max}
      tabIndex={0}
      data-tip="Arrastra para cambiar el ancho · doble clic para restablecer"
      onPointerDown={onPointerDown}
      onDoubleClick={panel.reset}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 40 : 10;
        if (e.key === "ArrowLeft") panel.setWidth(panel.width - step * sign);
        else if (e.key === "ArrowRight") panel.setWidth(panel.width + step * sign);
        else if (e.key === "Home") panel.setWidth(panel.min);
        else if (e.key === "End") panel.setWidth(panel.max);
        else return;
        e.preventDefault();
      }}
      className={`group absolute inset-y-0 z-20 w-2 cursor-col-resize outline-none focus-visible:outline-none ${edge === "right" ? "-right-1" : "-left-1"}`}
    >
      <div
        className={`mx-auto h-full w-0.5 transition-colors duration-150 group-hover:bg-accent/60 group-focus-visible:bg-accent ${dragging ? "bg-accent" : "bg-transparent"}`}
      />
    </div>
  );
}
