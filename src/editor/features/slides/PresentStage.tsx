import { TransitionLayer } from "./TransitionLayer.tsx";
import { memo, useEffect, useId, useMemo, useRef, useState } from "react";
import type { JavNode } from "../../../core/model/types.ts";
import { pageRoots } from "../../lib/doc.ts";
import { toWorld, visibleRoots, type WorldRect } from "../../lib/presentCamera.ts";
import { slidesOf } from "../../lib/slides.ts";
import { clampScroll, scrollView, visibleWorld, type ScrollView } from "../../lib/presentScroll.ts";
import { currentPreferences } from "../../state/editorPreferences.ts";
import {
  beginStroke,
  endStroke,
  extendStroke,
  getPresentSession,
  panBy,
  reportPresentScroll,
  runPresenterCommand,
  setPresentScroll,
  setPointer,
  usePresentSession,
  zoomAtPointer,
} from "../../state/presentationSession.ts";
import { useEditor } from "../../state/store.ts";
import { NodeView } from "../canvas/NodeView.tsx";
import { normalizeDelta, wheelZoomFactor } from "../canvas/wheelModel.ts";
import { PresentOverlays } from "./PresentOverlays.tsx";
import {
  CLICK_SLOP,
  INK_MIN_SCREEN_DIST,
  INK_SCREEN_WIDTH,
  stageBox,
  stageCursor,
  stageFit,
  transitionStageBox,
  tourRoots,
  worldTransform,
  type StageBox,
} from "./presentStageModel.ts";

/** Diapositiva actual según el store (índice acotado). La comparten el escenario y la barra de herramientas. */
export function useStageSlide(): { pageId: string; slideId: string } {
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.presenting?.pageId ?? "");
  const index = useEditor((s) => s.presenting?.index ?? 0);
  const slides = useMemo(() => (doc && pageId ? slidesOf(doc, pageId) : []), [doc, pageId]);
  const slide = slides.length ? slides[Math.min(slides.length - 1, Math.max(0, index))] : undefined;
  return { pageId, slideId: slide?.id ?? "" };
}

/** Raíces del tour en su sitio real del mundo. */
const TourLayer = memo(function TourLayer({ nodes }: { nodes: readonly JavNode[] }) {
  return (
    <>
      {nodes.map((n) => (
        <NodeView key={n.id} node={n} parentLayout="root" />
      ))}
    </>
  );
});

type Press =
  | { kind: "draw"; id: number }
  | { kind: "tap"; id: number; x: number; y: number; lastX: number; lastY: number; moved: boolean };

export interface PresentStageProps {
  /** Recibe puntero, rueda y pellizco. Sin él solo pinta (miniaturas, capturas). */
  interactive: boolean;
  /** Un clic sin herramienta ni arrastre avanza (por defecto, sí). */
  advanceOnClick?: boolean;
  /** Clases extra del contenedor (radio, borde…). Ocupa el tamaño de su padre. */
  className?: string;
}

/**
 * Escenario de Presentar (spec 036 · D7): pinta la página bajo una cámara `WorldRect` encajada con `contain` en su
 * propio tamaño. Diapositivas: solo la actual, recortada a su caja; tour: las raíces visibles sin notas, recortadas
 * por `visibleRoots`. La cámara es el `transform` de un único elemento: los nodos no se vuelven a pintar al moverla.
 * Sirve igual en la ventana del público (portal en otro documento): mide y escucha con su `ownerDocument`.
 */
