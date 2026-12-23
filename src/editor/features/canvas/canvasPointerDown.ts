import { preciseTarget } from "./overviewHit.ts";
import type { PointerEvent as ReactPointerEvent } from "react";
import { locate } from "../../../core/model/tree.ts";
import { isAbsolute, isLocked, unlockedPath } from "../../lib/doc.ts";
import { idPath, nodeEl } from "../../lib/dom.ts";
import { useEditor } from "../../state/store.ts";
import { beginCanvasGesture, endCanvasGesture } from "../../state/canvasGesture.ts";
import { isMac } from "../../ui/tooltipModel.ts";
import { snapContext, type CanvasCtl } from "./canvasController.ts";
import { pickForDrag } from "./canvasNodes.ts";
import { deepTargetPath, hitPathsAt, isDeepModifier } from "./deepSelect.ts";
import { startGroupResize, startScale, transformDragIds, unionRect } from "./groupDrag.ts";
import { HANDLES, type Handle } from "./handleModel.ts";
import { marqueeScope } from "./marqueeModel.ts";
import { reorderParent } from "./slotPick.ts";
import { startResize, startRotate } from "./transformDrag.ts";
import { pointerOnScrollbar } from "./useCanvasWheel.ts";

/** Empieza el gesto del lienzo según la herramienta y lo que hay bajo el puntero (lo deja en `ctl.drag`). */
export function canvasPointerDown(ctl: CanvasCtl, e: ReactPointerEvent<HTMLDivElement>) {
  const previous = ctl.drag.current;
  beginPointerDown(ctl, e);
  const drag = ctl.drag.current;
  if (drag === previous) return;
  endCanvasGesture(previous?.previewToken);
  if (drag && ["move", "resize", "group-resize", "scale", "rotate", "create", "reorder"].includes(drag.kind)) {
    const state = useEditor.getState();
    // Crear protege al contenedor de destino, no a la selección previa; su caja no usa patches.
    const ids = drag.kind === "create" ? (drag.parent ? [drag.parent] : []) : drag.kind === "reorder" ? [drag.id, drag.parent] : state.selection;
    drag.previewToken = beginCanvasGesture(state.docId, state.pageId, ids, drag.kind !== "create");
  }
}

