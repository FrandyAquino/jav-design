import { HotkeysProvider } from "@tanstack/react-hotkeys";
import type { CommandId } from "../../core/keyboard/commands.ts";
import type { BooleanOperation } from "../../core/operations/booleanCheck.ts";
import { isNoteNode, noteTextOf } from "../../core/model/note.ts";
import { locate } from "../../core/model/tree.ts";
import { arrowScroll } from "../features/canvas/interactModel.ts";
import { siblingSelection } from "../features/canvas/selectionNav.ts";
import { paletteBlocker } from "../features/commands/paletteKeys.ts";
import { isWhiteboard } from "../features/whiteboard/whiteboard.ts";
import { isBoardTool, noteToolBlocker } from "../features/whiteboard/whiteboardModel.ts";
import { controlOwnsKey, enabledWithTool } from "../lib/editorKeyGates.ts";
import { parentIdOf } from "../lib/dom.ts";
import { nudgeDelta } from "../lib/editorPreferences.ts";
import { saveInIde } from "../lib/ide.ts";
import { hasForegroundLayer, keyPlatform } from "../lib/keyboardScope.ts";
import type { AlignMode, DistributeAxis } from "../../core/operations/edit.ts";
import { openDocument, redo, undo } from "../services/net.ts";
import {
  addAutoLayout, arrange, copyAsHtml, deleteSelection, detachInstance, duplicateSelection, focusLayerSearch, group, makeComponent,
  nudgeSelection, openContextMenuAtSelection, pasteReplace, pasteStyle, renameSelection, selectAll, selectParent, selectSimilar, stepPage, toggleLock, toggleVisibility,
  ungroup, zoomStep, zoomTo100, zoomToSelection,
} from "../state/actions.ts";
import { alignSelection, distributeSelection } from "../state/alignActions.ts";
import { useCommandHotkeys, type CommandAction } from "../state/appHotkeys.ts";
import { togglePixelSnap, toggleRulers } from "../state/canvasAidsActions.ts";
import { toggleLiveFrame } from "../state/canvasLive.ts";
import { toggleChatWide } from "../state/chatLayout.ts";
import { enterCrop } from "../state/cropActions.ts";
import { lastClosedDocument, previousDocument } from "../state/documentTabs.ts";
import { currentPreferences } from "../state/editorPreferences.ts";
import { pickColorForSelection } from "../state/eyedropper.ts";
import { scrollActiveBy } from "../state/interactActions.ts";
import { toggleMask } from "../state/maskActions.ts";
import { hasPendingDrawing } from "../state/pendingDrawing.ts";
import { startPresentation } from "../state/presentation.ts";
import { useEditor, type Tool } from "../state/store.ts";
import { alignSelectedText, flipSelection, stepFontSize, toggleBold, toggleTextStyle, typeOpacity, type TextAlign } from "../state/transformActions.ts";
import { booleanSelection, enterPathEdit, flattenSelection } from "../state/vectorActions.ts";

/**
 * Atajos globales del editor (ámbitos `editor` e `interact` del registro `core/keyboard`) y guardar en el IDE. Las
 * teclas las declara el registro; aquí solo están las acciones y las puertas. Lo monta `App` una vez, dentro de un
 * ámbito que se apaga con Inicio encima (`enabled={!homeOpen}`): el editor retenido detrás queda inerte.
 *
 * Los modos del lienzo (pluma, trazado, recorte, arrastres), la presentación, el prototipo y los avisos escuchan en
 * captura y paran la propagación, así que siguen ganando a todo lo de aquí. El texto en edición es contenteditable.
 */

const platform = keyPlatform();
const state = useEditor.getState;
const tool = (t: Tool): CommandAction => () => {
  // En pizarra, Pluma, Escala e Interactuar no están en la barra: su letra no las activa a ciegas.
  if (!isWhiteboard() || isBoardTool(t)) state().setTool(t);
  return false;
};
const boolean = (op: BooleanOperation): CommandAction => () => { booleanSelection(op); };
const align = (mode: AlignMode): CommandAction => () => { if (!state().selection.length) return false; alignSelection(mode); };
const distribute = (axis: DistributeAxis): CommandAction => () => { if (!state().selection.length) return false; distributeSelection(axis); };
const textAlign = (value: TextAlign): CommandAction => () => { alignSelectedText(value); };
/** Tab con el foco en el lienzo: hermana siguiente o anterior de la capa elegida. Fuera de él, Tab mueve el foco. */
const sibling = (back: boolean): CommandAction => (e) => {
  const s = state();
  const next = s.doc && e.target instanceof Element && e.target.closest("[data-jav-tool]") ? siblingSelection(s.doc, s.selection, back) : null;
  if (!next) return false;
  s.setSelection([next]);
};
/**
 * Subir y bajar van por posición de tecla; en teclados como el español esa posición escribe «+», y ⌘+ es acercar.
 * TanStack solo ejecuta la coincidencia física, así que el zoom se resuelve aquí.
 */
