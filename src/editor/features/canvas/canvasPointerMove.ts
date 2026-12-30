import { cancelDropProbe, dropProbeStale, dropStateAt, resetDropProbe, scheduleDropProbe, showDrop } from "./dropPreview.ts";
import { trackPan } from "./panInertia.ts";
import { preciseTarget, revealMarqueeScope } from "./overviewHit.ts";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { NodeProps } from "../../../core/model/types.ts";
import { nodeEl, parentIdOf } from "../../lib/dom.ts";
import { useEditor } from "../../state/store.ts";
import { isCanvasGestureCurrent } from "../../state/canvasGesture.ts";
import { cancelGesture } from "./canvasPointerUp.ts";
import { isZoomDrag } from "../../lib/camera.ts";
import { activeRound, previewTransform, reorderTarget, screenGuides, snapContext, type CanvasCtl } from "./canvasController.ts";
import { isTransformDrag, modsOf, type MoveDrag } from "./canvasDrag.ts";
import { pick } from "./canvasNodes.ts";
import { canvasTargetPath, hitPathsAt, isDeepPick } from "./deepSelect.ts";
import { NO_HOLD, holdSnap, lockAxis, lockedAxis, pastDragSlop } from "./pointerModel.ts";
import { unionRect } from "./groupDrag.ts";
import { hitIds, marqueeCandidates } from "./marqueeModel.ts";
import { measureBetween, type MeasureSegment } from "./measureModel.ts";
import { LINE_TOOLS, isBoxTool, lineEnd, shapeBox } from "./penModel.ts";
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
  // El umbral se mide en px de pantalla: a cualquier zoom, el mismo temblor de la mano sigue siendo un clic.
  if (!d.moved && !pastDragSlop(d.client, { x: e.clientX, y: e.clientY }, d.pointerType)) return;
  d.moved = true;
  // Mayús bloquea el eje dominante (como en Figma); soltarla durante el gesto lo libera.
  const raw = lockAxis(world.x - d.start.x, world.y - d.start.y, e.shiftKey);
  // Al empezar a mover, antes de aplicar ningún patch de este gesto: documento y DOM del primer movimiento.
  resolveMoveSnap(ctl, d);
  const round = activeRound();
  let dx = raw.dx;
  let dy = raw.dy;
  // ⌘/Ctrl desactiva imanes, guías y espaciado mientras se arrastra (como siempre).
  if (d.box && state.snap && !(e.metaKey || e.ctrlKey) && (d.snap || d.peers.length)) {
    const limit = SNAP_PX / state.camera.zoom;
    const proposed = smartMove(d.box, raw.dx, raw.dy, d.snap, d.peers, limit, (v) => v);
    // Con el eje bloqueado, el eje quieto no se imanta ni conserva un imán anterior: Mayús promete una línea recta.
    const s = holdSnap(d.hold, raw, proposed, limit, lockedAxis(world.x - d.start.x, world.y - d.start.y, e.shiftKey));
    d.hold = s.hold;
    dx = s.dx;
    dy = s.dy;
    ctl.setGuides(screenGuides(ctl, s.guides));
    ctl.setGaps((g) => (sameGaps(g, s.gaps) ? g : s.gaps));
  } else {
    d.hold = NO_HOLD;
    ctl.setGuides([]);
    ctl.setGaps((g) => (g.length ? [] : g));
  }
  // Con ajuste a píxeles cada capa termina en enteros (también si partía de una posición con decimales).
  const patches: Record<string, Partial<NodeProps>> = {};
  const positions: Record<string, { x: number; y: number }> = {};
  for (const it of d.items) positions[it.id] = { x: round(it.x + dx), y: round(it.y + dy) };
  // ⌥ duplica al soltar y no cambia de contenedor.
  d.drop = e.altKey ? null : dropStateAt(ctl, d, positions, world, e);
  showDrop(ctl, d.drop, world);
  for (const id of Object.keys(positions)) patches[id] = { ...positions[id], ...(d.drop ? { opacity: 0 } : {}) };
  state.setPatches(patches);
}

/**
 * Hover del lienzo en un punto: exactamente la capa que elegiría un clic ahí (misma ruta y mismo `pick`), por niveles
 * o, con ⌘/Ctrl (`deep`), la más profunda, cuya ruta muestra el Overlay. Sobre el chrome del lienzo no hay hover.
 */
