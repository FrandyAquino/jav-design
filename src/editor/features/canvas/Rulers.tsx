import { hasForegroundLayer } from "../../lib/keyboardScope.ts";
import { useEffect, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { MAX_PAGE_GUIDES } from "../../../core/model/canvasGuides.ts";
import type { PageGuide } from "../../../core/model/types.ts";
import { activePage } from "../../lib/doc.ts";
import { sendOps, showError } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { PrecisionControls } from "./PrecisionControls.tsx";
import {
  RULER_SIZE, addGuide, dropRemovesGuide, formatRulerValue, guideLabel, guidesOp, moveGuide, removeGuide, rulerTicks, sameGuideContext, screenToWorld, worldToScreen,
} from "./rulerModel.ts";

const NO_GUIDES: PageGuide[] = [];

/** Arrastre de una guía: nueva (`index` null) o existente; `remove` = al soltar se borra (vuelve a la regla o sale). */
interface GuideDrag {
  docId: string;
  pageId: string;
  base: PageGuide[];
  axis: PageGuide["axis"];
  index: number | null;
  at: number;
  remove: boolean;
  pointerId: number;
}

function useViewportSize(ref: RefObject<HTMLDivElement | null>) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setSize((s) => (s && s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** Envía la lista nueva de guías de la página en un lote (un ⌘Z). */
function commitGuides(pageId: string, next: PageGuide[], label: string) {
  sendOps([guidesOp(pageId, next)], label);
}

/**
 * Reglas y guías manuales (Sprint 6 · A). Reglas arriba e izquierda con marcas según zoom y cámara (origen del mundo);
 * arrastrar desde la izquierda crea una guía vertical y desde arriba una horizontal. Las líneas no reciben el puntero
 * (no estorban al editar); cada guía tiene una marca en su regla que se arrastra, se mueve con flechas o se borra con
 * Supr. Soltar sobre su regla de origen o fuera del lienzo la borra. Todo cambio es `updatePage` en un lote.
 */
export function Rulers({ viewportRef }: { viewportRef: RefObject<HTMLDivElement | null> }) {
  const show = useEditor((s) => s.showRulers);
  const camera = useEditor((s) => s.camera);
  const pixel = useEditor((s) => s.pixelSnap);
  const page = useEditor((s) => activePage(s));
  const guides = page?.guides ?? NO_GUIDES;
  const size = useViewportSize(viewportRef);
  const [drag, setDrag] = useState<GuideDrag | null>(null);

  // Esc cancela el arrastre de una guía sin tocar el documento.
  useEffect(() => {
    if (!drag) return;
    const onKey = (e: KeyboardEvent) => {
      if (hasForegroundLayer()) return;
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setDrag(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [drag]);

  if (!show || !size || !page) return null;
  const { zoom } = camera;

  const localOf = (e: ReactPointerEvent) => {
    const r = viewportRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const atOf = (axis: PageGuide["axis"], local: { x: number; y: number }) =>
    axis === "x" ? screenToWorld(local.x, camera.x, zoom, pixel) : screenToWorld(local.y, camera.y, zoom, pixel);

  const begin = (e: ReactPointerEvent<HTMLElement>, axis: PageGuide["axis"], index: number | null) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const local = localOf(e);
    setDrag({ docId: useEditor.getState().docId, pageId: page.id, base: guides.map((g) => ({ ...g })), axis, index, at: index === null ? atOf(axis, local) : guides[index]!.at, remove: index === null, pointerId: e.pointerId });
  };
  const move = (e: ReactPointerEvent<HTMLElement>) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const local = localOf(e);
    setDrag({ ...drag, at: atOf(drag.axis, local), remove: dropRemovesGuide(drag.axis, local, size) });
  };
  const end = (e: ReactPointerEvent<HTMLElement>) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    setDrag(null);
    const current = useEditor.getState();
    const currentPage = activePage(current);
    if (!sameGuideContext(drag, current.docId, currentPage?.id, currentPage?.guides ?? [])) return;
    if (drag.index === null) {
      if (drag.remove) return;
      const next = addGuide(guides, { axis: drag.axis, at: drag.at });
      if (!next) return showError(`Máximo ${MAX_PAGE_GUIDES} guías por página`);
      return commitGuides(page.id, next, "Añadir guía");
    }
    if (drag.remove) return commitGuides(page.id, removeGuide(guides, drag.index), "Borrar guía");
    if (drag.at !== guides[drag.index]?.at) commitGuides(page.id, moveGuide(guides, drag.index, drag.at), "Mover guía");
  };
  const handlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: () => setDrag(null) };

  const onMarkerKey = (e: ReactKeyboardEvent, index: number) => {
    const g = guides[index]!;
    const step = e.shiftKey ? 10 : 1;
    const dir: Record<string, number> = g.axis === "x" ? { ArrowLeft: -1, ArrowRight: 1 } : { ArrowUp: -1, ArrowDown: 1 };
    const d = dir[e.key];
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      e.stopPropagation();
      commitGuides(page.id, removeGuide(guides, index), "Borrar guía");
    } else if (d) {
      e.preventDefault();
      e.stopPropagation();
      commitGuides(page.id, moveGuide(guides, index, Math.round((g.at + d * step) * 100) / 100), "Mover guía");
    }
  };

  const screenOf = (g: { axis: PageGuide["axis"]; at: number }) => worldToScreen(g.at, g.axis === "x" ? camera.x : camera.y, zoom);
  const shown = guides.map((g, i) => ({ g, i })).filter(({ i }) => drag?.index !== i);
  const top = rulerTicks(camera.x, zoom, size.w);
  const left = rulerTicks(camera.y, zoom, size.h);
  const tickPath = (ticks: typeof top, horizontal: boolean) =>
    ticks
      .map((t) => {
        const p = Math.round(t.pos) + 0.5;
        const len = t.major ? 8 : 4;
        return horizontal ? `M${p} ${RULER_SIZE}V${RULER_SIZE - len}` : `M${RULER_SIZE} ${p}H${RULER_SIZE - len}`;
      })
      .join("");

  return (
    <div data-jav-ignore="" className="pointer-events-none absolute inset-0" data-jav-rulers="">
      {/* Líneas de las guías: sin puntero, así nunca tapan la edición. */}
      {shown.map(({ g, i }) => (
        <div
          key={i}
          aria-hidden
          className="absolute bg-danger/70"
          style={g.axis === "x" ? { left: screenOf(g) - 0.5, top: 0, width: 1, height: size.h } : { top: screenOf(g) - 0.5, left: 0, height: 1, width: size.w }}
        />
      ))}
      {drag && (
        <>
          <div
            aria-hidden
            className={`absolute ${drag.remove ? "border-danger/60 opacity-60" : "bg-danger"} ${drag.remove ? (drag.axis === "x" ? "border-l border-dashed" : "border-t border-dashed") : ""}`}
            style={drag.axis === "x" ? { left: screenOf(drag) - 0.5, top: 0, width: 1, height: size.h } : { top: screenOf(drag) - 0.5, left: 0, height: 1, width: size.w }}
          />
          <div
            role="status"
            className="absolute rounded bg-danger px-1.5 py-1 text-[11px] leading-none font-medium text-white tabular-nums"
            style={drag.axis === "x" ? { left: screenOf(drag) + 6, top: RULER_SIZE + 6 } : { top: screenOf(drag) + 6, left: RULER_SIZE + 6 }}
          >
            {drag.remove ? "Soltar para borrar" : `${drag.axis === "x" ? "X" : "Y"} ${formatRulerValue(drag.at)}`}
          </div>
        </>
      )}

      {/* Regla de arriba (x): arrastrar crea una guía horizontal; sus marcas son las de las guías verticales. */}
      <div
        className="pointer-events-auto absolute top-0 right-0 border-b border-line bg-panel/95 text-muted"
        style={{ left: RULER_SIZE, height: RULER_SIZE, cursor: "row-resize" }}
        data-tip="Arrastra para crear una guía horizontal"
        onPointerDown={(e) => begin(e, "y", null)}
        {...handlers}
      >
        <svg width={size.w} height={RULER_SIZE} className="absolute top-0" style={{ left: -RULER_SIZE }} aria-hidden>
          <path d={tickPath(top, true)} stroke="currentColor" strokeWidth={1} opacity={0.6} />
          {top.filter((t) => t.major && t.pos >= RULER_SIZE).map((t) => (
            <text key={t.value} x={t.pos + 3} y={9} fontSize={9} fill="currentColor" className="tabular-nums">
              {formatRulerValue(t.value)}
            </text>
          ))}
        </svg>
      </div>
      {/* Regla de la izquierda (y): arrastrar crea una guía vertical. */}
      <div
        className="pointer-events-auto absolute bottom-0 left-0 border-r border-line bg-panel/95 text-muted"
        style={{ top: RULER_SIZE, width: RULER_SIZE, cursor: "col-resize" }}
        data-tip="Arrastra para crear una guía vertical"
        onPointerDown={(e) => begin(e, "x", null)}
        {...handlers}
      >
        <svg width={RULER_SIZE} height={size.h} className="absolute left-0" style={{ top: -RULER_SIZE }} aria-hidden>
          <path d={tickPath(left, false)} stroke="currentColor" strokeWidth={1} opacity={0.6} />
          {left.filter((t) => t.major).map((t) => (
            <text key={t.value} x={9} y={t.pos - 3} fontSize={9} fill="currentColor" transform={`rotate(-90 9 ${t.pos - 3})`} className="tabular-nums">
              {formatRulerValue(t.value)}
            </text>
          ))}
        </svg>
      </div>
      <div className="pointer-events-auto absolute top-0 left-0 border-r border-b border-line bg-panel" style={{ width: RULER_SIZE, height: RULER_SIZE }}><PrecisionControls /></div>

      {/* Marcas de las guías en su regla: se arrastran, se mueven con flechas y se borran con Supr. */}
      {/* La marca arrastrada sigue montada (tiene la captura del puntero) y va donde la guía. */}
      {guides.map((g, i) => {
        const p = screenOf(drag?.index === i ? drag : g);
        if (drag?.index !== i && (p < RULER_SIZE - 4 || p > (g.axis === "x" ? size.w : size.h) + 4)) return null;
        return (
          <button
            key={`m${i}`}
            type="button"
            data-jav-guide={i}
            aria-label={`${guideLabel(g)}. Arrastra para moverla, flechas para ajustarla, Supr para borrarla`}
            data-tip={`${guideLabel(g)} · Supr borra`}
            onPointerDown={(e) => begin(e, g.axis, i)}
            onKeyDown={(e) => onMarkerKey(e, i)}
            {...handlers}
            className="pointer-events-auto absolute grid place-items-center rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-accent"
            style={
              g.axis === "x"
                ? { left: p - 5, top: RULER_SIZE - 10, width: 10, height: 10, cursor: "ew-resize" }
                : { top: p - 5, left: RULER_SIZE - 10, width: 10, height: 10, cursor: "ns-resize" }
            }
          >
            <span aria-hidden className="size-2 rotate-45 rounded-[1px] bg-danger" />
          </button>
        );
      })}
    </div>
  );
}
