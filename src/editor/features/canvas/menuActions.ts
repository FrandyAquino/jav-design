import {
  addAutoLayout,
  arrange,
  askAgent,
  copyAsHtml,
  copyAsPng,
  copyAsReact,
  copySelection,
  deleteSelection,
  detachInstance,
  duplicateSelection,
  goToMainComponent,
  group,
  makeComponent,
  pasteFromMenu,
  renameSelection,
  resetInstance,
  selectChildren,
  selectAll,
  selectParent,
  selectSimilar,
  toggleLock,
  toggleVisibility,
  ungroup,
  zoomToSelection,
} from "../../state/actions.ts";
import type { MenuAction } from "./contextMenuModel.ts";
import { openGenerateImage, openIconDialog, openStockPhotos, openVectorize, startRemoveBackground } from "../../state/assets.ts";
import { requestVariants } from "../agent/variantsIntent.ts";
import { pickCurrentVariant } from "./pickVariantAction.ts";
import { convertToSlot, removeSlot } from "../../state/slotActions.ts";
import { addVariant, combineAsVariants, createPropFromLayer } from "../../state/variantActions.ts";
import { flipSelection } from "../../state/transformActions.ts";
import { booleanSelection, enterPathEdit, flattenSelection } from "../../state/vectorActions.ts";
import { enterCrop } from "../../state/cropActions.ts";
import { toggleMask } from "../../state/maskActions.ts";
import { downloadSelectionImages } from "../../state/exportImage.ts";
import { useEditor } from "../../state/store.ts";
import { unlockedPath } from "../../lib/doc.ts";
import { idPath, nodeEl } from "../../lib/dom.ts";
import { openLibrarySourceOfSelection } from "../../state/libraries.ts";

/**
 * Qué hace cada opción del menú contextual. Lo comparten el menú y la paleta de comandos (⌘K): una sola
 * implementación por acción, con sus propias comprobaciones (borrados grandes, lotes deshacibles…).
 */

/** Dónde se abrió el menú (coordenadas de ventana): «Vectorizar…» ancla ahí su popover; la paleta no tiene punto. */
let menuAt: { x: number; y: number } | null = null;
/** Capa de la opción elegida («Seleccionar capa»). */
let menuTarget: string | null = null;
const selectedOne = () => {
  const sel = useEditor.getState().selection;
  return sel.length === 1 ? sel[0]! : null;
};

const RUN: Record<MenuAction, () => void> = {
  copy: () => void copySelection(false),
  cut: () => void copySelection(true),
  paste: () => void pasteFromMenu(),
  duplicate: duplicateSelection,
  delete: () => deleteSelection(),
  rename: renameSelection,
  selectParent,
  selectLayer: () => {
    // Revalida al ejecutar: mientras el menú estaba abierto otro actor pudo borrar, ocultar o bloquear la capa.
    const state = useEditor.getState();
    const el = menuTarget ? nodeEl(menuTarget) : null;
    if (!menuTarget || !state.doc || !el || el.getClientRects().length === 0 || unlockedPath(state.doc, idPath(el)).at(-1) !== menuTarget) return;
    state.setSelection([menuTarget]);
  },
  selectChildren,
  selectAll,
  selectSimilar,
  group: () => group("group"),
  wrapFrame: () => group("frame"),
  ungroup,
  autoLayout: addAutoLayout,
  flipH: () => flipSelection("x"),
  flipV: () => flipSelection("y"),
  editPoints: () => void enterPathEdit(),
  crop: () => void enterCrop(),
  mask: toggleMask,
  flatten: flattenSelection,
  union: () => booleanSelection("union"),
  subtract: () => booleanSelection("subtract"),
  intersect: () => booleanSelection("intersect"),
  exclude: () => booleanSelection("exclude"),
  front: () => arrange("front"),
  forward: () => arrange("forward"),
  backward: () => arrange("backward"),
  back: () => arrange("back"),
  makeComponent,
  makeSlot: () => convertToSlot(),
  removeSlot: () => removeSlot(),
  combineVariants: () => combineAsVariants(),
  addVariant: () => addVariant(),
  propVisible: () => createPropFromLayer("visible"),
  propText: () => createPropFromLayer("text"),
  propSwap: () => createPropFromLayer("ref"),
  goToComponent: goToMainComponent,
  openLibrarySource: openLibrarySourceOfSelection,
  resetInstance,
  detach: detachInstance,
  toggleVisible: toggleVisibility,
  toggleLock,
  zoomSelection: zoomToSelection,
  fit: () => useEditor.getState().requestFit(),
  togglePanels: () => useEditor.getState().togglePanels(),
  copyPng: () => void copyAsPng(),
  exportImage: () => void downloadSelectionImages(),
  copyReact: () => void copyAsReact(),
  copyHtml: () => void copyAsHtml(),
  askAgent,
  requestVariants: () => {
    useEditor.getState().setTab("agent");
    requestVariants();
  },
  pickVariant: () => void pickCurrentVariant(),
  // Spec 034: abren los diálogos de `state/assets.ts` (T5); el foco vuelve a lo que estaba activo.
  generateImage: () => openGenerateImage(null),
  stockPhotos: () => openStockPhotos(null),
  generateIcon: () => openIconDialog(null),
  removeBackground: () => {
    const id = selectedOne();
    if (id) startRemoveBackground(id);
  },
  vectorize: () => {
    const id = selectedOne();
    if (id) openVectorize(id, menuAt, null);
  },
};

export function runMenuAction(action: MenuAction, at: { x: number; y: number } | null = null, target: string | null = null): void {
  menuAt = at;
  menuTarget = target;
  RUN[action]();
}
