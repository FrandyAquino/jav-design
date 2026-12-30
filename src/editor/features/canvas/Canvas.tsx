import { isWebFrameRoot, useWebFrame } from "../../state/webFrame.ts";
import './subtreeContainment.css';
import { releasePreviews } from './overviewHit.ts';
import { checkEditableFrame } from "../../services/editableFrame.ts";
import { useDrawing } from "../../state/drawing.ts";
import { useResponsive } from "../../state/responsive.ts";
import { resolveResponsiveTree } from "../../../core/model/responsive.ts";
import { lazy, memo, Suspense, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { JavNode } from "../../../core/model/types.ts";
import { BackToContent } from "./BackToContent.tsx";
import { ErrorBoundary } from "../../ui/ErrorBoundary.tsx";
import { sameMountedRoots } from "./cullModel.ts";
import { pointedLayer } from './deepSelect.ts';
import { pageById } from "../../../core/model/pages.ts";
import { resolveColor } from "../../../core/render/resolve.ts";
import { isLight } from "../../lib/color.ts";
import { pageRoots } from "../../lib/doc.ts";
import type { ScreenRect } from "../../lib/dom.ts";
import { shownDocument } from "../../state/drafts.ts";
import { useEditor } from "../../state/store.ts";
import { useCanvasLive } from "../../state/canvasLive.ts";
import { backdropStyle } from "./canvasBackdrop.ts";
import type { CanvasCtl } from "./canvasController.ts";
import type { Drag, Point } from "./canvasDrag.ts";
import { canvasPointerDown } from "./canvasPointerDown.ts";
import { canvasPointerMove, settleDrag } from "./canvasPointerMove.ts";
import { cancelGesture, canvasContextMenu, canvasDoubleClick, canvasPointerUp } from "./canvasPointerUp.ts";
import { ColumnGrids, GapLayer, MeasureLayer, PixelGrid } from "./CanvasAids.tsx";
import { CanvasEmpty } from "./CanvasEmpty.tsx";
import { ZoomControl } from "./ZoomControl.tsx";
import { clampZoom } from "../../lib/camera.ts";
import { DocumentFonts } from "./DocumentFonts.tsx";
import { setHitZoom } from "./hitZoom.ts";
import { libraryDropHandlers } from "./libraryDrop.ts";
import type { MeasureSegment } from "./measureModel.ts";
import { NodeView } from "./NodeView.tsx";
import { Overlay, type Guide } from "./Overlay.tsx";
import { LinePreview, PenLayer } from "./PenLayer.tsx";
import { Rulers } from "./Rulers.tsx";
import { ScaleBar } from "./ScaleBar.tsx";
import type { WorldGap } from "./spacingModel.ts";
import { useCanvasKeys } from "./useCanvasKeys.ts";
import { useCanvasView } from "./useCanvasView.ts";
import { useCanvasWheel } from "./useCanvasWheel.ts";
import { useRootCulling } from "./useRootCulling.ts";
const DocumentOverview = lazy(() => import("../overview/DocumentOverview.tsx"));
// Vista general apagada por defecto; un almacenamiento bloqueado (SecurityError) no debe impedir cargar el editor.
const minimapEnabled = (() => { try { return globalThis.localStorage?.getItem("jav.minimap") === "1"; } catch { return false; } })();
const DrawingOverlay = lazy(() => import("../drawing/DrawingOverlay.tsx"));
const HumanOverlay = lazy(() => import("../collaboration/HumanOverlay.tsx"));
const DevOverlay = lazy(() => import('../handoff/DevOverlay.tsx'));
const LiveFrame = lazy(() => import("./LiveFrame.tsx"));
// Frame web (barra, modo vivo): solo se descarga con un frame web elegido o vivo.
const WebFrameLayer = lazy(() => import("./WebFrameLayer.tsx"));
const WebFramePrompt = lazy(() => import("./WebFramePrompt.tsx"));
const CommentsOverlay = lazy(() => import("../comments/CommentsOverlay.tsx").then(m => ({ default: m.CommentsOverlay })));

interface WorldRootsProps {
  roots: readonly JavNode[];
  mounted: ReadonlySet<string> | null;
  responsiveRoot: JavNode | null;
  overview: boolean;
  pinned: ReadonlySet<string>;
}

// Desplazar la cámara solo cambia la transformación del mundo mientras se mantengan
// las mismas raíces y su nivel de detalle. NodeView conserva sus suscripciones locales.
const WorldRoots = memo(function WorldRoots({ roots, mounted, responsiveRoot, overview, pinned }: WorldRootsProps) {
  const visible = mounted ? roots.filter(n => mounted.has(n.id)) : roots;
  // Una capa que no se puede pintar deja su hueco vacío; el resto del lienzo sigue. Se reintenta al cambiar.
  return visible.map(n => <ErrorBoundary key={n.id} part={`«${n.name ?? n.type}»`} resetKey={n} toast>
    <NodeView node={responsiveRoot?.id === n.id ? responsiveRoot : n}
      parentLayout="root" codeSurface overview={overview && !pinned.has(n.id) ? true : undefined} />
  </ErrorBoundary>);
}, (a, b) => a.roots === b.roots && a.responsiveRoot === b.responsiveRoot && a.overview === b.overview &&
  (!a.overview || a.pinned === b.pinned) && sameMountedRoots(a.mounted, b.mounted));

/**
 * Lienzo: compone el mundo (nodos), las capas de ayuda y los gestos. La lógica de cada gesto vive en
 * `canvasPointerDown/Move/Up.ts` sobre un `CanvasCtl` (refs y setters de aquí); este componente solo conecta.
 */
export function Canvas() {
  const drawing = useDrawing(s => Boolean(s.mode || s.draft));
  const responsivePreview = useResponsive(s=>s.preview);
  const responsiveDocId = useEditor(s=>s.docId);
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  // Lo que se pinta incluye lo que un agente está escribiendo; `doc` sigue siendo el confirmado.
  const roots = useEditor((s) => pageRoots(shownDocument(s), s.pageId));
  const responsiveActive = responsivePreview?.docId===responsiveDocId && roots.some(n=>n.id===responsivePreview.rootId&&n.responsive?.enabled);
  // La cámara no cambia el árbol responsive: conservar sus nodos permite que NodeView omita repintados.
  const responsiveRoot = useMemo(() => {
    if (!doc || responsivePreview?.docId !== responsiveDocId) return null;
    const root = roots.find(n => n.id === responsivePreview.rootId && n.responsive?.enabled);
    return root ? resolveResponsiveTree(doc, root, responsivePreview.width) : null;
  }, [doc, roots, responsiveDocId, responsivePreview]);
  const camera = useEditor((s) => s.camera);
  useLayoutEffect(() => setHitZoom(camera.zoom), [camera.zoom]);
  const tool = useEditor((s) => s.tool);
  const live = useCanvasLive((s) => s.live !== null);
  const dev = useEditor(s => s.tab === 'dev');
  const showGrid = useEditor((s) => s.showGrid);
  const pageBackground = useEditor((s) => (s.doc ? (pageById(s.doc, s.pageId) ?? s.doc.pages[0])?.background : undefined));
  const variables = useEditor((s) => s.doc?.variables);
  // isLight lee un píxel de un canvas: solo cuando cambia el fondo, no en cada frame de pan/zoom.
  const backdrop = useMemo(() => {
    const d = useEditor.getState().doc;
    const background = pageBackground && d ? resolveColor(d, pageBackground) : undefined;
    return { background, light: background ? isLight(background) : null, gradient: !!background && background.includes("gradient(") };
  }, [pageBackground, variables]);
  const viewportRef = useRef<HTMLDivElement>(null);
  const webLive = useWebFrame((s) => !!s.live);
  const webSelected = useEditor((s) => s.selection.length === 1 && !!s.doc && isWebFrameRoot(s.selection[0]!));
  const webFrame = webLive || webSelected;
  const webPrompt = useWebFrame((s) => s.prompt);
  useLayoutEffect(() => checkEditableFrame(doc, viewportRef.current), [doc]);
  const drag = useRef<Drag | null>(null);
  const lastWorld = useRef<Point>({ x: 0, y: 0 });
  const lastClient = useRef<Point | null>(null);
  const ctlRef = useRef<CanvasCtl | null>(null);
  const [panning, setPanning] = useState(false);
  const [boxRect, setBoxRect] = useState<{ r: ScreenRect; kind: "create" | "marquee" | "zoom"; scope?: string | null } | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [gaps, setGaps] = useState<WorldGap[]>([]);
  const [measure, setMeasure] = useState<MeasureSegment[]>([]);
  const [dropLine, setDropLine] = useState<ScreenRect | null>(null);
  // Mientras se rota: ángulo para la píldora y cursor fijo en todo el viewport (D6).
  const [rotating, setRotating] = useState<{ angle: number; cursor: string } | null>(null);
  const [scaling, setScaling] = useState<number | null>(null);
  /** Línea o flecha en curso (spec 020 · D9): la vista previa es la línea, no la caja. */
  const [line, setLine] = useState<{ a: Point; b: Point } | null>(null);
  const view = useCanvasView(viewportRef, roots);
  // Culling (Sprint 7 · requisito 8): solo las raíces que pueden verse, más las que una interacción necesita.
  const { mounted, candidates, overview, pinned } = useRootCulling(viewportRef, roots, !responsiveActive && !dev && tool !== "interact", boxRect?.scope);
  const { space, alt } = useCanvasKeys(ctlRef);

  const ctl: CanvasCtl = {
    viewportRef, drag, lastWorld, lastClient, space,
    setPanning, setBoxRect, setGuides, setGaps, setMeasure, setDropLine, setRotating, setScaling, setLine,
    ...view,
  };
  ctlRef.current = ctl;

  // Rueda: pan, scroll de frames (Interactuar o ⌥) y, con pellizco o ⌘/Ctrl, zoom hacia el cursor (spec 017 · D5).
  useCanvasWheel(viewportRef, clampZoom);

  const cursor = rotating
    ? rotating.cursor
    : panning
      ? "grabbing"
      : space || tool === "hand"
        ? "grab"
        : tool === "zoom"
          ? alt ? "zoom-out" : "zoom-in"
          : tool === "select" || tool === "scale" || tool === "interact" ? "default" : "crosshair";

  return (
    <div
      ref={viewportRef}
      tabIndex={-1}
      aria-label="Canvas de diseño"
      data-jav-viewport=""
      data-jav-interact={tool === "interact" ? "" : undefined}
      data-jav-tool={tool}
      className="absolute inset-0 overflow-hidden select-none outline-none"
      style={{ cursor, ...backdropStyle(backdrop, camera, showGrid) }}
      onPointerDown={(e) => {
        if(responsiveActive){const id=pointedLayer(e.target as Element);if(id)useEditor.getState().setSelection([id]);return;}
        if(dev && e.button===0 && !space && tool!=='hand') {
          const id=pointedLayer(e.target as Element);useEditor.getState().setSelection(id?[id]:[]);return;
        }
        canvasPointerDown(ctl,e);
      }}
      onPointerMove={(e) => {
        if(dev && !drag.current){useEditor.getState().setHover(pointedLayer(e.target as Element));return;}
        canvasPointerMove(ctl,e);
      }}
      onPointerUp={(e) => { settleDrag(ctl, e); canvasPointerUp(ctl, e); }}
      onPointerCancel={() => cancelGesture(ctl)}
      onLostPointerCapture={() => { if (drag.current) cancelGesture(ctl); }}
      onPointerLeave={() => {
        if (drag.current) return;
        // Fuera del lienzo, ⌘ no debe previsualizar con la última posición del puntero.
        releasePreviews();
        lastClient.current = null;
        useEditor.getState().setHover(null);
        setMeasure((m) => (m.length ? [] : m));
      }}
      onDoubleClick={dev || responsiveActive ? undefined : canvasDoubleClick}
      onContextMenu={(e) => canvasContextMenu(ctl, e)}
      {...libraryDropHandlers(ctl)}
    >
      <Suspense fallback={null}><HumanOverlay /></Suspense>
      <div
        key={pageId}
        data-jav-world=""
        className="absolute top-0 left-0 animate-fade-in motion-reduce:animate-none"
        // El zoom del hit-test de vectores no va aquí (`hitZoom.ts`): heredado, recalcularía el estilo de todo el mundo.
        style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`, transformOrigin: "0 0" }}
      >
        <WorldRoots roots={candidates} mounted={mounted} responsiveRoot={responsiveRoot} overview={overview} pinned={pinned} />
      </div>
      {/* Frame vivo (Interactuar en el sitio): copia interactiva encima del suyo, con la misma cámara. */}
      {live && <Suspense fallback={null}><LiveFrame viewportRef={viewportRef} /></Suspense>}
      {webFrame && <Suspense fallback={null}><WebFrameLayer viewportRef={viewportRef} /></Suspense>}
      {webPrompt && <Suspense fallback={null}><WebFramePrompt /></Suspense>}
      {/* Ayudas encima del contenido y debajo de la selección: columnas y rejilla de píxeles. */}
      <div className="pointer-events-none absolute inset-0">
        <ColumnGrids viewportRef={viewportRef} />
        <PixelGrid camera={camera} />
      </div>
      <Overlay viewportRef={viewportRef} box={boxRect} guides={guides} dropLine={dropLine} rotating={rotating?.angle ?? null} scaling={scaling} />
      {!!doc?.comments?.length && <Suspense fallback={null}><CommentsOverlay onOpen={() => { void import("../creative/launcher.tsx").then(m => m.openCreativeTools()); }} /></Suspense>}
      <div className="pointer-events-none absolute inset-0">
        <GapLayer gaps={gaps} camera={camera} />
        <MeasureLayer segments={measure} camera={camera} />
      </div>
      <Rulers viewportRef={viewportRef} />
      {/* Minimapa opcional: oculto salvo `localStorage["jav.minimap"] = "1"` (tapaba el lienzo y la web viva). */}
      {minimapEnabled && <Suspense fallback={null}><DocumentOverview viewportRef={viewportRef} /></Suspense>}
      <ZoomControl viewportRef={viewportRef} />
      {!live && !webLive && <BackToContent viewportRef={viewportRef} />}
      {drawing && <Suspense fallback={null}><DrawingOverlay /></Suspense>}
      {tool === "scale" && <ScaleBar />}
      {line && <LinePreview a={line.a} b={line.b} />}
      {tool === "pen" && <PenLayer viewportRef={viewportRef} space={space} />}
      <DocumentFonts />
      {dev && <Suspense fallback={null}><DevOverlay viewportRef={viewportRef}/></Suspense>}
      {doc && roots.length === 0 && <CanvasEmpty viewportRef={viewportRef} toWorld={view.toWorld} />}
    </div>
  );
}
