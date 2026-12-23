import { preciseStack, releasePreviews } from "./overviewHit.ts";
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { newId } from "../../../core/model/id.ts";
import { isNoteNode, noteTextOf } from "../../../core/model/note.ts";
import { collectIds, locate } from "../../../core/model/tree.ts";
import { reorderIndex } from "../../../core/operations/edit.ts";
import type { Op } from "../../../core/operations/ops.ts";
import { opsFromPatches } from "../../../core/operations/patchOps.ts";
import { isLocked, unlockedPath } from "../../lib/doc.ts";
import { idPath, nodeEl } from "../../lib/dom.ts";
import { sendOps } from "../../services/net.ts";
import { openCanvasLink } from "../../state/interactActions.ts";
import { commitScale } from "../../state/scaleActions.ts";
import { useEditor } from "../../state/store.ts";
import { endCanvasGesture, isCanvasGestureCurrent } from "../../state/canvasGesture.ts";
import { isZoomDrag, zoomToRect, zoomToolClick } from "../../lib/camera.ts";
import { activeRound, clearFeedback, type CanvasCtl } from "./canvasController.ts";
import type { Drag } from "./canvasDrag.ts";
import { newNode, pick } from "./canvasNodes.ts";
import { deepTargetPath, hitPathsAt, isDeepPick, layersUnder } from "./deepSelect.ts";
import { scaleCommit } from "./groupDrag.ts";
import { isClick, linkAction } from "./interactModel.ts";
import { drawnShape } from "./penModel.ts";
import { containerChildren, doubleClickNext } from "./slotPick.ts";
import { createNote } from "../whiteboard/whiteboard.ts";

/** Crea la capa dibujada (o la de clic sin arrastrar) y pasa a Seleccionar con ella elegida. */
function createNode(d: Extract<Drag, { kind: "create" }>, e: ReactPointerEvent) {
  const state = useEditor.getState();
  if (!state.doc) return;
  const round = activeRound();
  if (d.tool === "note") return createNote(d.start, d.current, round);
  const w = round(Math.abs(d.current.x - d.start.x));
  const h = round(Math.abs(d.current.y - d.start.y));
  const size = w > 4 && h > 4 ? { w, h } : null;
  const id = newId(collectIds(state.doc));
  // Polígono, estrella, línea y flecha (D9); las de siempre siguen con `newNode`.
  const shape = drawnShape(state.doc, d, { shift: e.shiftKey, alt: e.altKey }, state.camera.zoom);
  const node = { ...(shape ?? newNode(d.tool, state.doc, size)), id } as Record<string, unknown>;
  if (!shape && !d.flow) {
    const x = size ? Math.min(d.start.x, d.current.x) : d.start.x;
    const y = size ? Math.min(d.start.y, d.current.y) : d.start.y;
    node.x = round(x - d.origin.x);
    node.y = round(y - d.origin.y);
  }
  sendOps([{ op: "insert", parent: d.parent, node }], "Crear");
  state.setTool("select");
  state.setSelection([id]);
  if (d.tool === "text") setTimeout(() => useEditor.getState().setEditingText(id), 60);
}

/** Herramienta Zoom: un clic acerca (Alt aleja) hacia el puntero; un recuadro lo encuadra. Solo cámara. */
function finishZoom(ctl: CanvasCtl, d: Extract<Drag, { kind: "zoom" }>, alt: boolean) {
  const state = useEditor.getState();
  const vp = ctl.viewportRef.current?.getBoundingClientRect();
  if (!vp) return;
  const a = d.start;
  const b = d.current;
  const next = isZoomDrag(a, b)
    ? zoomToRect(state.camera, { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) }, { w: vp.width, h: vp.height })
    : zoomToolClick(state.camera, a, alt);
  state.setCamera(next);
}

