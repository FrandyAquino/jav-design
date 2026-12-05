import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { worldEl } from "../../lib/dom.ts";
import { getCapture, subscribeCapture } from "../../state/capture.ts";
import { useEditor } from "../../state/store.ts";
import { observeCanvas } from "../canvas/observeCanvas.ts";
import { GHOST_LABEL, ghostScreenRect, ghostVisibleHere } from "./captureBarModel.ts";

interface Origin {
  x: number;
  y: number;
  zoom: number;
}

function measure(vp: HTMLElement): Origin {
  const box = vp.getBoundingClientRect();
  const w = worldEl()?.getBoundingClientRect();
  return { x: w ? w.left - box.left : 0, y: w ? w.top - box.top : 0, zoom: useEditor.getState().camera.zoom || 1 };
}

/**
 * Fantasma de la captura (spec 066 · fase 2, F2-T11): la imagen de lo capturado en el sitio del mundo donde caerá el
 * lote, mientras se convierte. Chrome del lienzo, no un nodo: no captura el puntero y no se anima (aparece y se va
 * de golpe). Solo en el documento y la página fijados al pulsar «Capturar».
 */
export function CaptureGhost({ viewportRef }: { viewportRef: RefObject<HTMLDivElement | null> }) {
  const ghost = useSyncExternalStore(subscribeCapture, () => getCapture().ghost);
  const docId = useEditor((s) => s.docId);
  const pageId = useEditor((s) => s.pageId);
  const visible = ghostVisibleHere(ghost, { docId, pageId });
  const [origin, setOrigin] = useState<Origin | null>(null);
  const last = useRef("");

  // Primera medida antes de pintar: el fantasma aparece en el mismo cuadro en que llega.
  useLayoutEffect(() => {
    const vp = viewportRef.current;
    if (!visible || !vp) return;
    const next = measure(vp);
    last.current = JSON.stringify(next);
    setOrigin(next);
  }, [visible, viewportRef]);

  // Después, solo cuando cambia el lienzo (pan, zoom, tamaño).
  useEffect(() => {
    const vp = viewportRef.current;
    if (!visible || !vp) return;
    return observeCanvas(vp, () => {
      const next = measure(vp);
      const key = JSON.stringify(next);
      if (key === last.current) return;
      last.current = key;
      setOrigin(next);
    });
  }, [visible, viewportRef]);

  if (!visible || !ghost || !origin) return null;
  const r = ghostScreenRect(ghost, origin, origin.zoom);
  return (
    <div
      data-jav-ignore=""
      data-jav-capture-ghost=""
      aria-hidden
      className="pointer-events-none absolute border border-dashed border-accent"
      style={{ left: r.x, top: r.y, width: r.w, height: r.h }}
    >
      <img src={ghost.src} alt="" draggable={false} className="block size-full object-fill opacity-60 select-none" />
      <span className="absolute top-1 left-1 rounded-md bg-panel-hi px-1.5 py-0.5 text-[11px] leading-none font-medium text-muted-hi">{GHOST_LABEL}</span>
    </div>
  );
}