export function PresentStage({ interactive, advanceOnClick = true, className = "" }: PresentStageProps) {
  const doc = useEditor((s) => s.doc);
  const { pageId, slideId } = useStageSlide();
  const mode = usePresentSession((s) => s.mode);
  const camera = usePresentSession((s) => s.camera);
  const transition = usePresentSession((s) => s.transition);
  const tool = usePresentSession((s) => s.tool);
  const frameFit = usePresentSession((s) => s.frameFit);
  const scroll = usePresentSession((s) => s.scroll);
  const stageKey = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ w: 0, h: 0 });
  const [dragging, setDragging] = useState(false);

  const baseBox = useMemo(() => stageBox(doc, pageId, slideId, mode), [doc, pageId, slideId, mode]);
  const box = mode === "slides" ? transitionStageBox(baseBox, transition) : baseBox;
  // Pantalla completa de un frame: uno alto se ajusta al ancho y se desplaza; «100 %» usa píxeles reales. Sin zoom
  // propio de la presentación (cámara null); con él, manda la cámara de siempre.
  const scrolled: ScrollView | null = mode === "slides" && camera === null && box && view.w > 0 ? scrollView(box.slide, view, frameFit, scroll) : null;
  const fit = scrolled ? scrolled.fit : stageFit(camera, box, view);
  const canScroll = !!scrolled && (scrolled.max.x > 0 || scrolled.max.y > 0);

  const slideNode = useMemo(
    () => (mode === "slides" && slideId ? pageRoots(doc, pageId).find((n) => n.id === slideId) : undefined),
    [doc, pageId, slideId, mode],
  );
  const roots = useMemo(() => (mode === "tour" ? tourRoots(doc, pageId) : []), [doc, pageId, mode]);
  // Recorte del tour contra lo que de verdad se ve (más ancho que la cámara si la proporción difiere).
  const seen: WorldRect | null =
    mode === "tour" && view.w > 0 && fit.scale > 0
      ? { x: -fit.tx / fit.scale, y: -fit.ty / fit.scale, w: view.w / fit.scale, h: view.h / fit.scale }
      : null;
  const visibleKey = seen ? visibleRoots(roots, seen).join("\n") : "";
  const tourNodes = useMemo(() => {
    const ids = new Set(visibleKey ? visibleKey.split("\n") : []);
    return roots.filter((r) => ids.has(r.id)).map((r) => r.node);
  }, [roots, visibleKey]);

  // Lo último que vio el render, para los manejadores nativos (no se re-suscriben en cada fotograma).
  const latest = useRef<{ box: StageBox | null; view: { w: number; h: number }; advance: boolean; scrolled: ScrollView | null; canScroll: boolean }>({ box, view, advance: advanceOnClick, scrolled, canScroll });
  latest.current = { box, view, advance: advanceOnClick, scrolled, canScroll };

  // El teclado de la sesión desplaza con lo que mide cada ventana (flechas = línea, espacio y páginas = página).
  const maxX = canScroll ? scrolled!.max.x : 0;
  const maxY = canScroll ? scrolled!.max.y : 0;
  const scale = scrolled?.scale ?? 1;
  useEffect(() => {
    if (!interactive) return;
    reportPresentScroll(stageKey, maxX > 0 || maxY > 0 ? { max: { x: maxX, y: maxY }, pageH: view.h / scale, scale } : null);
    return () => reportPresentScroll(stageKey, null);
  }, [interactive, stageKey, maxX, maxY, scale, view.h]);

  // Tamaño propio, con el ResizeObserver de la ventana a la que pertenece el nodo.
  useEffect(() => {
    const el = ref.current;
    const win = el?.ownerDocument.defaultView;
    if (!el || !win) return;
    const measure = () => setView((v) => (v.w === el.clientWidth && v.h === el.clientHeight ? v : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const ro = new win.ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = ref.current;
    const win = el?.ownerDocument.defaultView;
    if (!el || !win || !interactive) return;

    let press: Press | null = null;
    let pending: { x: number; y: number } | null = null;
    let pan = { x: 0, y: 0 };
    let frame = 0;

    const fitNow = () => latest.current.scrolled && !getPresentSession().camera ? latest.current.scrolled.fit : stageFit(getPresentSession().camera, latest.current.box, latest.current.view);
    /** Desplaza el frame en pantalla (px de pantalla), acotado a lo que mide esta ventana. */
    const scrollScreen = (dx: number, dy: number) => {
      const sv = latest.current.scrolled;
      if (!sv || !latest.current.canScroll) return;
      const s = getPresentSession().scroll;
      setPresentScroll(clampScroll({ x: s.x + dx / sv.scale, y: s.y + dy / sv.scale }, sv.max));
    };
    const local = (e: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    // Un fotograma, un cambio de sesión: el puntero llega a 120 Hz en algunos equipos.
    const flush = () => {
      if (frame) win.cancelAnimationFrame(frame);
      frame = 0;
      const fit = fitNow();
      if (pan.x || pan.y) {
        // Sin zoom, arrastrar un frame alto lo desplaza (dedo o ratón, como una página).
        if (getPresentSession().camera) panBy({ x: -pan.x / fit.scale, y: -pan.y / fit.scale });
        else scrollScreen(-pan.x, -pan.y);
        pan = { x: 0, y: 0 };
      }
      const p = pending;
      pending = null;
      if (!p) return;
      const world = toWorld(fit, p);
      if (press?.kind === "draw") extendStroke(world, INK_MIN_SCREEN_DIST / fit.scale);
      else {
        const t = getPresentSession().tool;
        if (t === "laser" || t === "spotlight") setPointer(world);
      }
    };
    const schedule = () => {
      if (!frame) frame = win.requestAnimationFrame(flush);
    };

    const release = (id: number) => {
      if (el.hasPointerCapture(id)) el.releasePointerCapture(id);
    };

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || press) return;
      const p = local(e);
      const fit = fitNow();
      const t = getPresentSession().tool;
      if (t === "draw") {
        e.preventDefault();
        el.setPointerCapture(e.pointerId);
        press = { kind: "draw", id: e.pointerId };
        beginStroke(toWorld(fit, p), INK_SCREEN_WIDTH / fit.scale);
      } else if (t === "none") {
        el.setPointerCapture(e.pointerId);
        press = { kind: "tap", id: e.pointerId, x: p.x, y: p.y, lastX: p.x, lastY: p.y, moved: false };
      } else {
        setPointer(toWorld(fit, p));
      }
    };

    const onMove = (e: PointerEvent) => {
      const p = local(e);
      if (press?.kind === "tap" && press.id === e.pointerId) {
        const movable = !!getPresentSession().camera || latest.current.canScroll;
        if (!press.moved && Math.hypot(p.x - press.x, p.y - press.y) > CLICK_SLOP) {
          press.moved = true;
          if (movable) setDragging(true);
        }
        if (press.moved && movable) {
          pan = { x: pan.x + p.x - press.lastX, y: pan.y + p.y - press.lastY };
          schedule();
        }
        press.lastX = p.x;
        press.lastY = p.y;
        return;
      }
      pending = p;
      schedule();
    };

    const onUp = (e: PointerEvent) => {
      if (!press || press.id !== e.pointerId) return;
      const done = press;
      if (done.kind === "draw") {
        pending = local(e);
        flush();
        endStroke();
      } else {
        flush();
        setDragging(false);
      }
      press = null;
      release(e.pointerId);
      if (done.kind === "tap" && !done.moved && e.type === "pointerup" && latest.current.advance) {
        runPresenterCommand({ kind: "nav", action: "next" });
      }
    };

    const onLeave = () => {
      if (press) return;
      pending = null;
      const t = getPresentSession().tool;
      if (t === "laser" || t === "spotlight") setPointer(null);
    };

    const onWheel = (e: WheelEvent) => {
      const fit = fitNow();
      const zooming = e.ctrlKey || e.metaKey;
      if (zooming) {
        // ⌘/Ctrl + rueda o pellizco (llega con ctrlKey): al puntero, 1:1 y sin animar. Nunca el zoom del navegador.
        e.preventDefault();
        const { dy } = normalizeDelta(e, false);
        // Desde lo que se ve: con un frame desplazado, el zoom no salta a la caja entera.
        const from = latest.current.scrolled && !getPresentSession().camera ? visibleWorld(fit, latest.current.view) : undefined;
        zoomAtPointer(toWorld(fit, local(e)), wheelZoomFactor(dy, currentPreferences().invertZoom), from);
        return;
      }
      if (!getPresentSession().camera) {
        // Rueda o trackpad sobre un frame que no cabe: desplazamiento real, 1:1 con el gesto.
        if (!latest.current.canScroll) return;
        e.preventDefault();
        const d = normalizeDelta(e, e.shiftKey);
        scrollScreen(d.dx, d.dy);
        return;
      }
      e.preventDefault();
      const d = normalizeDelta(e, e.shiftKey);
      panBy({ x: d.dx / fit.scale, y: d.dy / fit.scale });
    };

    const onContext = (e: MouseEvent) => e.preventDefault();

    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    el.addEventListener("pointerleave", onLeave);
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("contextmenu", onContext);
    return () => {
      if (frame) win.cancelAnimationFrame(frame);
      if (press?.kind === "draw") endStroke();
      if (press) release(press.id);
      setDragging(false);
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
      el.removeEventListener("pointerleave", onLeave);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("contextmenu", onContext);
    };
  }, [interactive]);

  const cursor = interactive ? stageCursor(tool, camera !== null || canScroll, dragging) : "";

  return (
    <div
      ref={ref}
      data-jav-present-stage=""
      className={`relative size-full touch-none overflow-hidden bg-black select-none ${interactive ? "" : "pointer-events-none"} ${cursor} ${className}`}
    >
      {box && view.w > 0 && (
        <div
          aria-hidden="true"
          data-jav-present-world=""
          className="pointer-events-none absolute top-0 left-0"
          style={{ transform: worldTransform(fit), transformOrigin: "0 0", ["--jav-zoom" as string]: fit.scale }}
        >
          {mode === "slides" ? slideNode && <TransitionLayer node={slideNode} rect={box.slide} transition={transition} /> : <TourLayer nodes={tourNodes} />}
        </div>
      )}
      {box && view.w > 0 && <PresentOverlays fit={fit} view={view} camera={camera ?? box.base} mode={mode} slideId={slideId} />}
    </div>
  );
}