const step = (dir: "forward" | "backward"): CommandAction => (e) => {
  if (e.key === "+" || e.key === "=" || e.key === "-") zoomStep(e.key === "-");
  else arrange(dir);
};
const open = (id: string | undefined): boolean => {
  if (!id || !state().connected) return false;
  openDocument(id);
  return true;
};
const nudge: CommandAction = (e) => {
  // Paso de Ajustes generales (1 y 10 px por defecto). Recorte, trazado e Interactuar tienen sus flechas propias.
  const d = state().doc ? nudgeDelta(e.key, e.shiftKey, currentPreferences()) : null;
  return !!d && nudgeSelection(d.dx, d.dy);
};
const scroll: CommandAction = (e) => {
  // Interactuar: 40 px (Mayús 400); nunca mueve capas (spec 017 · D4).
  const a = arrowScroll(e.key, e.shiftKey);
  if (a) scrollActiveBy(a.dx, a.dy);
};

/** Acción de cada comando. `false` = la tecla no se ha usado (sin `preventDefault`), como antes de la migración. */
const EDITOR_ACTIONS: Partial<Record<CommandId, CommandAction>> = {
  "tool.select": tool("select"), "tool.frame": tool("frame"), "tool.rect": tool("rect"), "tool.ellipse": tool("ellipse"),
  "tool.text": tool("text"), "tool.pen": tool("pen"), "tool.scale": tool("scale"), "tool.interact": tool("interact"),
  "tool.hand": tool("hand"), "tool.zoom": tool("zoom"),
  // N = Nota. Nunca con un texto en edición, recortando, editando un trazado o presentando (D: pizarra).
  "tool.note": () => { if (!noteToolBlocker(state())) state().setTool("note"); return false; },
  "tool.line": () => { state().setTool("line"); return false; },
  "tool.arrow": () => { state().setTool("arrow"); return false; },

  "editor.selectAll": () => { selectAll(); },
  "editor.selectSimilar": () => { selectSimilar(); },
  "editor.escape": () => {
    const s = state();
    if (s.tool !== "select") s.setTool("select");
    else selectParent();
    return false;
  },
  "editor.enter": (e) => {
    const s = state();
    if (s.selection.length !== 1) return false;
    const node = s.doc && locate(s.doc, s.selection[0]!)?.node;
    // Nota adhesiva: Enter escribe en su texto (la nota sigue elegida), no entra en sus hijos.
    const noteText = node && isNoteNode(node) ? noteTextOf(node) : undefined;
    if (noteText) { s.setEditingText(noteText.id); return true; }
    // El campo recibe el foco en esta misma pulsación: sin consumirla, el Enter sustituiría el texto recién seleccionado.
    if (node?.type === "text") { s.setEditingText(node.id); return true; }
    if (node && !e.repeat && enterPathEdit(node.id)) return true;
    if (node?.type === "image" && !e.repeat && enterCrop(node.id)) return true;
    if (node?.children?.length) s.setSelection([node.children[0]!.id]);
    return false;
  },
  // En una raíz no la suelta: eso es Escape.
  "editor.selectContainer": () => {
    const { selection } = state();
    if (selection.length !== 1) return false;
    if (parentIdOf(selection[0]!)) selectParent();
  },
  "editor.nextSibling": sibling(false), "editor.prevSibling": sibling(true),
  // La búsqueda del navegador no ve lo que el lienzo no ha montado.
  "editor.searchLayers": () => { if (state().doc) focusLayerSearch(); },
  "editor.contextMenu": () => { openContextMenuAtSelection("canvas"); },

  "editor.undo": () => { undo(); },
  "editor.redo": () => { redo(); },
  "editor.duplicate": () => { duplicateSelection(); },
  "editor.delete": () => {
    // La repetición de la tecla nunca llega (`repeat: "once"`): no cuenta como la segunda pulsación de un borrado grande.
    if (!state().selection.some((id) => !id.includes("/"))) return false;
    deleteSelection();
  },
  "editor.rename": () => { if (state().selection.length !== 1) return false; renameSelection(); },
  "editor.copyHtml": () => { if (state().selection.length) void copyAsHtml(); },
  "editor.flatten": () => { flattenSelection(); },
  "editor.mask": () => { toggleMask(); },
  "editor.union": boolean("union"), "editor.subtract": boolean("subtract"), "editor.intersect": boolean("intersect"), "editor.exclude": boolean("exclude"),
  "editor.pasteReplace": () => void pasteReplace(),
  "editor.pasteStyle": () => void pasteStyle(),
  "editor.eyedropper": () => void pickColorForSelection(),
  // Nunca recortando, editando un trazado o a mitad de uno con la Pluma.
  "editor.opacity": (e) => /^[0-9]$/.test(e.key) && !paletteBlocker(state()) && !hasPendingDrawing() && typeOpacity(Number(e.key)),
  "editor.bold": () => { toggleBold(); },
  "editor.italic": () => { toggleTextStyle("italic"); }, "editor.underline": () => { toggleTextStyle("underline"); },
  "editor.textLarger": () => { stepFontSize(1); }, "editor.textSmaller": () => { stepFontSize(-1); },
  "editor.textLeft": textAlign("left"), "editor.textCenter": textAlign("center"), "editor.textRight": textAlign("right"), "editor.textJustify": textAlign("justify"),
  "editor.nudge": nudge, "editor.nudgeLarge": nudge,

  "editor.group": () => { group("group"); },
  "editor.ungroup": () => { ungroup(); },
  "editor.wrapFrame": () => { group("frame"); },
  "editor.autoLayout": () => { addAutoLayout(); },
  // Sin selección no hacen nada ni cambian de herramienta.
  "editor.flipH": () => { if (state().selection.length) flipSelection("x"); },
  "editor.flipV": () => { if (state().selection.length) flipSelection("y"); },
  "editor.forward": step("forward"), "editor.backward": step("backward"),
  "editor.front": () => { arrange("front"); }, "editor.back": () => { arrange("back"); },
  // Una sola capa se alinea con su contenedor.
  "editor.alignLeft": align("left"), "editor.alignHCenter": align("hcenter"), "editor.alignRight": align("right"),
  "editor.alignTop": align("top"), "editor.alignVCenter": align("vcenter"), "editor.alignBottom": align("bottom"),
  "editor.distributeH": distribute("h"), "editor.distributeV": distribute("v"),
  "editor.toggleVisibility": () => { toggleVisibility(); },
  "editor.toggleLock": () => { toggleLock(); },
  "editor.makeComponent": () => { makeComponent(); },
  "editor.detach": () => { detachInstance(); },

  // Paleta: no sobre menús, diálogos o listas ni en recorte, trazado o texto en edición (esos modos tienen su Esc/Enter).
  "editor.palette": (e) => {
    const inLayer = e.target instanceof Element && e.target.closest("[role=menu], [role=dialog], [role=listbox]:not([data-jav-inline-list])");
    if (!inLayer && !paletteBlocker(state())) useEditor.setState({ commandsOpen: true });
  },
  // Presentar (spec 029 · D3) y con vista del presentador (spec 036, síncrono: abre la ventana del público).
  "editor.present": () => void startPresentation(),
  "editor.presentPresenter": () => void startPresentation(undefined, { presenterView: true }),
  "editor.zoomIn": () => { zoomStep(false); },
  "editor.zoomOut": () => { zoomStep(true); },
  "editor.zoom100": () => { zoomTo100(); },
  "editor.fit": () => { state().requestFit(); },
  "editor.zoomSelection": () => { zoomToSelection(); },
  "editor.togglePanels": () => { state().togglePanels(); },
  "editor.toggleRulers": () => { toggleRulers(); },
  "editor.togglePixelSnap": () => { togglePixelSnap(); },
  "editor.toggleChatWide": () => { toggleChatWide(); },
  "editor.toggleLive": () => { if (!toggleLiveFrame()) state().setTool("interact"); },
  "editor.previousDocument": () => open(previousDocument(state().documents)),
  "editor.reopenDocument": () => open(lastClosedDocument(state().documents)),
  "editor.prevPage": () => { if (!state().doc) return false; stepPage(-1); },
  "editor.nextPage": () => { if (!state().doc) return false; stepPage(1); },
  "editor.shortcuts": () => useEditor.setState({ shortcutsOpen: true }),

  "interact.scroll": scroll, "interact.scrollLarge": scroll,
};

