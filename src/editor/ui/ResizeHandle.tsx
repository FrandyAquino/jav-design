import { useCallback, useEffect, useRef, useState } from "react";

/** Atributo de `body` mientras se arrastra el borde de un panel. */
export const PANEL_DRAG_ATTR = "data-panel-drag";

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
  /** `persist: false` durante el arrastre: se guarda una vez al soltar, no en cada fotograma. */
  const set = useCallback(
    (next: number, persist = true) => {
      const v = clamp(Math.round(next), min, max);
      setWidth(v);
      if (!persist) return;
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
    // Marca global del gesto: una vista nativa encima del editor (navegador integrado) se aparta mientras dura, o se
    // quedaría con los movimientos y el soltar y el gesto se trabaría.
    document.body.setAttribute(PANEL_DRAG_ATTR, "");
    const previousCursor = document.body.style.cursor;
    const previousPriority = document.body.style.getPropertyPriority("cursor");
    document.body.style.cursor = "col-resize";
    // Un ancho por fotograma como mucho: el puntero puede mandar varios eventos por cuadro y cada uno re-maqueta
    // el lienzo (y, con el navegador integrado, mueve una vista nativa).
    let latest = startW;
    let frame = 0;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      latest = startW + (ev.clientX - startX) * sign;
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        panel.setWidth(latest, false);
      });
    };
    const finish = (updateState = true) => {
      stopDrag.current = null;
      document.body.removeAttribute(PANEL_DRAG_ATTR);
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      if (updateState) {
        setDragging(false);
        panel.setWidth(latest);
      }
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