/** Suelta el gesto: confirma (un lote por gesto) o descarta la vista previa. */
export function canvasPointerUp(ctl: CanvasCtl, e: ReactPointerEvent<HTMLDivElement>) {
  const state = useEditor.getState();
  const d = ctl.drag.current;
  const current = d?.previewToken === undefined || isCanvasGestureCurrent(d.previewToken, state.docId, state.pageId);
  ctl.drag.current = null;
  endCanvasGesture(d?.previewToken);
  clearFeedback(ctl);
  if (!current) { state.setPatches({}); return; }
  if (!d || !state.doc) return;

  // Interactuar: un clic sin arrastrar sobre un enlace avisa; el lienzo nunca navega (D6).
  if (d.kind === "pan" && d.link && isClick(d.start, { x: e.clientX, y: e.clientY })) openCanvasLink(linkAction(d.link));
  else if (d.kind === "zoom") finishZoom(ctl, d, e.altKey);
  else if (d.kind === "marquee") {
    releasePreviews();
    state.setHover(null);
    // ⌘clic sin mover: la selección por niveles (con Mayús alterna).
    const p = d.pending;
    if (p) state.setSelection(p.shift ? (d.prev.includes(p.picked) ? d.prev.filter((s) => s !== p.picked) : [...d.prev, p.picked]) : [p.picked]);
  } else if ((d.kind === "move" || d.kind === "reorder") && !d.moved && d.clickTarget) {
    if (d.kind === "reorder") state.setPatches({});
    if (locate(state.doc, d.clickTarget)) state.setSelection([d.clickTarget]);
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
    // Otro actor pudo cambiarla de contenedor mientras el puntero estaba quieto.
    if (from < 0) return;
    const index = reorderIndex(siblings, d.id, d.index);
    if (index !== from) sendOps([{ op: "move", id: d.id, parent: d.parent, index }], "Reordenar");
  } else if (d.kind === "create") createNode(d, e);
}

/** Cancela el gesto sin confirmar: Escape, cancelación o pérdida de captura del puntero. */
export function cancelGesture(ctl: CanvasCtl) {
  const drag = ctl.drag.current;
  if (drag?.kind === "marquee") releasePreviews();
  const token = drag?.previewToken;
  ctl.drag.current = null;
  clearFeedback(ctl);
  if (token !== undefined) endCanvasGesture(token);
  if ((token !== undefined && drag?.kind !== "create") || drag?.kind === "reorder") useEditor.getState().setPatches({});
}

/** Clic derecho: elige lo que hay bajo el puntero (si no estaba ya en la selección) y abre el menú. */
export function canvasContextMenu(ctl: CanvasCtl, e: ReactMouseEvent) {
  e.preventDefault();
  const state = useEditor.getState();
  if (!state.doc || ctl.drag.current || state.tool === "interact") return;
  // Con pointer capture el target es el viewport: se mira lo que hay bajo el cursor.
  const under = preciseStack(e.clientX, e.clientY)[0];
  if (under?.closest("[data-jav-ignore]")) return;
  if (state.tool !== "select" && state.tool !== "scale") state.setTool("select");
  if (state.editingText) state.setEditingText(null);
  const label = under?.closest<HTMLElement>("[data-jav-label]");
  // ⌃clic en Mac es el clic derecho, no el modificador de niveles.
  const deep = isDeepPick(e);
  const hits = label ? [] : hitPathsAt(e.clientX, e.clientY);
  const path = label ? unlockedPath(state.doc, [label.dataset.javLabel!]) : deep ? deepTargetPath(state.doc, hits) : unlockedPath(state.doc, idPath(under));
  if (path.length === 0) state.setSelection([]);
  else {
    const picked = pick(state.doc, path, state.selection, deep);
    if (!state.selection.includes(picked)) state.setSelection([picked]);
  }
  // «Seleccionar capa»: todas las capas elegibles bajo el puntero, también las tapadas por otras.
  const { layers, more } = layersUnder(state.doc, hits);
  useEditor.setState({ contextMenu: { x: e.clientX, y: e.clientY, source: "canvas", ...(layers.length > 1 ? { layers, ...(more ? { layersMore: more } : {}) } : {}) } });
}

export function canvasDoubleClick(e: ReactMouseEvent) {
  const state = useEditor.getState();
  if (!state.doc || (state.tool !== "select" && state.tool !== "scale")) return;
  // El pointer capture hace que e.target sea el viewport; se busca el nodo bajo el cursor.
  const path = unlockedPath(state.doc, idPath(preciseStack(e.clientX, e.clientY)[0] ?? null));
  if (!path.length) return;
  const current = state.selection[0];
  // Nota adhesiva elegida: doble clic escribe en su texto y la nota sigue elegida (Esc vuelve a ella).
  const note = current && path.includes(current) ? locate(state.doc, current)?.node : null;
  const noteText = note && isNoteNode(note) ? noteTextOf(note) : undefined;
  if (noteText && !isLocked(state.doc, noteText.id)) {
    state.setEditingText(noteText.id);
    return;
  }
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
}
