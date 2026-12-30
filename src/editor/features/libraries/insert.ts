import type { DragEvent } from "react";
import { withMaterialized } from "../../lib/canvasMount.ts";
import { newId } from "../../../core/model/id.ts";
import { clickTarget, dropTarget, type Rect } from "../../../core/library/catalogLayout.ts";
import { collectIds } from "../../../core/model/tree.ts";
import { idPath, nodeEl, worldEl } from "../../lib/dom.ts";
import { sendOps, showError } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { isIconSet, type IconSetId } from "../../../core/render/iconSets.ts";
import { rememberComponent } from "./recentComponents.ts";

export const LIBRARY_MIME = "application/x-jav-library";

export type LibraryItem = { kind: "component"; ref: string; name: string } | { kind: "icon"; icon: string; iconSet?: IconSetId };

const MAX_LEN = 200;
const FALLBACK_SIZE = { w: 120, h: 48 };
const ICON_SIZE = { w: 24, h: 24 };

/** `getData` no está disponible en dragover: el elemento en arrastre se guarda aquí hasta soltar o cancelar. */
let currentDrag: LibraryItem | null = null;
let endListener = false;

export function currentLibraryDrag(): LibraryItem | null {
  return currentDrag;
}

export function clearLibraryDrag(): void {
  currentDrag = null;
}

export function setLibraryDrag(e: DragEvent, item: LibraryItem): void {
  e.dataTransfer.setData(LIBRARY_MIME, JSON.stringify(item));
  e.dataTransfer.effectAllowed = "copy";
  currentDrag = item;
  if (!endListener && typeof window !== "undefined") {
    endListener = true;
    window.addEventListener("dragend", clearLibraryDrag);
  }
}

const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= MAX_LEN;

/** El payload puede venir de otra pestaña o ventana: se valida la forma antes de usarlo. */
export function readLibraryDrag(e: DragEvent): LibraryItem | null {
  let raw: unknown;
  try {
    raw = JSON.parse(e.dataTransfer.getData(LIBRARY_MIME));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (o.kind === "component" && isText(o.ref) && isText(o.name)) return { kind: "component", ref: o.ref, name: o.name };
  if (o.kind === "icon" && isText(o.icon)) {
    // Lucide nunca se escribe (spec 033 · D2); una familia desconocida invalida el payload entero.
    if (o.iconSet === undefined || o.iconSet === "lucide") return { kind: "icon", icon: o.icon };
    return isIconSet(o.iconSet) ? { kind: "icon", icon: o.icon, iconSet: o.iconSet } : null;
  }
  return null;
}

/** Inserta el elemento con un solo lote de ops y lo selecciona. Con `at` (soltar) usa el punto; sin él, la selección o el centro visible. */
export async function insertLibraryItem(item: LibraryItem, at?: { clientX: number; clientY: number }): Promise<void> {
  const before = useEditor.getState();
  try {
    await withMaterialized({ ids: [...before.selection, ...(item.kind === "component" ? [item.ref] : [])] }, () => {
      const current = useEditor.getState();
      if (current.docId !== before.docId || current.pageId !== before.pageId) return;
      insertMountedLibraryItem(item, at);
    });
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
  }
}

function insertMountedLibraryItem(item: LibraryItem, at?: { clientX: number; clientY: number }): void {
  try {
    const state = useEditor.getState();
    const doc = state.doc;
    const viewport = worldEl()?.parentElement;
    if (!doc || !viewport) return;
    const zoom = state.camera.zoom;
    const vp = viewport.getBoundingClientRect();
    const toWorld = (cx: number, cy: number) => ({ x: (cx - vp.left - state.camera.x) / zoom, y: (cy - vp.top - state.camera.y) / zoom });
    const rectOf = (id: string): Rect | null => {
      const el = nodeEl(id);
      if (!el) return null;
      const b = el.getBoundingClientRect();
      const p = toWorld(b.left, b.top);
      // scrollLeft/scrollTop ya van en unidades del canvas (el zoom es un transform del mundo).
      return { x: p.x, y: p.y, w: b.width / zoom, h: b.height / zoom, scrollX: el.scrollLeft || 0, scrollY: el.scrollTop || 0 };
    };

    let size = ICON_SIZE;
    let ref: string | undefined;
    if (item.kind === "component") {
      ref = item.ref;
      const b = nodeEl(item.ref)?.getBoundingClientRect();
      size = b && b.width > 0 && b.height > 0 ? { w: b.width / zoom, h: b.height / zoom } : FALLBACK_SIZE;
    }

    const target = at
      ? dropTarget(doc, idPath(document.elementFromPoint(at.clientX, at.clientY)), toWorld(at.clientX, at.clientY), size, rectOf, ref)
      : clickTarget(doc, state.selection, toWorld(vp.left + vp.width / 2, vp.top + vp.height / 2), size, rectOf, ref);

    const id = newId(collectIds(doc));
    const base =
      item.kind === "component"
        ? { type: "instance", ref: item.ref, name: item.name }
        : {
            type: "icon",
            icon: item.icon,
            ...(item.iconSet && item.iconSet !== "lucide" ? { iconSet: item.iconSet } : {}),
            name: item.icon,
            width: ICON_SIZE.w,
            height: ICON_SIZE.h,
          };
    const node: Record<string, unknown> = { ...base, id };
    if (target.x !== undefined && target.y !== undefined) {
      node.x = target.x;
      node.y = target.y;
    }
    sendOps([{ op: "insert", parent: target.parent, ...(target.index !== undefined ? { index: target.index } : {}), node }], item.kind === "component" ? "Insertar componente" : "Insertar icono");
    state.setSelection([id]);
    if (item.kind === "component") rememberComponent(state.docId, item.ref);
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
  }
}