function beginPointerDown(ctl: CanvasCtl, e: ReactPointerEvent<HTMLDivElement>) {
  const state = useEditor.getState();
  if (!state.doc) return;
  const target = e.button === 0 && !ctl.space && (state.tool === "select" || state.tool === "scale")
    ? preciseTarget(e.target as Element, e.clientX, e.clientY) : e.target as Element;
  if (target.closest("[data-jav-ignore]")) return;
  // Botón derecho (o ⌃clic en Mac): lo resuelve onContextMenu, sin capturar el puntero ni empezar arrastres.
  if (e.button === 2 || (e.button === 0 && e.ctrlKey && !e.metaKey && isMac())) return;
  if (state.editingText) state.setEditingText(null);
  state.setHover(null);
  // Las medidas con Alt se ocultan en cuanto empieza un gesto. Sin medidas, el mismo estado: un array nuevo volvía a
  // renderizar el lienzo entero en cada clic (F6).
  ctl.setMeasure((m) => (m.length ? [] : m));
  // Interactuar: la barra de scroll nativa de un frame se arrastra sola; arrastrar en otro sitio mueve el lienzo (D4).
  if (state.tool === "interact" && e.button === 0 && !ctl.space && pointerOnScrollbar(e.clientX, e.clientY, state.camera.zoom)) return;
  ctl.viewportRef.current!.setPointerCapture(e.pointerId);
  const world = ctl.toWorld(e.clientX, e.clientY);

  if (e.button === 1 || ctl.space || state.tool === "hand" || state.tool === "interact") {
    const link = state.tool === "interact" && e.button === 0 && !ctl.space ? target.closest<HTMLElement>("[data-jav-href]")?.dataset.javHref : null;
    ctl.drag.current = { kind: "pan", start: { x: e.clientX, y: e.clientY }, camera: state.camera, link };
    ctl.setPanning(true);
    return;
  }
  if (e.button !== 0) return;

  // Zoom (Sprint 6 · D): clic o recuadro; la selección no cambia y el documento no se toca.
  if (state.tool === "zoom") {
    const vp = ctl.viewportRef.current!.getBoundingClientRect();
    const at = { x: e.clientX - vp.left, y: e.clientY - vp.top };
    ctl.drag.current = { kind: "zoom", start: at, current: at };
    return;
  }

  const handle = target.closest<HTMLElement>("[data-jav-handle]");
  if (handle && state.selection.length > 0) {
    const id = state.selection[0];
    const kind = handle.dataset.javHandle ?? "";
    if (kind.startsWith("rotate-") && state.selection.length === 1) {
      const d = startRotate(state.doc, id, { x: e.clientX, y: e.clientY });
      if (!d) return;
      ctl.drag.current = d;
      // El cursor de la zona se queda fijo durante todo el arrastre, aunque el puntero salga de ella.
      ctl.setRotating({ angle: d.r0, cursor: getComputedStyle(handle).cursor });
      return;
    }
    if (!HANDLES.includes(kind as Handle)) return;
    const h = kind as Handle;
    const sel = state.selection;
    // Escala: varias o una; si no, una capa se redimensiona sola y varias como bloque (D6, D7).
    const d = state.tool === "scale" ? startScale(state.doc, sel, h, world) : sel.length === 1 ? startResize(state.doc, id, h, world) : startGroupResize(state.doc, sel, h, world);
    if (!d) return;
    // Una capa con rotación en la cadena no se imanta (D5): `resizePatch`/`scaleAt` ya lo comprueban.
    ctl.drag.current = { ...d, snap: snapContext(ctl, state.doc, transformDragIds(d)).targets, moved: false };
    ctl.lastWorld.current = world;
    return;
  }

  // Nota: siempre en la raíz de la página (anota, no entra en un frame de diseño). Clic = tamaño por defecto.
  if (state.tool === "note") {
    ctl.drag.current = { kind: "create", tool: "note", start: world, current: world, parent: null, origin: { x: 0, y: 0 }, flow: false };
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
      const o = ctl.toWorld(r.left, r.top);
      // Coordenadas del contenido: en un frame desplazado se descuenta su scroll (spec 017 · D9).
      origin = { x: o.x - el.scrollLeft, y: o.y - el.scrollTop };
    }
    ctl.drag.current = { kind: "create", tool: state.tool, start: world, current: world, parent, origin, flow };
    return;
  }

  // Clic normal: la capa visible más profunda bajo el cursor, atravesando las bloqueadas (`deepSelect.ts`);
  // con ⌘ (Ctrl fuera de Mac), un nivel por clic.
  const levels = isDeepModifier(e);
  const deep = !levels;
  const label = target.closest<HTMLElement>("[data-jav-label]");
  const path = label
    ? unlockedPath(state.doc, [label.dataset.javLabel!])
    : deep ? deepTargetPath(state.doc, hitPathsAt(e.clientX, e.clientY)) : unlockedPath(state.doc, idPath(target));
  if (path.length === 0) {
    const base = e.shiftKey ? state.selection : [];
    if (!e.shiftKey) state.setSelection([]);
    ctl.drag.current = { kind: "marquee", start: world, base, scope: null, prev: [], pending: null };
    return;
  }
  const choice = pickForDrag(state.doc, path, state.selection, deep, e.shiftKey);
  const picked = choice.id;
  // ⌘ sobre una capa no seleccionada: recuadro pendiente dentro de su contenedor; sin mover, ⌘clic por niveles (D5).
  if (levels && !state.selection.includes(picked)) {
    const pending = { client: { x: e.clientX, y: e.clientY }, picked, shift: e.shiftKey };
    ctl.drag.current = { kind: "marquee", start: world, base: e.shiftKey ? state.selection : [], scope: marqueeScope(state.doc, path), prev: state.selection, pending };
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
      return { id, x: state.patches[id]?.x ?? n.x ?? 0, y: state.patches[id]?.y ?? n.y ?? 0 };
    });
    const box = unionRect(movable.map((id) => nodeEl(id)).filter((el) => !!el).map(ctl.worldRectOf));
    // Imanes al primer movimiento real (`snapPending`): un clic de seleccionar no los usa.
    ctl.drag.current = { kind: "move", start: world, items, moved: false, box, snap: null, peers: [], snapPending: movable, ...(choice.clickTarget ? { clickTarget: choice.clickTarget } : {}) };
    return;
  }
  // Hijo de un auto-layout: arrastrar lo reordena.
  if (selection.length === 1 && !picked.includes("/") && !isLocked(state.doc, picked)) {
    // En un slot con auto layout, el contenedor es `inst/slot` (spec 030 · D6).
    const reorder = reorderParent(state.doc, picked);
    if (reorder) {
      ctl.drag.current = { kind: "reorder", id: picked, parent: reorder.ref, horizontal: reorder.horizontal, start: world, moved: false, index: null, ...(choice.clickTarget ? { clickTarget: choice.clickTarget } : {}) };
      return;
    }
  }
  // Sin gesto posible sobre lo ya elegido, el clic profundiza al momento.
  if (choice.clickTarget && locate(state.doc, choice.clickTarget)) state.setSelection([choice.clickTarget]);
}
