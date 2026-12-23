import { preciseTarget, revealMarqueeScope } from "./overviewHit.ts";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { NodeProps } from "../../../core/model/types.ts";
import { unlockedPath } from "../../lib/doc.ts";
import { idPath, nodeEl, parentIdOf } from "../../lib/dom.ts";
import { useEditor } from "../../state/store.ts";
import { isCanvasGestureCurrent } from "../../state/canvasGesture.ts";
import { cancelGesture } from "./canvasPointerUp.ts";
import { isZoomDrag } from "../../lib/camera.ts";
import { activeRound, previewTransform, reorderTarget, screenGuides, snapContext, type CanvasCtl } from "./canvasController.ts";
import { isTransformDrag, modsOf, type MoveDrag } from "./canvasDrag.ts";
import { pick } from "./canvasNodes.ts";
import { deepTargetPath, hitPathsAt, isDeepPick } from "./deepSelect.ts";
import { unionRect } from "./groupDrag.ts";
import { hitIds, marqueeCandidates } from "./marqueeModel.ts";
import { measureBetween, type MeasureSegment } from "./measureModel.ts";
import { LINE_TOOLS, isDrawnShape, lineEnd, shapeBox } from "./penModel.ts";
import { SNAP_PX } from "./snap.ts";
import { smartMove, type WorldGap } from "./spacingModel.ts";
import { rotateTo } from "./transformDrag.ts";

/**
 * Medidas con Alt (Sprint 6 · A): de la selección a la capa con hover o, si no hay (o es parte de la selección), a
 * su contenedor. Solo fuera de un gesto y con Seleccionar/Escala; nada se envía al servidor.
 */
export function updateMeasure(ctl: CanvasCtl, alt: boolean) {
  const s = useEditor.getState();
  const off = () => ctl.setMeasure((m) => (m.length ? [] : m));
  if (!alt || ctl.drag.current || !s.doc || (s.tool !== "select" && s.tool !== "scale") || !s.selection.length || s.editingText || s.crop || s.pathEdit) return off();
  const boxes = s.selection.map((id) => nodeEl(id)).filter((el): el is HTMLElement => !!el).map(ctl.worldRectOf);
  const a = unionRect(boxes);
  const targetId = s.hover && !s.selection.includes(s.hover) ? s.hover : parentIdOf(s.selection[0]!);
  const el = targetId ? nodeEl(targetId) : null;
  if (!a || !el) return off();
  const next = measureBetween(a, ctl.worldRectOf(el));
  // Mismo resultado, mismo estado: mover el ratón con Alt no repinta el lienzo si nada cambia.
  ctl.setMeasure((m) => (sameSegments(m, next) ? m : next));
}

const sameSegments = (a: MeasureSegment[], b: MeasureSegment[]) =>
  a.length === b.length && a.every((s, i) => s.x1 === b[i]!.x1 && s.y1 === b[i]!.y1 && s.x2 === b[i]!.x2 && s.y2 === b[i]!.y2);

const sameGaps = (a: WorldGap[], b: WorldGap[]) =>
  a.length === b.length && a.every((g, i) => g.axis === b[i]!.axis && g.from === b[i]!.from && g.to === b[i]!.to && g.cross === b[i]!.cross);

/** Calcula una vez los imanes de un arrastre de mover que los dejó pendientes (`MoveDrag.snapPending`). */
export function resolveMoveSnap(ctl: CanvasCtl, d: MoveDrag) {
  const ids = d.snapPending;
  const doc = useEditor.getState().doc;
  if (!ids || !doc) return;
  d.snapPending = undefined;
  const snap = snapContext(ctl, doc, ids);
  d.snap = snap.targets;
  d.peers = snap.peers;
}

function moveSelection(ctl: CanvasCtl, d: MoveDrag, world: { x: number; y: number }, e: ReactPointerEvent) {
  const state = useEditor.getState();
  const rawX = world.x - d.start.x;
  const rawY = world.y - d.start.y;
  if (!d.moved && Math.abs(rawX) + Math.abs(rawY) < 2) return;
  d.moved = true;
  // Al empezar a mover, antes de aplicar ningún patch de este gesto: documento y DOM del primer movimiento.
  resolveMoveSnap(ctl, d);
  const round = activeRound();
  let dx = rawX;
  let dy = rawY;
  // ⌘/Ctrl desactiva imanes, guías y espaciado mientras se arrastra (como siempre).
  if (d.box && state.snap && !(e.metaKey || e.ctrlKey) && (d.snap || d.peers.length)) {
    const s = smartMove(d.box, rawX, rawY, d.snap, d.peers, SNAP_PX / state.camera.zoom, (v) => v);
    dx = s.dx;
    dy = s.dy;
    ctl.setGuides(screenGuides(ctl, s.guides));
    ctl.setGaps((g) => (sameGaps(g, s.gaps) ? g : s.gaps));
  } else {
    ctl.setGuides([]);
    ctl.setGaps((g) => (g.length ? [] : g));
  }
  // Con ajuste a píxeles cada capa termina en enteros (también si partía de una posición con decimales).
  const patches: Record<string, Partial<NodeProps>> = {};
  for (const it of d.items) patches[it.id] = { x: round(it.x + dx), y: round(it.y + dy) };
  state.setPatches(patches);
}

