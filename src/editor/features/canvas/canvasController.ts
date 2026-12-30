import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from "react";
import { columnRects } from "../../../core/model/canvasGuides.ts";
import { containerRefOf } from "../../../core/model/slots.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { activePage, isLocked, pageRoots } from "../../lib/doc.ts";
import { nodeEl, type ScreenRect } from "../../lib/dom.ts";
import { measuredRootBox } from "../../lib/canvasMount.ts";
import { modelBox } from "./cullModel.ts";
import { useEditor } from "../../state/store.ts";
import { pixelRound } from "../../lib/camera.ts";
import type { Drag, Point, TransformDrag } from "./canvasDrag.ts";
import { homesOf } from "./dropTarget.ts";
import { snapMirrors, transformPreview } from "./groupDrag.ts";
import type { MeasureSegment } from "./measureModel.ts";
import type { Guide } from "./Overlay.tsx";
import { SNAP_PX, guideSnapTargets, mergeTargets, snapResize, snapTargetsFrom, type SnapTargets, type WorldGuide, type WorldRect } from "./snap.ts";
import { containerChildren } from "./slotPick.ts";
import type { WorldGap } from "./spacingModel.ts";
import type { Mods } from "./transformDrag.ts";

/**
 * Controlador del Canvas: lo que comparten los manejadores de puntero (`canvasPointer*.ts`) sin pasar por React.
 * Refs y setters estables del componente más las conversiones pantalla ↔ mundo. Se rehace en cada render (barato)
 * y solo lleva valores que los manejadores leen al momento.
 */
export interface CanvasCtl {
  viewportRef: RefObject<HTMLDivElement | null>;
  drag: MutableRefObject<Drag | null>;
  /** Último puntero (mundo) del arrastre: Mayús/Alt/⌘ recalculan la vista previa sin mover el ratón (D3). */
  lastWorld: MutableRefObject<Point>;
  /** Último puntero (cliente) fuera de un arrastre: medir con Alt sin mover el ratón. */
  lastClient: MutableRefObject<Point | null>;
  space: boolean;
  setPanning: Dispatch<SetStateAction<boolean>>;
  setBoxRect: Dispatch<SetStateAction<{ r: ScreenRect; kind: "create" | "marquee" | "zoom"; scope?: string | null } | null>>;
  setGuides: Dispatch<SetStateAction<Guide[]>>;
  setGaps: Dispatch<SetStateAction<WorldGap[]>>;
  setMeasure: Dispatch<SetStateAction<MeasureSegment[]>>;
  setDropLine: Dispatch<SetStateAction<ScreenRect | null>>;
  setRotating: Dispatch<SetStateAction<{ angle: number; cursor: string } | null>>;
  setScaling: Dispatch<SetStateAction<number | null>>;
  setLine: Dispatch<SetStateAction<{ a: Point; b: Point } | null>>;
  toWorld: (clientX: number, clientY: number) => Point;
  toScreen: (p: Point) => Point;
  worldRectOf: (el: Element) => WorldRect;
}

/** Imanes de un arrastre: alineación (hermanos, contenedor, columnas, guías) y hermanos para el espaciado. */
export interface SnapContext {
  targets: SnapTargets | null;
  peers: WorldRect[];
}

/** Bordes de las columnas de la rejilla del contenedor (solo si se ve y el contenedor no gira). */
function columnTargets(ctl: CanvasCtl, doc: JavDocument, parentId: string): SnapTargets | null {
  const parent = locate(doc, parentId)?.node;
  const grid = parent?.type === "frame" ? parent.layoutGrid : undefined;
  if (!grid || grid.visible === false || parent?.rotation) return null;
  const el = nodeEl(parentId);
  if (!el) return null;
  const r = ctl.worldRectOf(el);
  const xs = columnRects(r.w, grid).flatMap((c) => [r.x + c.x, r.x + c.x + c.w]).map((v) => ({ v, r }));
  return { xs, ys: [] };
}

