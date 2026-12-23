import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppWindow, Loader2, TriangleAlert } from "lucide-react";
import { Button } from "../../ui/arc/button/button.tsx";
import { PANEL_DRAG_ATTR, ResizeHandle, usePanelWidth } from "../../ui/ResizeHandle.tsx";
import { captureReloadBlocked, getCapture, navigateCapture, publishCaptureViewRect, subscribeCapture, type CaptureState } from "../../state/capture.ts";
import { CaptureDockedBar } from "./CaptureBar.tsx";
import { CapturePreparingBar } from "./CapturePreparing.tsx";
import { useCapturePresentation } from "./useCapturePresentation.ts";
import { CaptureRecents } from "./CaptureRecents.tsx";
import { isCaptureMaximized, setCaptureMaximized, subscribeCaptureLayout } from "./captureLayout.ts";
import {
  CLOSE_LABEL,
  DEVTOOLS_TEXT,
  HIDDEN_VIEW_RECT,
  readinessText,
  slotWidthFor,
  urlLabel,
  VIEW_HIDDEN_TEXT,
  VIEW_LOADING_TEXT,
  VIEW_OPENING_TEXT,
  VIEW_OVERLAY_SELECTOR,
  VIEW_RESIZE_LABEL,
  VIEW_SLOT_LABEL,
  viewRectFor,
  type SlotRect,
} from "./captureBarModel.ts";

/**
 * Zona de la vista integrada del escritorio (spec 066 · fase 4, F4-T7), a la derecha del lienzo (o ampliada sobre toda la fila). El
 * escritorio pinta su `WebContentsView` encima de este hueco con el rectángulo que publica aquí (como mucho uno
 * por fotograma, `publishCaptureViewRect`). La vista nativa se pinta encima de todo el DOM: mientras un diálogo,
 * menú, popover, la paleta ⌘K o un aviso cruza la zona se publica `w = h = 0` (vista oculta) y el hueco explica por
 * qué. En el navegador no hay vista: el hueco es lo que se ve.
 */
export function CaptureViewSlot() {
  const s = useSyncExternalStore(subscribeCapture, getCapture);
  // Decisión única: el lateral nace al pedir la apertura nativa (`preparing`, ya con su ancho) y, al llegar la vista,
  // sigue siendo el mismo `Slot` (sin remontarse): solo cambia la cabecera y el contenido.
  const presentation = useCapturePresentation();
  const open = presentation === "docked" || presentation === "preparing";
  // Al cerrarse el navegador, la próxima vez vuelve junto al lienzo.
  useEffect(() => {
    if (!open) setCaptureMaximized(false);
  }, [open]);
  if (!open) return null;
  const preparing = presentation === "preparing";
  const r = s.readiness;
  const covered = !preparing && (s.navigating || r?.phase === "loading" || r?.phase === "failed" || (r?.phase === "stopped" && !r.usable));
  const message = preparing ? VIEW_OPENING_TEXT : covered ? (s.navigating || !r ? VIEW_LOADING_TEXT : readinessText(r)) : null;
  const retry = (r?.phase === "failed" && !captureReloadBlocked(r)) || (r?.phase === "stopped" && !r.usable);
  return <Slot preparing={preparing} retry={retry} message={message} devtools={s.devtools} navigating={s.navigating} url={s.url} recents={s} />;
}

const toRect = (r: DOMRect): SlotRect => ({ x: r.left, y: r.top, w: r.width, h: r.height });

function overlayRects(): SlotRect[] {
  return [...document.querySelectorAll<HTMLElement>(VIEW_OVERLAY_SELECTOR)].map((el) => toRect(el.getBoundingClientRect()));
}