/**
 * Hover del lienzo en un punto. Sin ⌘/Ctrl es la capa que elegiría la selección profunda (`deepTargetPath`),
 * y el Overlay muestra su ruta.
 */
export function updateHover(target: Element | null, x: number, y: number, deep: boolean): void {
  const state = useEditor.getState();
  if (!state.doc) return;
  if (target && !deep) target = preciseTarget(target, x, y);
  const label = target?.closest<HTMLElement>("[data-jav-label]");
  const path = label
    ? unlockedPath(state.doc, [label.dataset.javLabel!])
    : deep ? deepTargetPath(state.doc, hitPathsAt(x, y)) : unlockedPath(state.doc, idPath(target));
  const hover = path.length ? pick(state.doc, path, state.selection, deep) : null;
  const isDeep = deep && !label;
  if (hover !== state.hover || (hover !== null && isDeep !== state.hoverDeep)) state.setHover(hover, isDeep);
}

/** Puntero en movimiento: hover (sin gesto) o vista previa del gesto en curso. */
export function canvasPointerMove(ctl: CanvasCtl, e: ReactPointerEvent<HTMLDivElement>) {
  const state = useEditor.getState();
  const d = ctl.drag.current;
  if (d?.previewToken !== undefined && !isCanvasGestureCurrent(d.previewToken, state.docId, state.pageId)) { cancelGesture(ctl); return; }
  if (!d) {
    ctl.lastClient.current = { x: e.clientX, y: e.clientY };
    if ((state.tool !== "select" && state.tool !== "scale") || !state.doc) return;
    updateHover(e.target as Element, e.clientX, e.clientY, isDeepPick(e));
    updateMeasure(ctl, e.altKey);
    return;
  }
  // El pan solo usa píxeles de pantalla; leer geometría aquí fuerza layout sin aportar al gesto.
  if (d.kind === "pan") {
    state.setCamera({ ...d.camera, x: d.camera.x + e.clientX - d.start.x, y: d.camera.y + e.clientY - d.start.y });
    return;
  }
  const world = ctl.toWorld(e.clientX, e.clientY);
  const vp = ctl.viewportRef.current!.getBoundingClientRect();
  if (d.kind === "zoom") {
    d.current = { x: e.clientX - vp.left, y: e.clientY - vp.top };
    const a = d.start;
    const b = d.current;
    ctl.setBoxRect(isZoomDrag(a, b) ? { r: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) }, kind: "zoom" } : null);
  } else if (d.kind === "move") {
    moveSelection(ctl, d, world, e);
  } else if (isTransformDrag(d)) {
    if (e.altKey) e.preventDefault();
    previewTransform(ctl, d, world, modsOf(e));
  } else if (d.kind === "rotate") {
    const rotation = rotateTo(d, { x: e.clientX, y: e.clientY }, e.shiftKey);
    if (rotation === null) return;
    state.setPatches({ [d.id]: { rotation } });
    ctl.setRotating((r) => (r && r.angle === rotation ? r : { angle: rotation, cursor: r?.cursor ?? "crosshair" }));
  } else if (d.kind === "create" || d.kind === "marquee") {
    if (d.kind === "create") d.current = world;
    if (d.kind === "create" && LINE_TOOLS.has(d.tool)) return ctl.setLine({ a: ctl.toScreen(d.start), b: ctl.toScreen(lineEnd(d.start, world, e.shiftKey)) });
    if (d.kind === "marquee" && d.pending) {
      if (Math.hypot(e.clientX - d.pending.client.x, e.clientY - d.pending.client.y) < 3) return;
      d.pending = null;
      if (d.scope) revealMarqueeScope(nodeEl(d.scope));
      state.setHover(d.scope);
    }
    const a = ctl.toScreen(d.start);
    const b = { x: e.clientX - vp.left, y: e.clientY - vp.top };
    // Polígono y estrella: Mayús = 1:1, ⌥ = desde el centro (D9).
    const sb = d.kind === "create" && isDrawnShape(d.tool) ? shapeBox(d.start, world, { shift: e.shiftKey, alt: e.altKey }) : null;
    const r = sb ? { ...ctl.toScreen(sb), w: sb.w * state.camera.zoom, h: sb.h * state.camera.zoom } : { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
    ctl.setBoxRect({ r, kind: d.kind, ...(d.kind === "marquee" && { scope: d.scope }) });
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
    const t = reorderTarget(ctl, d, world);
    d.index = t.index;
    ctl.setDropLine(t.line);
  }
}
