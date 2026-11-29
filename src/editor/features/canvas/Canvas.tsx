import { Bot, Frame } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { reorderIndex } from "../../../core/operations/edit.ts";
import { newId } from "../../../core/model/id.ts";
import { dropTarget } from "../../../core/library/catalog.ts";
import type { Op } from "../../../core/operations/ops.ts";
import { opsFromPatches } from "../../../core/operations/patchOps.ts";
import { collectIds, locate } from "../../../core/model/tree.ts";
import type { JavDocument, NodeProps } from "../../../core/model/types.ts";
import { insertDroppedFiles } from "../../state/importFiles.ts";
import { pageById } from "../../../core/model/pages.ts";
import { resolveColor } from "../../../core/render/resolve.ts";
import { isLight } from "../../lib/color.ts";
import { isAbsolute, isLocked, pageRoots, unlockedPath } from "../../lib/doc.ts";
import { idPath, nodeEl, type ScreenRect } from "../../lib/dom.ts";
import { LIBRARY_MIME, clearLibraryDrag, currentLibraryDrag, insertLibraryItem, readLibraryDrag } from "../libraries/insert.ts";
import { sendOps } from "../../services/net.ts";
import { useEditor, type Camera, type Tool } from "../../state/store.ts";
import { isMac } from "../../ui/tooltipModel.ts";
import { DocumentFonts } from "./DocumentFonts.tsx";
import { NodeView } from "./NodeView.tsx";
import { Overlay, type Guide } from "./Overlay.tsx";
import { HANDLES, type Handle } from "./handleModel.ts";
import { scaleCommit, snapMirrors, startGroupResize, startScale, transformDragIds, transformPreview, type TransformDrag as HandleDrag, unionRect } from "./groupDrag.ts";
import { ScaleBar } from "./ScaleBar.tsx";
import { SNAP_PX, snapResize, snapTargetsFrom, type SnapTargets, type WorldGuide, type WorldRect } from "./snap.ts";
import { rotateTo, startResize, startRotate, type Mods, type RotateDrag } from "./transformDrag.ts";
import { commitScale } from "../../state/scaleActions.ts";
import { hitIds, marqueeCandidates, marqueeScope } from "./marqueeModel.ts";
import { pointerOnScrollbar, useCanvasWheel } from "./useCanvasWheel.ts";
import { isClick, linkAction } from "./interactModel.ts";
import { openCanvasLink } from "../../state/interactActions.ts";
import { LINE_TOOLS, drawnShape, isDrawnShape, lineEnd, shapeBox } from "./penModel.ts";
import { LinePreview, PenLayer } from "./PenLayer.tsx";
import { containerChildren, doubleClickNext, reorderParent } from "./slotPick.ts";
import { containerRefOf } from "../../../core/model/slots.ts";
import { invert, type Mat2 } from "../../../core/model/transform.ts";
import { parentMatrix } from "./transformDrag.ts";
import { Rulers } from "./Rulers.tsx";
import { PrecisionOverlay } from "./PrecisionOverlay.tsx";
import { type Distance } from "./precisionModel.ts";
import { useZoomGesture } from "./useZoomGesture.ts";

import { movePreview, type MoveItem } from "./movePreview.ts";

type Point = { x: number; y: number };
type TransformDrag = HandleDrag & { snap: SnapTargets | null; moved: boolean };

type Drag =
  | { kind: "pan"; start: Point; camera: Camera; link?: string | null }
  | { kind: "move"; start: Point; items: MoveItem[]; siblings: WorldRect[]; moved: boolean; box: WorldRect | null; snap: SnapTargets | null }
  | TransformDrag
  | RotateDrag
  | { kind: "create"; tool: Tool; start: Point; current: Point; parent: string | null; origin: Point; flow: boolean }
  // `scope`: contenedor del recuadro con ⌘ (null = página). `pending`: ⌘ pulsado sobre una capa, aún sin moverse 3 px (D5).
  | { kind: "marquee"; start: Point; base: string[]; scope: string | null; prev: string[]; pending: { client: Point; picked: string; shift: boolean } | null }
  | { kind: "reorder"; id: string; parent: string; horizontal: boolean; start: Point; moved: boolean; index: number | null };

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 8;
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

import { pick, newNode } from "./canvasCreation.ts";