export function updateHover(target: Element | null, x: number, y: number, deep: boolean): void {
  const state = useEditor.getState();
  if (!state.doc) return;
  if (target) target = preciseTarget(target, x, y);
  if (target?.closest("[data-jav-ignore]")) {
    if (state.hover !== null) state.setHover(null);
    return;
  }
  const label = target?.closest<HTMLElement>("[data-jav-label]");
  const path = canvasTargetPath(state.doc, label?.dataset.javLabel ?? null, label ? [] : hitPathsAt(x, y));
  const hover = path.length ? pick(state.doc, path, state.selection, deep) : null;
  const isDeep = deep && !label;
  if (hover !== state.hover || (hover !== null && isDeep !== state.hoverDeep)) state.setHover(hover, isDeep);
}

type Modifiers = Pick<ReactPointerEvent, "shiftKey" | "metaKey" | "ctrlKey">;
let held: Modifiers = { shiftKey: false, metaKey: false, ctrlKey: false };

/** Puntero en movimiento. El destino de un arrastre se lee de vez en cuando; si el puntero se para, una vez más en el sitio exacto. */
export function canvasPointerMove(ctl: CanvasCtl, e: ReactPointerEvent<HTMLDivElement>) {
  cancelDropProbe();
  held = { shiftKey: e.shiftKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey };
  handlePointerMove(ctl, e);
  const d = ctl.drag.current;
  if ((d?.kind === "move" || d?.kind === "reorder") && d.moved && dropProbeStale(e)) scheduleDropProbe(() => { if (ctl.drag.current === d && ctl.viewportRef.current) handlePointerMove(ctl, e); });
}

/**
 * Antes de soltar: contenedor, posición e índice se deciden siempre con el documento y el puntero de este instante, aunque
 * el puntero no se moviera (lo de debajo sí pudo cambiar). Los modificadores son los del último movimiento: soltar ⌘ un
 * instante antes que el botón no debe imantar.
 */
export function settleDrag(ctl: CanvasCtl, e: ReactPointerEvent<HTMLDivElement>) {
  const d = ctl.drag.current;
  resetDropProbe();
  if ((d?.kind === "move" || d?.kind === "reorder") && d.moved) {
    handlePointerMove(ctl, { ...held, altKey: e.altKey, clientX: e.clientX, clientY: e.clientY, timeStamp: e.timeStamp } as ReactPointerEvent<HTMLDivElement>);
    resetDropProbe();
  }
}

/** Hover (sin gesto) o vista previa del gesto en curso. */
function handlePointerMove(ctl: CanvasCtl, e: ReactPointerEvent<HTMLDivElement>) {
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
    d.samples = trackPan(d.samples, { x: e.clientX, y: e.clientY, t: e.timeStamp });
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
    // Un recuadro no empieza hasta superar el umbral de arrastre: un clic con temblor no elige capas vecinas.
    if (d.kind === "marquee" && !d.armed) {
      if (!pastDragSlop(d.client, { x: e.clientX, y: e.clientY }, d.pointerType)) return;
      d.armed = true;
    }
    if (d.kind === "marquee" && d.pending) {
      d.pending = null;
      if (d.scope) revealMarqueeScope(nodeEl(d.scope));
      state.setHover(d.scope);
    }
    const a = ctl.toScreen(d.start);
    const b = { x: e.clientX - vp.left, y: e.clientY - vp.top };
    // Formas y frames: Mayús = 1:1, ⌥ = desde el centro (D9).
    const sb = d.kind === "create" && isBoxTool(d.tool) ? shapeBox(d.start, world, { shift: e.shiftKey, alt: e.altKey }) : null;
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
    if (!d.moved && !pastDragSlop(d.client, { x: e.clientX, y: e.clientY }, d.pointerType)) return;
    if (!d.moved) state.setPatches(Object.fromEntries(d.ids.map((id) => [id, { opacity: 0.4 }])));
    d.moved = true;
    d.drop = dropStateAt(ctl, d, {}, world, e);
    showDrop(ctl, d.drop, world);
    if (d.drop) { d.index = null; return; }
    const t = reorderTarget(ctl, d, world);
    d.index = t.index;
    ctl.setDropLine(t.line);
  }
}