function Slot({ preparing, retry, message, devtools, navigating, url, recents }: { preparing: boolean; retry: boolean; message: string | null; devtools: boolean; navigating: boolean; url: string | null; recents: Pick<CaptureState, "history" | "phase" | "navigating"> }) {
  // Sin página (`about:blank`): la vista nativa se oculta y se ven las webs recientes.
  const blank = url === null;
  const suppressView = preparing || blank || !!message;
  const panel = usePanelWidth("capture-view", 720, 360, 1400);
  const root = useRef<HTMLElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  const [hidden, setHidden] = useState(false);
  const maximized = useSyncExternalStore(subscribeCaptureLayout, isCaptureMaximized);
  const width = slotWidthFor(panel.width, available);
  // Al recuperar una página, enfocar la dirección abriría sugerencias que tapan la vista nativa.
  const [restoreFocus, setRestoreFocus] = useState(false);
  useEffect(() => {
    if (!restoreFocus || preparing) return;
    setRestoreFocus(false);
    const field = root.current?.querySelector<HTMLElement>(blank ? "[data-capture-address]" : `button[aria-label="${CLOSE_LABEL}"]`);
    if (field && (!document.activeElement || document.activeElement === document.body)) field.focus({ preventScroll: true });
  }, [restoreFocus, preparing, blank]);

  // Espacio para la zona y el lienzo: la fila sin los paneles laterales. El lienzo nunca baja de `CANVAS_MIN_PX`.
  useLayoutEffect(() => {
    const el = root.current;
    const row = el?.parentElement;
    if (!el || !row) return;
    const measure = () => {
      // Arrastrando un borde, los paneles se solapan sin recolocar la fila: se mide al soltar, cuando cambia de verdad.
      if (document.body.hasAttribute(PANEL_DRAG_ATTR)) return;
      let others = 0;
      for (const child of row.children) if (child !== el && child.tagName !== "MAIN") others += (child as HTMLElement).offsetWidth;
      setAvailable(row.clientWidth - others);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(row);
    for (const child of row.children) if (child !== el) ro.observe(child);
    // Lo que cambió durante un arrastre (se abrió un panel, cambió la ventana) se mide al terminar el gesto.
    const drag = new MutationObserver(measure);
    drag.observe(document.body, { attributes: true, attributeFilter: [PANEL_DRAG_ATTR] });
    return () => { ro.disconnect(); drag.disconnect(); };
  }, []);

  // Rectángulo de la vista: tras cada cambio de tamaño o de capas abiertas, en el siguiente fotograma.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    let frame = 0;
    const check = () => {
      frame = 0;
      // Arrastrando el borde de un panel: la vista nativa se aparta (si no, se queda con el puntero y el gesto se
      // traba) y vuelve, ya encajada, al soltar. Sin medir: cada fotograma del gesto pasa por aquí.
      if (suppressView || document.body.hasAttribute(PANEL_DRAG_ATTR)) {
        setHidden(false);
        publishCaptureViewRect(HIDDEN_VIEW_RECT);
        return;
      }
      const slot = toRect(el.getBoundingClientRect());
      const rect = viewRectFor(slot, overlayRects());
      setHidden(rect.w === 0 && slot.w > 0 && slot.h > 0);
      publishCaptureViewRect(rect);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(check);
    };
    schedule();
    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    const row = root.current?.parentElement;
    if (row) for (const child of row.children) ro.observe(child);
    // Portales de menús, diálogos y avisos: aparecen como nodos nuevos o cambian `role`/`aria-hidden` al abrirse.
    const mo = new MutationObserver(schedule);
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["role", "aria-hidden", "aria-modal", "open", PANEL_DRAG_ATTR] });
    window.addEventListener("resize", schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener("resize", schedule);
      // Sin zona no hay vista: el escritorio la oculta.
      publishCaptureViewRect(HIDDEN_VIEW_RECT);
    };
    // `maximized` no va en las dependencias: el ResizeObserver ya publica el rectángulo nuevo, y rehacer el efecto
    // ocultaría y volvería a mostrar la vista nativa (parpadeo al ampliar).
  }, [devtools, suppressView]);

  const page = url ? urlLabel(url) : null;
  return (
    <section
      ref={root}
      aria-label={VIEW_SLOT_LABEL}
      data-capture-view=""
      data-view-hidden={hidden ? "" : undefined}
      data-capture-maximized={maximized ? "" : undefined}
      // Ampliado: cubre paneles y lienzo de la fila (sin desmontarlos); junto al lienzo, a su derecha.
      className={`@container flex animate-fade-in flex-col bg-panel motion-reduce:animate-none ${maximized ? "absolute inset-0 z-50" : "relative shrink-0 border-l border-line"}`}
      style={maximized ? undefined : { width }}
    >
      {preparing ? <CapturePreparingBar onRelease={setRestoreFocus} /> : <CaptureDockedBar />}
      {devtools && !preparing && (
        // Fuera del rectángulo de la vista: la vista nativa no lo tapa.
        <p role="status" className="flex min-w-0 shrink-0 items-start gap-1.5 border-b border-line px-3 py-2 text-[12px] text-fg">
          <TriangleAlert size={13} aria-hidden className="mt-[2px] shrink-0 text-danger" />
          <span className="min-w-0 break-words">{DEVTOOLS_TEXT}</span>
        </p>
      )}
      <div ref={area} data-capture-view-area="" className="relative min-h-0 flex-1 bg-canvas">
        {blank && !message && !navigating ? (
          <CaptureRecents s={recents} />
        ) : (
        /* Debajo de la vista nativa: solo se ve cuando está oculta (o en el navegador, donde no hay vista). */
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center">
          {navigating || preparing ? <Loader2 size={16} aria-hidden className="animate-spin text-muted motion-reduce:animate-none" /> : <AppWindow size={16} aria-hidden className="text-muted" />}
          <p className="max-w-full truncate text-[12px] text-muted" data-tip={hidden ? undefined : page?.tip}>
            {message ?? (hidden ? VIEW_HIDDEN_TEXT : navigating ? VIEW_LOADING_TEXT : page?.text ?? VIEW_SLOT_LABEL)}
          </p>
          {retry && !navigating && !preparing && <Button type="button" size="sm" variant="secondary" onClick={() => navigateCapture("reload")}>Reintentar carga</Button>}
        </div>
        )}
      </div>
      {!maximized && <ResizeHandle panel={{ ...panel, width, min: slotWidthFor(panel.min, available), max: slotWidthFor(panel.max, available) }} edge="left" label={VIEW_RESIZE_LABEL} />}
    </section>
  );
}
