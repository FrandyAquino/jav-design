import { useCallback, useEffect, useRef, useState } from "react";

/** Atributo de `body` mientras se arrastra el borde de un panel. */
export const PANEL_DRAG_ATTR = "data-panel-drag";

/** Atributo del panel mientras se arrastra su borde: valor = lado del borde (`left` | `right`). */
const PANEL_RESIZING_ATTR = "data-panel-resizing";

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
 * Borde arrastrable de un panel (su padre en el DOM). `edge` indica de qué lado del panel está:
 * en un panel derecho el borde está a la izquierda y arrastrar a la izquierda lo ensancha.
 *
 * Durante el arrastre el ancho va directo al DOM (propiedades CSS del gesto), sin estado de React, y el panel crece
 * o encoge ENCIMA de sus vecinos (margen opuesto al cambio): el lienzo conserva su tamaño hasta soltar. Redimensionarlo en cada fotograma
 * repinta todos sus nodos; así un fotograma del gesto cuesta lo mismo con un documento vacío que con uno enorme
 * (`scripts/perf/panel-probe.ts`). Al soltar, un único cambio de estado recoloca la fila.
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
    // La vista previa va por propiedades propias del gesto (`styles.css · [data-panel-resizing]`), no por el `width`
    // en línea: ese es de React, que puede cambiarlo a mitad del gesto (ampliar el navegador, ocultar el panel).
    const host = el.parentElement;
    if (host) {
      host.style.setProperty("--panel-drag-width", `${startW}px`);
      host.style.setProperty("--panel-drag-overlap", "0px");
      host.setAttribute(PANEL_RESIZING_ATTR, edge);
    }
    // Un ancho por fotograma como mucho: el puntero puede mandar varios eventos por cuadro.
    let latest = startW;
    let frame = 0;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      latest = startW + (ev.clientX - startX) * sign;
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        if (!host) return;
        const w = clamp(Math.round(latest), panel.min, panel.max);
        host.style.setProperty("--panel-drag-width", `${w}px`);
        host.style.setProperty("--panel-drag-overlap", `${startW - w}px`);
        el.setAttribute("aria-valuenow", String(w));
      });
    };
    const finish = (updateState = true) => {
      stopDrag.current = null;
      document.body.removeAttribute(PANEL_DRAG_ATTR);
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      if (host) {
        host.removeAttribute(PANEL_RESIZING_ATTR);
        host.style.removeProperty("--panel-drag-width");
        host.style.removeProperty("--panel-drag-overlap");
      }
      // React solo reescribe el atributo si el ancho confirmado difiere del que ya había renderizado.
      el.setAttribute("aria-valuenow", String(startW));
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