/**
 * Teclas que no son del lienzo aunque el registro las reconozca: un control enfocado que las usa, una capa de
 * interfaz delante (menú, diálogo, Inicio), el menú contextual, la ayuda o la paleta abiertos, o un modal.
 */
function editorGuard(e: KeyboardEvent): boolean {
  if (controlOwnsKey(e) || hasForegroundLayer()) return true;
  const s = state();
  // Presentando, el lienzo de detrás no recibe atajos, tampoco si el presentador no llegó a cargar.
  if (s.presenting) return true;
  if (s.contextMenu || s.shortcutsOpen || s.commandsOpen) return true;
  return !!document.querySelector('[aria-modal="true"]');
}

const EDITOR_OPTIONS = { enabled: (id: CommandId) => enabledWithTool(id, state().tool), guard: editorGuard };
const IDE_ACTIONS: Partial<Record<CommandId, CommandAction>> = {
  // Antes que cualquier otro filtro (vale escribiendo). Fuera del IDE la tecla sigue su camino.
  "ide.save": () => saveInIde(),
};

function EditorCommands() {
  useCommandHotkeys(EDITOR_ACTIONS, platform, EDITOR_OPTIONS);
  return null;
}

function IdeCommands() {
  useCommandHotkeys(IDE_ACTIONS, platform);
  return null;
}

/** Ámbitos `ide`, `editor` e `interact` (anidado: gana al editor cuando los dos aceptan la tecla). */
export function EditorHotkeys({ active }: { active: boolean }) {
  return (
    <>
      <HotkeysProvider scope="ide"><IdeCommands /></HotkeysProvider>
      <HotkeysProvider scope="editor" enabled={active}>
        <HotkeysProvider scope="interact"><EditorCommands /></HotkeysProvider>
      </HotkeysProvider>
    </>
  );
}