export function Canvas() {
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const roots = useEditor((s) => pageRoots(s.doc, s.pageId));
  const camera = useEditor((s) => s.camera);
  const tool = useEditor((s) => s.tool);
  const fitRequest = useEditor((s) => s.fitRequest);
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
  const drag = useRef<Drag | null>(null);
  const [space, setSpace] = useState(false);
  const zoomGesture = useZoomGesture(viewportRef, space);
  const [altDown, setAltDown] = useState(false);
  const [spacing, setSpacing] = useState<Distance[]>([]);
  const [panning, setPanning] = useState(false);
  const [boxRect, setBoxRect] = useState<{ r: ScreenRect; kind: "create" | "marquee" } | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [dropLine, setDropLine] = useState<ScreenRect | null>(null);
  // Mientras se rota: ángulo para la píldora y cursor fijo en todo el viewport (D6).
  const [rotating, setRotating] = useState<{ angle: number; cursor: string } | null>(null);
  const [scaling, setScaling] = useState<number | null>(null);
  /** Línea o flecha en curso (spec 020 · D9): la vista previa es la línea, no la caja. */
  const [line, setLine] = useState<{ a: Point; b: Point } | null>(null);
  /** Último puntero (mundo) del arrastre: Mayús/Alt/⌘ recalculan la vista previa sin mover el ratón (D3). */
  const lastWorld = useRef<Point>({ x: 0, y: 0 });
  const cancelDrag = () => {
    if (!drag.current) return;
    drag.current = null;
    useEditor.getState().setPatches({});
    setGuides([]); setSpacing([]); setBoxRect(null); setDropLine(null); setRotating(null); setScaling(null); setLine(null); setPanning(false);
  };
  useEffect(() => {
    const unsubscribe = useEditor.subscribe((s, prev) => {
      if (s.docId !== prev.docId || s.pageId !== prev.pageId || s.tool !== prev.tool || (s.camera !== prev.camera && drag.current?.kind !== "pan")) cancelDrag();
    });
    const key = (e: KeyboardEvent) => {
      if (e.key === "Alt") setAltDown(e.type === "keydown");
      if (e.key === "Escape" && drag.current) { e.preventDefault(); e.stopImmediatePropagation(); cancelDrag(); }
    };
    const blur = () => { cancelDrag(); setSpace(false); setAltDown(false); };
    window.addEventListener("keydown", key, true); window.addEventListener("keyup", key, true); window.addEventListener("blur", blur);
    return () => { unsubscribe(); window.removeEventListener("keydown", key, true); window.removeEventListener("keyup", key, true); window.removeEventListener("blur", blur); };
  }, []);

  const toWorld = useCallback((clientX: number, clientY: number): Point => {
    const r = viewportRef.current!.getBoundingClientRect();
    const c = useEditor.getState().camera;
    return { x: (clientX - r.left - c.x) / c.zoom, y: (clientY - r.top - c.y) / c.zoom };
  }, []);

  const worldRectOf = useCallback(
    (el: Element): WorldRect => {
      const b = el.getBoundingClientRect();
      const p = toWorld(b.left, b.top);
      const z = useEditor.getState().camera.zoom;
      return { x: p.x, y: p.y, w: b.width / z, h: b.height / z };
    },
    [toWorld],
  );

  const toScreen = (p: Point): Point => {
    const c = useEditor.getState().camera;
    return { x: p.x * c.zoom + c.x, y: p.y * c.zoom + c.y };
  };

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
  }, [worldRectOf]);

  useEffect(() => {
    if (!fitRequest) return;
    let raf = requestAnimationFrame(() => { raf = requestAnimationFrame(fit); });
    return () => cancelAnimationFrame(raf);
  }, [fitRequest, fit]);

  // Rueda: pan, scroll de frames (Interactuar o ⌥) y, con pellizco o ⌘/Ctrl, zoom hacia el cursor (spec 017 · D5).
  useCanvasWheel(viewportRef, clampZoom);

  useEffect(() => {
    const isTyping = (t: EventTarget | null) =>
      t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
    // Controles que Espacio debe poder activar: el lienzo no intercepta la tecla sobre ellos.
    const activatable = (t: EventTarget | null) =>
      t instanceof Element &&
      !!t.closest("button, [role=switch], [role^=menuitem], [role=radio], [role=tab], [role=option], a[href], summary");
    const down = (e: KeyboardEvent) => {
      if (e.code === "Space" && !isTyping(e.target) && !activatable(e.target)) {
        e.preventDefault();
        setSpace(true);
      }
    };
    const up = (e: KeyboardEvent) => e.code === "Space" && setSpace(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  /** Bordes y centros de hermanos y del padre, para alinear lo que se mueve o se redimensiona. */
  const snapTargets = (doc: JavDocument, ids: string[]): SnapTargets | null => {
    // El contenido de un slot se imanta a su slot (`inst/slot`) y a los demás de ese slot.
    const parents = new Set(ids.map((id) => containerRefOf(doc, id)));
    if (parents.size !== 1) return null;
    const parentId = [...parents][0];
    const siblings = parentId ? containerChildren(doc, parentId) : pageRoots(doc, useEditor.getState().pageId);
    const els = siblings.filter((s) => !ids.includes(s.id) && s.visible !== false).map((s) => nodeEl(s.id));
    if (parentId) els.push(nodeEl(parentId));
    const targets = snapTargetsFrom(els.filter((el) => !!el).map(worldRectOf));
    const s = useEditor.getState();
    if (s.showRulers) for (const guide of doc.pages.find((p) => p.id === s.pageId)?.guides ?? []) {
      const r = { x: guide.axis === "x" ? guide.position : 0, y: guide.axis === "y" ? guide.position : 0, w: 0, h: 0 };
      (guide.axis === "x" ? targets.xs : targets.ys).unshift({ v: guide.position, r });
    }
    return targets;
  };

  const screenGuides = (gs: WorldGuide[]): Guide[] => {
    const z = useEditor.getState().camera.zoom;
    return gs.map((g) => ({ ...toScreen(g), w: g.w * z, h: g.h * z }));
  };

  /** Vista previa de redimensionar, redimensionar varias o escalar con los modificadores de `mods` (D3–D7). */
  const previewTransform = (d: TransformDrag, world: Point, mods: Mods) => {
    const state = useEditor.getState();
    lastWorld.current = world;
    if (!d.moved && Math.hypot(world.x - d.start.x, world.y - d.start.y) * state.camera.zoom < 2) return;
    d.moved = true;
    const t = d.snap;
    const r = transformPreview(d, world, mods, t && state.snap ? (box, edges) => snapResize(box, edges, t, SNAP_PX / state.camera.zoom, snapMirrors(d, mods)) : undefined);
    state.setPatches(r.patches);
    setScaling(r.factor);
    setGuides(screenGuides(r.guides));
  };

  const modsOf = (e: { shiftKey: boolean; altKey: boolean; metaKey: boolean; ctrlKey: boolean }): Mods => ({ shift: e.shiftKey, alt: e.altKey, noSnap: e.metaKey || e.ctrlKey });

  // Mayús/Alt/⌘ durante un arrastre de tirador: recalcula al momento, sin mover el puntero (D3).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const d = drag.current;
      if (!d || (d.kind !== "resize" && d.kind !== "group-resize" && d.kind !== "scale")) return;
      if (!["Shift", "Alt", "Meta", "Control"].includes(e.key)) return;
      if (e.key === "Alt") e.preventDefault();
      previewTransform(d, lastWorld.current, modsOf(e));
    };
    const types = ["keydown", "keyup"] as const;
    types.forEach((t) => window.addEventListener(t, onKey));
    return () => types.forEach((t) => window.removeEventListener(t, onKey));
  });

  /** Posición de inserción al reordenar dentro de un auto-layout, y línea indicadora. */
  const reorderTarget = (d: Extract<Drag, { kind: "reorder" }>, world: Point) => {
    const state = useEditor.getState();
    // `d.parent` puede ser `inst/slot`: los hermanos son el contenido de ese slot y el índice, el del slot.
    const siblings = containerChildren(state.doc!, d.parent);
    const kids = siblings.filter((k) => k.visible !== false && k.absolute !== true);
    let index = kids.length;
    let line: ScreenRect | null = null;
    const rects = kids.map((k) => ({ id: k.id, r: nodeEl(k.id) ? worldRectOf(nodeEl(k.id)!) : null }));
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i].r;
      if (!r) continue;
      const mid = d.horizontal ? r.x + r.w / 2 : r.y + r.h / 2;
      if ((d.horizontal ? world.x : world.y) < mid) {
        index = siblings.findIndex((k) => k.id === rects[i].id);
        const a = toScreen({ x: r.x, y: r.y });
        const z = state.camera.zoom;
        line = d.horizontal ? { x: a.x - 2, y: a.y, w: 0, h: r.h * z } : { x: a.x, y: a.y - 2, w: r.w * z, h: 0 };
        break;
      }
    }
    if (!line) {
      const last = [...rects].reverse().find((x) => x.r)?.r;
      if (last) {
        const z = state.camera.zoom;
        const a = toScreen({ x: last.x + (d.horizontal ? last.w : 0), y: last.y + (d.horizontal ? 0 : last.h) });
        line = d.horizontal ? { x: a.x + 2, y: a.y, w: 0, h: last.h * z } : { x: a.x, y: a.y + 2, w: last.w * z, h: 0 };
      }
      index = siblings.length;
    }
    return { index, line };
  };

  /** Arrastre desde Librerías: resalta el frame destino y, en auto layout, muestra la línea de inserción. */
  const libraryDragOver = (clientX: number, clientY: number) => {
    const state = useEditor.getState();
    if (!state.doc) return;
    // `getData` no está disponible en dragover: se usa un tamaño provisional.
    const t = dropTarget(
      state.doc,
      idPath(document.elementFromPoint(clientX, clientY)),
      toWorld(clientX, clientY),
      { w: 24, h: 24 },
      (id) => {
        const el = nodeEl(id);
        return el ? worldRectOf(el) : null;
      },
      // Con la ref se evita resaltar un frame que el drop rechazará por ciclo.
      (() => {
        const d = currentLibraryDrag();
        return d?.kind === "component" ? d.ref : undefined;
      })(),
    );
    if (t.parent !== state.hover) state.setHover(t.parent);
    if (t.marker) {
      const a = toScreen(t.marker);
      const z = state.camera.zoom;
      setDropLine({ x: a.x, y: a.y, w: t.marker.w * z, h: t.marker.h * z });
    } else setDropLine(null);
  };

  const clearLibraryDrop = () => {
    setDropLine(null);
    useEditor.getState().setHover(null);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const state = useEditor.getState();
    if (!state.doc) return;
    const target = e.target as HTMLElement;
    if (target.closest("[data-jav-ignore]")) return;
    // Botón derecho (o ⌃clic en Mac): lo resuelve onContextMenu, sin capturar el puntero ni empezar arrastres.
    if (e.button === 2 || (e.button === 0 && e.ctrlKey && !e.metaKey && isMac())) return;
    if (state.editingText) state.setEditingText(null);
    // Interactuar: la barra de scroll nativa de un frame se arrastra sola; arrastrar en otro sitio mueve el lienzo (D4).
    if (state.tool === "interact" && e.button === 0 && !space && pointerOnScrollbar(e.clientX, e.clientY, state.camera.zoom)) return;
    viewportRef.current!.setPointerCapture(e.pointerId);
    const world = toWorld(e.clientX, e.clientY);

    if (e.button === 1 || space || state.tool === "hand" || state.tool === "interact") {
      const link = state.tool === "interact" && e.button === 0 && !space ? target.closest<HTMLElement>("[data-jav-href]")?.dataset.javHref : null;
      drag.current = { kind: "pan", start: { x: e.clientX, y: e.clientY }, camera: state.camera, link };
      setPanning(true);
      return;
    }
    if (e.button !== 0) return;

    const handle = target.closest<HTMLElement>("[data-jav-handle]");
    if (handle && state.selection.length > 0) {
      const id = state.selection[0];
      const kind = handle.dataset.javHandle ?? "";
      if (kind.startsWith("rotate-") && state.selection.length === 1) {
        const d = startRotate(state.doc, id, { x: e.clientX, y: e.clientY });
        if (!d) return;
        drag.current = d;
        // El cursor de la zona se queda fijo durante todo el arrastre, aunque el puntero salga de ella.
        setRotating({ angle: d.r0, cursor: getComputedStyle(handle).cursor });
        return;
      }
      if (!HANDLES.includes(kind as Handle)) return;
      const h = kind as Handle;
      const sel = state.selection;
      // Escala: varias o una; si no, una capa se redimensiona sola y varias como bloque (D6, D7).
      const d = state.tool === "scale" ? startScale(state.doc, sel, h, world) : sel.length === 1 ? startResize(state.doc, id, h, world) : startGroupResize(state.doc, sel, h, world);
      if (!d) return;
      // Una capa con rotación en la cadena no se imanta (D5): `resizePatch`/`scaleAt` ya lo comprueban.
      drag.current = { ...d, snap: snapTargets(state.doc, transformDragIds(d)), moved: false };
      lastWorld.current = world;
      return;
    }

    // Escala se comporta como Seleccionar fuera de los tiradores (D7): nunca crea.
    if (state.tool !== "select" && state.tool !== "scale") {
      const path = idPath(document.elementFromPoint(e.clientX, e.clientY));
      const parent = [...path].reverse().find((id) => !id.includes("/") && locate(state.doc!, id)?.node.type === "frame") ?? null;
      let origin = { x: 0, y: 0 };
      let flow = false;
      if (parent) {
        const pNode = locate(state.doc, parent)!.node;
        flow = (pNode.layout ?? "none") !== "none";
        const el = nodeEl(parent)!;
        const r = el.getBoundingClientRect();
        const o = toWorld(r.left, r.top);
        // Coordenadas del contenido: en un frame desplazado se descuenta su scroll (spec 017 · D9).
        origin = { x: o.x - el.scrollLeft, y: o.y - el.scrollTop };
      }
      drag.current = { kind: "create", tool: state.tool, start: world, current: world, parent, origin, flow };
      return;
    }

    const label = target.closest<HTMLElement>("[data-jav-label]");
    const path = unlockedPath(state.doc, label ? [label.dataset.javLabel!] : idPath(target));
    if (path.length === 0) {
      const base = e.shiftKey ? state.selection : [];
      if (!e.shiftKey) state.setSelection([]);
      drag.current = { kind: "marquee", start: world, base, scope: null, prev: [], pending: null };
      return;
    }
    const deep = e.metaKey || e.ctrlKey;
    const picked = pick(state.doc, path, state.selection, deep);
    // ⌘ sobre una capa no seleccionada: recuadro pendiente dentro de su contenedor; sin mover, ⌘clic profundo (D5).
    if (deep && !state.selection.includes(picked)) {
      const pending = { client: { x: e.clientX, y: e.clientY }, picked, shift: e.shiftKey };
      drag.current = { kind: "marquee", start: world, base: e.shiftKey ? state.selection : [], scope: marqueeScope(state.doc, path), prev: state.selection, pending };
      return;
    }
    let selection: string[];
    if (e.shiftKey) {
      selection = state.selection.includes(picked) ? state.selection.filter((s) => s !== picked) : [...state.selection, picked];
    } else {
      selection = state.selection.includes(picked) ? state.selection : [picked];
    }
    state.setSelection(selection);
    if (!selection.includes(picked)) return;

    const movable = selection.filter((id) => isAbsolute(state.doc!, id) && !isLocked(state.doc!, id));
    if (movable.length) {
      const items = movable.map((id) => {
        const n = locate(state.doc!, id)!.node;
        const el = nodeEl(id);
        return { id, x: n.x ?? 0, y: n.y ?? 0, toParent: el ? invert(parentMatrix(el)) : [1, 0, 0, 1] as Mat2 };
      });
      const box = unionRect(movable.map((id) => nodeEl(id)).filter((el) => !!el).map(worldRectOf));
      const parents = new Set(movable.map((id) => containerRefOf(state.doc!, id)));
      const parent = [...parents][0];
      const siblings = parents.size === 1 ? (parent ? containerChildren(state.doc, parent) : pageRoots(state.doc, state.pageId))
        .filter((n) => !movable.includes(n.id) && n.visible !== false && isAbsolute(state.doc!, n.id)).map((n) => nodeEl(n.id)).filter((el) => !!el).map(worldRectOf) : [];
      drag.current = { kind: "move", start: world, items, siblings, moved: false, box, snap: snapTargets(state.doc, movable) };
      return;
    }
    // Hijo de un auto-layout: arrastrar lo reordena.
    if (selection.length === 1 && !picked.includes("/") && !isLocked(state.doc, picked)) {
      // En un slot con auto layout, el contenedor es `inst/slot` (spec 030 · D6).
      const target = reorderParent(state.doc, picked);
      if (target) {
        drag.current = { kind: "reorder", id: picked, parent: target.ref, horizontal: target.horizontal, start: world, moved: false, index: null };
      }
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const state = useEditor.getState();
    const d = drag.current;
    if (!d) {
      if ((state.tool !== "select" && state.tool !== "scale") || !state.doc) return;
      const label = (e.target as HTMLElement).closest<HTMLElement>("[data-jav-label]");
      const path = unlockedPath(state.doc, label ? [label.dataset.javLabel!] : idPath(e.target as HTMLElement));
      const hover = path.length ? pick(state.doc, path, state.selection, e.metaKey || e.ctrlKey) : null;
      if (hover !== state.hover) state.setHover(hover);
      return;
    }
    const world = toWorld(e.clientX, e.clientY);
    const vp = viewportRef.current!.getBoundingClientRect();
    if (d.kind === "pan") {
      state.setCamera({ ...d.camera, x: d.camera.x + e.clientX - d.start.x, y: d.camera.y + e.clientY - d.start.y });
    } else if (d.kind === "move") {
      const dx = world.x - d.start.x;
      const dy = world.y - d.start.y;
      if (!d.moved && Math.hypot(dx, dy) * state.camera.zoom < 2) return;
      d.moved = true;
      const result = movePreview(d.items, d.box, d.siblings, state.snap && !(e.metaKey || e.ctrlKey) ? d.snap : null, dx, dy, state.camera.zoom, state.pixelSnap);
      setSpacing(result.gaps.map((g) => ({ ...toScreen(g), w: g.w * state.camera.zoom, h: g.h * state.camera.zoom, value: g.value })));
      setGuides(screenGuides(result.guides));
      state.setPatches(result.patches);
    } else if (d.kind === "resize" || d.kind === "group-resize" || d.kind === "scale") {
      if (e.altKey) e.preventDefault();
      previewTransform(d, world, modsOf(e));
    } else if (d.kind === "rotate") {
      const rotation = rotateTo(d, { x: e.clientX, y: e.clientY }, e.shiftKey);
      if (rotation === null) return;
      state.setPatches({ [d.id]: { rotation } });
      setRotating((r) => (r && r.angle === rotation ? r : { angle: rotation, cursor: r?.cursor ?? "crosshair" }));
    } else if (d.kind === "create" || d.kind === "marquee") {
      if (d.kind === "create") d.current = world;
      if (d.kind === "create" && LINE_TOOLS.has(d.tool)) return setLine({ a: toScreen(d.start), b: toScreen(lineEnd(d.start, world, e.shiftKey)) });
      if (d.kind === "marquee" && d.pending) {
        if (Math.hypot(e.clientX - d.pending.client.x, e.clientY - d.pending.client.y) < 3) return;
        d.pending = null;
        state.setHover(d.scope);
      }
      const a = toScreen(d.start);
      const b = { x: e.clientX - vp.left, y: e.clientY - vp.top };
      // Polígono y estrella: Mayús = 1:1, ⌥ = desde el centro (D9).
      const sb = d.kind === "create" && isDrawnShape(d.tool) ? shapeBox(d.start, world, { shift: e.shiftKey, alt: e.altKey }) : null;
      const r = sb ? { ...toScreen(sb), w: sb.w * state.camera.zoom, h: sb.h * state.camera.zoom } : { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
      setBoxRect({ r, kind: d.kind });
      if (d.kind === "marquee" && state.doc) {
        const rectOf = (id: string) => {
          const br = nodeEl(id)?.getBoundingClientRect();
          return br ? { x: br.left - vp.left, y: br.top - vp.top, w: br.width, h: br.height } : null;
        };
        const hits = hitIds(marqueeCandidates(state.doc, state.pageId, d.scope), rectOf, r);
        // Con ámbito y sin nada que tocar, la selección no cambia (D5 · Vacío).
        const next = d.scope && !hits.length ? d.prev : [...new Set([...d.base, ...hits])];
        if (next.join() !== state.selection.join()) state.setSelection(next);
      }
    } else if (d.kind === "reorder") {
      if (!d.moved && Math.abs(world.x - d.start.x) + Math.abs(world.y - d.start.y) < 4 / state.camera.zoom) return;
      if (!d.moved) state.setPatches({ [d.id]: { opacity: 0.4 } });
      d.moved = true;
      const t = reorderTarget(d, world);
      d.index = t.index;
      setDropLine(t.line);
    }
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const state = useEditor.getState();
    const d = drag.current;
    drag.current = null;
    setPanning(false);
    setGuides([]);
    setSpacing([]);
    setBoxRect(null);
    setDropLine(null);
    setRotating(null);
    setScaling(null);
    setLine(null);
    if (!d || !state.doc) return;

    // Interactuar: un clic sin arrastrar sobre un enlace avisa; el lienzo nunca navega (D6).
    if (d.kind === "pan" && d.link && isClick(d.start, { x: e.clientX, y: e.clientY })) openCanvasLink(linkAction(d.link));
    else if (d.kind === "marquee") {
      state.setHover(null);
      // ⌘clic sin mover: la selección profunda de siempre (con Mayús alterna).
      const p = d.pending;
      if (p) state.setSelection(p.shift ? (d.prev.includes(p.picked) ? d.prev.filter((s) => s !== p.picked) : [...d.prev, p.picked]) : [p.picked]);
    } else if (d.kind === "move" && d.moved) {
      const ops: Op[] = Object.entries(state.patches).map(([id, props]) => ({ op: "update", id, props }));
      if (ops.length) sendOps(ops, "Mover");
    } else if (d.kind === "resize" || d.kind === "group-resize") {
      // Un clic sin mover (< 2 px) no envía nada.
      // Más de 40 raíces independientes: varios lotes en orden (⌘Z deshace uno cada vez; ver patchOps.ts).
      const lots = d.moved ? opsFromPatches(state.doc, state.patches) : [];
      for (const lot of lots) sendOps(lot, "Redimensionar");
      if (!lots.length) state.setPatches({});
    } else if (d.kind === "scale") {
      if (!d.moved || !commitScale(scaleCommit(d, state.doc), d.factor)) state.setPatches({});
    } else if (d.kind === "rotate") {
      // Un clic sin mover no envía nada; 0° quita la clave (forma canónica).
      if (d.moved && d.rotation !== d.r0) sendOps([{ op: "update", id: d.id, props: { rotation: d.rotation === 0 ? null : d.rotation } }], "Rotar");
      else state.setPatches({});
    } else if (d.kind === "reorder") {
      state.setPatches({});
      if (!d.moved || d.index === null) return;
      const siblings = containerChildren(state.doc, d.parent);
      const from = siblings.findIndex((s) => s.id === d.id);
      const index = reorderIndex(siblings, d.id, d.index);
      if (index !== from) sendOps([{ op: "move", id: d.id, parent: d.parent, index }], "Reordenar");
    } else if (d.kind === "create") {
      const w = Math.round(Math.abs(d.current.x - d.start.x));
      const h = Math.round(Math.abs(d.current.y - d.start.y));
      const size = w > 4 && h > 4 ? { w, h } : null;
      const id = newId(collectIds(state.doc));
      // Polígono, estrella, línea y flecha (D9); las de siempre siguen con `newNode`.
      const shape = drawnShape(state.doc, d, { shift: e.shiftKey, alt: e.altKey }, state.camera.zoom);
      const node = { ...(shape ?? newNode(d.tool, state.doc, size)), id } as Record<string, unknown>;
      if (!shape && !d.flow) {
        const x = size ? Math.min(d.start.x, d.current.x) : d.start.x;
        const y = size ? Math.min(d.start.y, d.current.y) : d.start.y;
        node.x = Math.round(x - d.origin.x);
        node.y = Math.round(y - d.origin.y);
      }
      sendOps([{ op: "insert", parent: d.parent, node }], "Crear");
      state.setTool("select");
      state.setSelection([id]);
      if (d.tool === "text") setTimeout(() => useEditor.getState().setEditingText(id), 60);
    }
  };

  /** Clic derecho: elige lo que hay bajo el puntero (si no estaba ya en la selección) y abre el menú. */
  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const state = useEditor.getState();
    if (!state.doc || drag.current || state.tool === "interact") return;
    // Con pointer capture el target es el viewport: se mira lo que hay bajo el cursor.
    const under = document.elementFromPoint(e.clientX, e.clientY);
    if (under?.closest("[data-jav-ignore]")) return;
    if (state.tool !== "select" && state.tool !== "scale") state.setTool("select");
    if (state.editingText) state.setEditingText(null);
    const label = under?.closest<HTMLElement>("[data-jav-label]");
    const path = unlockedPath(state.doc, label ? [label.dataset.javLabel!] : idPath(under));
    if (path.length === 0) state.setSelection([]);
    else {
      // ⌃clic en Mac es el clic derecho, no el modo profundo.
      const picked = pick(state.doc, path, state.selection, e.metaKey || (e.ctrlKey && !isMac()));
      if (!state.selection.includes(picked)) state.setSelection([picked]);
    }
    useEditor.setState({ contextMenu: { x: e.clientX, y: e.clientY, source: "canvas" } });
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const state = useEditor.getState();
    if (!state.doc || (state.tool !== "select" && state.tool !== "scale")) return;
    // El pointer capture hace que e.target sea el viewport; se busca el nodo bajo el cursor.
    const path = unlockedPath(state.doc, idPath(document.elementFromPoint(e.clientX, e.clientY)));
    if (!path.length) return;
    const current = state.selection[0];
    const inPath = !!current && path.includes(current);
    const deepest = path[path.length - 1];
    if (current && current === deepest && nodeEl(current)?.dataset.javType === "text") {
      state.setEditingText(current);
      return;
    }
    // Con slots se saltan los internos `inst/…` entre la instancia y su contenido (spec 030 · D6).
    const next = doubleClickNext(state.doc, path, current);
    state.setSelection([next]);
    if (next === deepest && nodeEl(next)?.dataset.javType === "text" && inPath) state.setEditingText(next);
  };

  const createCenteredFrame = () => {
    const st = useEditor.getState();
    const vp = viewportRef.current;
    if (!st.doc || !vp) return;
    const r = vp.getBoundingClientRect();
    const c = toWorld(r.left + r.width / 2, r.top + r.height / 2);
    const id = newId(collectIds(st.doc));
    const [w, h] = [390, 844];
    const node = { ...newNode("frame", st.doc, { w, h }), id, x: Math.round(c.x - w / 2), y: Math.round(c.y - h / 2) };
    sendOps([{ op: "insert", parent: null, node }], "Crear");
    st.setTool("select");
    st.setSelection([id]);
  };

  const askAgent = () => {
    useEditor.getState().setTab("agent");
    requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Mensaje para el agente"]')?.focus()));
  };

  const cursor = rotating ? rotating.cursor : panning ? "grabbing" : space || tool === "hand" ? "grab" : tool === "zoom" ? altDown ? "zoom-out" : "zoom-in" : tool === "select" || tool === "scale" || tool === "interact" ? "default" : "crosshair";
  const grid = 24 * camera.zoom;
  // Con la cuadrícula muy apretada los puntos taparían el fondo: por debajo de 8 px no se dibujan.
  const dots = showGrid && grid >= 8;
  // Fondo propio de la página: puntos neutros y etiquetas oscuras si es claro.
  const { background, light, gradient } = backdrop;
  const dotLayer = dots ? `radial-gradient(${background ? "rgb(128 128 128 / 0.35)" : "var(--color-stage-dot)"} 1px, transparent 1px)` : null;
  const layers = [dotLayer, gradient ? background : null].filter((l): l is string => !!l);

  return (
    <div
      ref={viewportRef}
      tabIndex={-1}
      aria-label="Canvas de diseño"
      data-jav-interact={tool === "interact" ? "" : undefined}
      className="relative h-full w-full overflow-hidden select-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
      style={{
        cursor,
        backgroundColor: background && !gradient ? background : "var(--color-stage)",
        backgroundImage: layers.length ? layers.join(", ") : "none",
        // Los puntos se repiten con la cuadrícula; el degradado de la página cubre el lienzo entero.
        backgroundSize: [dotLayer ? `${grid}px ${grid}px` : null, gradient ? "100% 100%" : null].filter(Boolean).join(", ") || undefined,
        backgroundPosition: [dotLayer ? `${camera.x}px ${camera.y}px` : null, gradient ? "0 0" : null].filter(Boolean).join(", ") || undefined,
        ...(light ? { ["--stage-label" as string]: "rgb(20 19 26 / 0.62)", ["--stage-label-hover" as string]: "rgb(20 19 26 / 0.92)" } : {}),
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={cancelDrag}
      {...zoomGesture.handlers}
      onPointerLeave={() => !drag.current && useEditor.getState().setHover(null)}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(LIBRARY_MIME)) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          libraryDragOver(e.clientX, e.clientY);
          return;
        }
        if (e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDragLeave={(e) => {
        if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
        clearLibraryDrop();
      }}
      onDrop={(e) => {
        if (e.dataTransfer.types.includes(LIBRARY_MIME)) {
          e.preventDefault();
          clearLibraryDrop();
          clearLibraryDrag();
          const item = readLibraryDrag(e);
          if (item) insertLibraryItem(item, { clientX: e.clientX, clientY: e.clientY });
          return;
        }
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        void insertDroppedFiles([...e.dataTransfer.files], toWorld(e.clientX, e.clientY));
      }}
    >
      <div
        key={pageId}
        data-jav-world=""
        className="absolute top-0 left-0 animate-fade-in motion-reduce:animate-none"
        // `--jav-zoom`: el trazo invisible del hit-test de los vectores mide 8 px de pantalla a cualquier zoom (D12).
        style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`, transformOrigin: "0 0", ["--jav-zoom" as string]: camera.zoom }}
      >
        {roots.map((n) => <NodeView key={n.id} node={n} parentLayout="root" />)}
      </div>
      <Overlay viewportRef={viewportRef} box={boxRect} guides={guides} dropLine={dropLine} rotating={rotating?.angle ?? null} scaling={scaling} />
      <PrecisionOverlay viewport={viewportRef} spacing={spacing} />
      <Rulers viewport={viewportRef} />
      {zoomGesture.area && <div data-jav-zoom-area="" className="pointer-events-none absolute border border-accent bg-accent/10" style={{ left: zoomGesture.area.x, top: zoomGesture.area.y, width: zoomGesture.area.w, height: zoomGesture.area.h }} />}
      {tool === "scale" && <ScaleBar />}
      {line && <LinePreview a={line.a} b={line.b} />}
      {tool === "pen" && <PenLayer viewportRef={viewportRef} space={space} />}
      <DocumentFonts />
      {doc && roots.length === 0 && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="flex max-w-[360px] animate-fade-in flex-col items-center px-6 text-center motion-reduce:animate-none">
            <p className="text-[15px] font-semibold text-fg">Página vacía</p>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
              Crea un frame para empezar, dibújalo con <kbd className="rounded border border-line px-1 font-mono text-[11px] text-muted-hi">F</kbd> o arrastra una imagen aquí.
            </p>
            {tool === "select" || tool === "hand" ? (
              <div className="pointer-events-auto mt-4 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  data-tip="Frame de 390 × 844 en el centro de la vista"
                  onClick={createCenteredFrame}
                  className="flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-[12px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-accent-hi active:scale-[0.97] active:duration-100 motion-reduce:transition-none"
                >
                  <Frame size={14} /> Crear frame
                </button>
                <button
                  type="button"
                  onClick={askAgent}
                  className="flex h-8 items-center gap-1.5 rounded-md bg-field px-3 text-[12px] font-medium text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none"
                >
                  <Bot size={14} /> Pedir al agente
                </button>
              </div>
            ) : (
              <p className="mt-4 text-[12px] text-muted-hi">Haz clic o arrastra para dibujar. Esc cancela.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