/** Bordes y centros de hermanos y del padre (más columnas y guías), para alinear lo que se mueve o se redimensiona. */
export function snapContext(ctl: CanvasCtl, doc: JavDocument, ids: string[]): SnapContext {
  const state = useEditor.getState();
  const guides = state.showRulers ? guideSnapTargets(activePage(state)?.guides ?? []) : null;
  // El contenido de un slot se imanta a su slot (`inst/slot`) y a los demás de ese slot.
  const homes = homesOf(doc, ids);
  const moving = new Set(ids);
  const parents = new Set(ids.map((id) => { const home = homes.get(id); return home ? home.parent : containerRefOf(doc, id); }));
  if (parents.size !== 1) return { targets: guides, peers: [] };
  const parentId = [...parents][0];
  const siblings = (parentId ? containerChildren(doc, parentId) : pageRoots(doc, state.pageId)).filter((s) => !moving.has(s.id) && s.visible !== false);
  // Raíces desmontadas por el culling (fuera de la vista): su caja exacta del modelo o la última medida vigente
  // (hug, auto layout, texto…); sin ninguna de las dos, no imantan.
  const measured = siblings.flatMap((s) => {
    const el = nodeEl(s.id);
    const r = el ? ctl.worldRectOf(el) : parentId ? null : (modelBox(s) ?? measuredRootBox(s));
    return r ? [{ s, r }] : [];
  });
  const rects = measured.map((x) => x.r);
  const parentEl = parentId ? nodeEl(parentId) : null;
  const own = snapTargetsFrom(parentEl ? [...rects, ctl.worldRectOf(parentEl)] : rects);
  // Espaciado: solo hermanos que cuentan (ni ocultos ni bloqueados).
  const peers = rects.filter((_, i) => !isLocked(doc, measured[i]!.s.id));
  return { targets: mergeTargets(own, parentId ? columnTargets(ctl, doc, parentId) : null, guides), peers };
}

export function screenGuides(ctl: CanvasCtl, gs: WorldGuide[]): Guide[] {
  const z = useEditor.getState().camera.zoom;
  return gs.map((g) => ({ ...ctl.toScreen(g), w: g.w * z, h: g.h * z }));
}

/** Redondeo activo (ajuste a píxeles o centésimas). */
export const activeRound = () => pixelRound(useEditor.getState().pixelSnap);

/** Vista previa de redimensionar, redimensionar varias o escalar con los modificadores de `mods` (D3–D7). */
export function previewTransform(ctl: CanvasCtl, d: TransformDrag, world: Point, mods: Mods) {
  const state = useEditor.getState();
  ctl.lastWorld.current = world;
  if (!d.moved && Math.hypot(world.x - d.start.x, world.y - d.start.y) * state.camera.zoom < 2) return;
  d.moved = true;
  const t = d.snap;
  const snap = t && state.snap ? (box: WorldRect, edges: Parameters<typeof snapResize>[1]) => snapResize(box, edges, t, SNAP_PX / state.camera.zoom, snapMirrors(d, mods)) : undefined;
  // Con ajuste a píxeles se queda el redondeo entero de siempre (`undefined`).
  const r = transformPreview(d, world, mods, snap, state.pixelSnap ? undefined : activeRound());
  state.setPatches(r.patches);
  ctl.setScaling(r.factor);
  ctl.setGuides(screenGuides(ctl, r.guides));
}

/** Posición de inserción al reordenar dentro de un auto-layout, y línea indicadora. */
export function reorderTarget(ctl: CanvasCtl, d: Pick<Extract<Drag, { kind: "reorder" }>, "parent" | "horizontal">, world: Point) {
  const state = useEditor.getState();
  // `d.parent` puede ser `inst/slot`: los hermanos son el contenido de ese slot y el índice, el del slot.
  const siblings = containerChildren(state.doc!, d.parent);
  const kids = siblings.filter((k) => k.visible !== false && k.absolute !== true);
  let index = kids.length;
  let line: ScreenRect | null = null;
  const rects = kids.map((k) => ({ id: k.id, r: nodeEl(k.id) ? ctl.worldRectOf(nodeEl(k.id)!) : null }));
  const z = state.camera.zoom;
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i].r;
    if (!r) continue;
    const mid = d.horizontal ? r.x + r.w / 2 : r.y + r.h / 2;
    if ((d.horizontal ? world.x : world.y) < mid) {
      index = siblings.findIndex((k) => k.id === rects[i].id);
      const a = ctl.toScreen({ x: r.x, y: r.y });
      line = d.horizontal ? { x: a.x - 2, y: a.y, w: 0, h: r.h * z } : { x: a.x, y: a.y - 2, w: r.w * z, h: 0 };
      break;
    }
  }
  if (!line) {
    const last = [...rects].reverse().find((x) => x.r)?.r;
    if (last) {
      const a = ctl.toScreen({ x: last.x + (d.horizontal ? last.w : 0), y: last.y + (d.horizontal ? 0 : last.h) });
      line = d.horizontal ? { x: a.x + 2, y: a.y, w: 0, h: last.h * z } : { x: a.x, y: a.y + 2, w: last.w * z, h: 0 };
    }
    index = siblings.length;
  }
  return { index, line };
}

/** Quita toda la respuesta visual de un gesto (al soltar o cancelar). */
export function clearFeedback(ctl: CanvasCtl) {
  ctl.setPanning(false);
  ctl.setGuides([]);
  ctl.setGaps([]);
  ctl.setBoxRect(null);
  ctl.setDropLine(null);
  ctl.setRotating(null);
  ctl.setScaling(null);
  ctl.setLine(null);
}
