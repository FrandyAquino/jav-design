import { parentIdOf } from "../lib/dom.ts";
import type { AlignMode } from "../../core/operations/edit.ts";
import { alignSelection, distributeSelection } from "../state/alignActions.ts";
import { isMac } from "../ui/tooltipModel.ts";
import { hasForegroundLayer } from "../lib/keyboardScope.ts";
import { useEffect } from "react";
import { saveInIde } from "../lib/ide.ts";
import { isNoteNode, noteTextOf } from "../../core/model/note.ts";
import { locate } from "../../core/model/tree.ts";
import type { BooleanOperation } from "../../core/operations/booleanCheck.ts";
import { pickColorForSelection } from "../state/eyedropper.ts";
import { allowedInInteract } from "../features/canvas/interactKeys.ts";
import { TOOL_KEYS } from "../features/canvas/toolKeys.ts";
import { arrowScroll } from "../features/canvas/interactModel.ts";
import { isPaletteShortcut, paletteBlocker } from "../features/commands/paletteKeys.ts";
import { nudgeDelta } from "../lib/editorPreferences.ts";
import { openDocument, redo, undo } from "../services/net.ts";
import {
  addAutoLayout,
  arrange,
  copyAsHtml,
  deleteSelection,
  detachInstance,
  duplicateSelection,
  focusLayerSearch,
  group,
  makeComponent,
  nudgeSelection,
  openContextMenuAtSelection,
  pasteReplace,
  pasteStyle,
  renameSelection,
  selectAll,
  selectParent,
  selectSimilar,
  stepPage,
  toggleLock,
  toggleVisibility,
  ungroup,
  zoomStep,
  zoomTo100,
  zoomToSelection,
} from "../state/actions.ts";
import { isPixelSnapShortcut, isRulersShortcut, arrangeShortcut, zoomShortcut } from "../features/canvas/canvasShortcuts.ts";
import { togglePixelSnap, toggleRulers } from "../state/canvasAidsActions.ts";
import { enterCrop } from "../state/cropActions.ts";
import { currentPreferences } from "../state/editorPreferences.ts";
import { scrollActiveBy } from "../state/interactActions.ts";
import { isMaskShortcut, toggleMask } from "../state/maskActions.ts";
import { hasPendingDrawing } from "../state/pendingDrawing.ts";
import { startPresentation } from "../state/presentation.ts";
import { toggleLiveFrame } from "../state/canvasLive.ts";
import { siblingSelection } from "../features/canvas/selectionNav.ts";
import { lastClosedDocument, previousDocument } from "../state/documentTabs.ts";
import { toggleChatWide } from "../state/chatLayout.ts";
import { useEditor } from "../state/store.ts";
import { alignSelectedText, flipSelection, stepFontSize, toggleBold, toggleTextStyle, typeOpacity, type TextAlign } from "../state/transformActions.ts";
import { booleanSelection, enterPathEdit, flattenSelection } from "../state/vectorActions.ts";
import { isWhiteboard } from "../features/whiteboard/whiteboard.ts";
import { isBoardTool, isNoteShortcut, noteToolBlocker } from "../features/whiteboard/whiteboardModel.ts";

// Atajos globales del editor (fuera de campos, chat, menús y diálogos). Se monta una vez en App.

const CONTROLS = "button, a[href], summary, [role=button], [role^=menuitem], [role=radio], [role=tab], [role=option], [role=switch], [role=checkbox], [role=slider], [role=combobox]";
const CONTROL_KEYS = new Set(["Backspace", "Delete", "Enter", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);
/** ⌥⇧ + letra (por código: ⌥ cambia e.key en Mac) = booleana de la selección (spec 020 · D14). */
const BOOLEAN_KEYS: Record<string, BooleanOperation> = { KeyU: "union", KeyS: "subtract", KeyI: "intersect", KeyX: "exclude" };
/** ⌥ + letra (por código) = alinear capas, con las mismas teclas que Figma. Una sola se alinea con su contenedor. */
const ALIGN_KEYS: Record<string, AlignMode> = { KeyA: "left", KeyH: "hcenter", KeyD: "right", KeyW: "top", KeyV: "vcenter", KeyS: "bottom" };
/** ⌥⌘ + letra (por código) = alinear el texto elegido: izquierda, centro, derecha y justificado. */
const TEXT_ALIGN_KEYS: Record<string, TextAlign> = { KeyL: "left", KeyT: "center", KeyR: "right", KeyJ: "justify" };

export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "s" && saveInIde()) {
        e.preventDefault();
        return;
      }
      // ⌃Tab vuelve al documento anterior (el navegador se lo queda; la app de escritorio no).
      if (e.key === "Tab" && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !hasForegroundLayer()) {
        const { documents, connected } = useEditor.getState();
        const back = previousDocument(documents);
        if (connected && back) { e.preventDefault(); openDocument(back); }
        return;
      }
      const t = e.target as HTMLElement;
      if (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName)) return;
      // Zonas de texto que se leen y copian (el chat): sus teclas son suyas, no del canvas.
      if (t.closest?.("[data-text-region]")) return;
      // Un componente que ya usó la tecla (lista, grupo de opciones…) no la comparte con el canvas.
      if (e.defaultPrevented) return;
      if (hasForegroundLayer()) return;
      // Presentando, el lienzo de detrás no recibe atajos, tampoco si el presentador no llegó a cargar.
      if (useEditor.getState().presenting) return;
      // ⇧⌘T reabre la última pestaña quitada (el navegador se lo queda; la app de escritorio no).
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.code === "KeyT") {
        const { documents, connected } = useEditor.getState();
        const id = lastClosedDocument(documents);
        if (connected && id && !e.repeat) { e.preventDefault(); openDocument(id); }
        return;
      }
      // Sobre un botón u opción enfocados, Retroceso/Supr/Enter/flechas son del control: no borran ni mueven capas.
      // Las filas de Capas (treeitem) no cuentan: ahí Supr borra la capa, como en el canvas.
      if (CONTROL_KEYS.has(e.key) && !e.metaKey && !e.ctrlKey && t.closest?.(CONTROLS)) return;
      const s = useEditor.getState();
      // Con el menú contextual abierto, las teclas son suyas (Enter activa la opción, no entra en el grupo).
      if (s.contextMenu || s.shortcutsOpen || s.commandsOpen) return;
      // Con un diálogo modal abierto (galería de imágenes…) el canvas de detrás no recibe atajos.
      if (document.querySelector('[aria-modal="true"]')) return;
      // ⌘K / Ctrl+K: paleta de comandos, también en Interactuar. No sobre campos, chat, menús o diálogos (salieron arriba
      // o se comprueban aquí) ni en recorte, trazado o texto en edición: esos modos tienen su Esc/Enter.
      if (isPaletteShortcut(e)) {
        e.preventDefault();
        if (!t.closest?.("[role=menu], [role=dialog], [role=listbox]:not([data-jav-inline-list])") && !paletteBlocker(s)) useEditor.setState({ commandsOpen: true });
        return;
      }
      // ⌘↵ / Ctrl+↵: presentar la página (spec 029 · D3). Los campos editables ya salieron arriba, así que el ⌘↵
      // del compositor del chat (interrumpir) nunca llega aquí. Antes del filtro de Interactuar: también vale ahí.
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key === "Enter") {
        e.preventDefault();
        if (!e.repeat) startPresentation();
        return;
      }
      // ⌥⌘↵ / Ctrl+Alt+↵: presentar con vista del presentador (spec 036). Síncrono: abre la ventana del público.
      if ((e.metaKey || e.ctrlKey) && e.altKey && !e.shiftKey && e.key === "Enter") {
        e.preventDefault();
        if (!e.repeat) startPresentation(undefined, { presenterView: true });
        return;
      }
      // Interactuar: las flechas desplazan el frame activo (40 px, Mayús 400); nunca mueven capas (spec 017 · D4).
      const arrow = s.tool === "interact" && !e.metaKey && !e.ctrlKey && !e.altKey ? arrowScroll(e.key, e.shiftKey) : null;
      if (arrow) {
        e.preventDefault();
        scrollActiveBy(arrow.dx, arrow.dy);
        return;
      }
      // Interactuar: la selección sigue pero no se ve; solo valen las teclas de navegación (spec 017 · D4).
      if (s.tool === "interact" && !allowedInInteract(e)) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      const editable = s.selection.filter((id) => !id.includes("/"));

      if (e.key === "?" && !mod && !e.altKey) {
        e.preventDefault();
        if (!e.repeat) useEditor.setState({ shortcutsOpen: true });
      } else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
        e.preventDefault();
        openContextMenuAtSelection("canvas");
      } else if (!mod && e.altKey && e.shiftKey && BOOLEAN_KEYS[e.code]) {
        e.preventDefault();
        if (!e.repeat) booleanSelection(BOOLEAN_KEYS[e.code]!);
      } else if (!mod && e.altKey && !e.shiftKey && ALIGN_KEYS[e.code] && s.selection.length) {
        e.preventDefault();
        if (!e.repeat) alignSelection(ALIGN_KEYS[e.code]!);
      } else if (e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey && isMac() && (e.code === "KeyH" || e.code === "KeyV") && s.selection.length) {
        // ⌃⌥H / ⌃⌥V: repartir. Solo en Mac: en otros sistemas Ctrl+Alt es el ⌥⌘ de otros atajos.
        e.preventDefault();
        if (!e.repeat) distributeSelection(e.code === "KeyH" ? "h" : "v");
      } else if (isMaskShortcut(e)) {
        // ⌃⌘M (Ctrl+Alt+M fuera de Mac), por código: ⌥ cambia e.key en Mac. Alterna usar / quitar máscara.
        e.preventDefault();
        if (!e.repeat) toggleMask();
      } else if (mod && e.shiftKey && !e.altKey && e.code === "KeyR") {
        // ⇧⌘R (⇧Ctrl+R): pegar para reemplazar. Por código; preventDefault evita la recarga forzada del navegador.
        e.preventDefault();
        if (!e.repeat) void pasteReplace();
      } else if (mod && e.altKey && !e.shiftKey && e.code === "KeyV") {
        // ⌥⌘V: el aspecto de la capa copiada en las elegidas. Por código: ⌥ cambia e.key en Mac.
        e.preventDefault();
        if (!e.repeat) void pasteStyle();
      } else if (mod && e.altKey && !e.shiftKey && e.code === "KeyC") {
        // ⌘⌥C (Ctrl+Alt+C fuera de Mac), por código: ⌥ cambia e.key en Mac («ç»). Copiar como HTML (spec 028 · D6).
        e.preventDefault();
        if (!e.repeat && s.selection.length) void copyAsHtml();
      } else if (mod && !e.altKey && !e.shiftKey && key === "f") {
        // ⌘F: buscar capas en vez de la búsqueda del navegador, que no ve lo que el lienzo no ha montado.
        e.preventDefault();
        if (!e.repeat && s.doc) focusLayerSearch();
      } else if (mod && e.altKey && !e.shiftKey && TEXT_ALIGN_KEYS[e.code]) {
        e.preventDefault();
        if (!e.repeat) alignSelectedText(TEXT_ALIGN_KEYS[e.code]!);
      } else if (mod && !e.altKey && !e.shiftKey && key === "b") {
        e.preventDefault();
        if (!e.repeat) toggleBold();
      } else if (mod && !e.altKey && !e.shiftKey && (key === "i" || key === "u")) {
        // Siempre se queda aquí: en el navegador ⌘U abriría el código de la página.
        e.preventDefault();
        if (!e.repeat) toggleTextStyle(key === "i" ? "italic" : "underline");
      } else if (mod && e.shiftKey && !e.altKey && (e.code === "Period" || e.code === "Comma")) {
        e.preventDefault();
        stepFontSize(e.code === "Period" ? 1 : -1);
      } else if (mod && !e.altKey && !e.shiftKey && e.code === "KeyE") {
        e.preventDefault();
        if (!e.repeat) flattenSelection();
      } else if (arrangeShortcut(e)) {
        e.preventDefault();
        arrange(arrangeShortcut(e)!);
      } else if (mod && e.shiftKey && e.code === "KeyH") {
        e.preventDefault();
        toggleVisibility();
      } else if (mod && e.shiftKey && e.code === "KeyL") {
        e.preventDefault();
        toggleLock();
      } else if (mod && e.altKey && e.code === "KeyB") {
        e.preventDefault();
        detachInstance();
      } else if (!mod && !e.altKey && e.shiftKey && e.code === "Digit2") {
        e.preventDefault();
        zoomToSelection();
      } else if (!mod && e.key === "F2" && s.selection.length === 1) {
        e.preventDefault();
        renameSelection();
      } else if (mod && e.code === "Backslash") {
        // Por código: la tecla \ cambia de e.key según la distribución del teclado.
        e.preventDefault();
        if (e.shiftKey) toggleChatWide();
        else s.togglePanels();
      } else if (mod && key === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && key === "y") {
        e.preventDefault();
        redo();
      } else if (mod && key === "d") {
        e.preventDefault();
        duplicateSelection();
      } else if (mod && e.altKey && !e.shiftKey && e.code === "KeyK") {
        // Por código: con ⌥, e.key no es «k» en Mac.
        e.preventDefault();
        makeComponent();
      } else if (mod && e.altKey && !e.shiftKey && e.code === "KeyG") {
        // Por código y antes que ⌘G: ⌥ cambia e.key en Mac (y en Windows Ctrl+Alt+G llega como "g").
        e.preventDefault();
        group("frame");
      } else if (mod && key === "g") {
        e.preventDefault();
        if (e.shiftKey) ungroup();
        else group("group");
      } else if (e.shiftKey && !mod && key === "a") {
        e.preventDefault();
        addAutoLayout();
      } else if (mod && e.altKey && !e.shiftKey && e.code === "KeyA") {
        // Por código y antes que ⌘A (seleccionar todo), por el mismo motivo que ⌥⌘G.
        e.preventDefault();
        selectSimilar();
      } else if (mod && key === "a") {
        e.preventDefault();
        selectAll();
      } else if (!mod && !e.altKey && (e.key === "PageUp" || e.key === "PageDown") && s.doc) {
        e.preventDefault();
        stepPage(e.key === "PageUp" ? -1 : 1);
      } else if (isPixelSnapShortcut(e)) {
        // ⌘' / Ctrl+': antes del zoom (en algunas distribuciones ' y - comparten tecla física).
        e.preventDefault();
        if (!e.repeat) togglePixelSnap();
      } else if (zoomShortcut(e)) {
        e.preventDefault();
        const zoom = zoomShortcut(e);
        if (zoom === "actual") zoomTo100();
        else if (zoom === "fit") s.requestFit();
        else zoomStep(zoom === "out");
      } else if (key === "backspace" || key === "delete") {
        // La repetición de la tecla no cuenta como la segunda pulsación que confirma un borrado grande.
        if (e.repeat) {
          e.preventDefault();
          return;
        }
        if (editable.length) {
          e.preventDefault();
          deleteSelection();
        }
      } else if (e.key === "Tab" && !mod && !e.altKey && s.doc && t.closest?.("[data-jav-tool]")) {
        // Tab / ⇧Tab con el foco en el lienzo: hermana siguiente o anterior de la capa elegida (como en Figma).
        const next = siblingSelection(s.doc, s.selection, e.shiftKey);
        if (next) {
          e.preventDefault();
          s.setSelection([next]);
        }
      } else if (!mod && !e.altKey && e.shiftKey && e.code === "KeyI") {
        // ⇧I: el frame raíz elegido se vuelve vivo (scroll real, estados y enlaces); sin uno, la herramienta Interactuar.
        e.preventDefault();
        if (!e.repeat && !toggleLiveFrame()) s.setTool("interact");
      } else if (key === "escape") {
        if (s.tool !== "select") s.setTool("select");
        else selectParent();
      } else if (key === "enter" && e.shiftKey && !mod && !e.altKey && s.selection.length === 1) {
        // ⇧↵: el contenedor de la capa elegida; en una raíz no la suelta (eso es Esc).
        e.preventDefault();
        if (parentIdOf(s.selection[0]!)) selectParent();
      } else if (key === "enter" && s.selection.length === 1) {
        const node = s.doc && locate(s.doc, s.selection[0])?.node;
        // Nota adhesiva: Enter escribe en su texto (la nota sigue elegida), no entra en sus hijos.
        const noteText = node && isNoteNode(node) ? noteTextOf(node) : undefined;
        if (noteText) {
          e.preventDefault();
          s.setEditingText(noteText.id);
        } else if (node?.type === "text") {
          // El campo recibe el foco dentro de esta misma pulsación: sin esto, el Enter sustituiría el texto recién seleccionado.
          e.preventDefault();
          s.setEditingText(node.id);
        }
        else if (node && !e.repeat && enterPathEdit(node.id)) e.preventDefault();
        else if (node?.type === "image" && !e.repeat && enterCrop(node.id)) e.preventDefault();
        else if (node?.children?.length) s.setSelection([node.children[0].id]);
      } else if (key.startsWith("arrow") && s.doc) {
        // Paso de Ajustes generales (1 y 10 px por defecto). Solo la selección del lienzo: recorte, trazado e
        // Interactuar tienen sus flechas propias y salieron antes.
        const d = nudgeDelta(e.key, e.shiftKey, currentPreferences());
        if (d && nudgeSelection(d.dx, d.dy)) e.preventDefault();
      } else if (!mod && !e.altKey && e.shiftKey && (e.code === "KeyH" || e.code === "KeyV")) {
        // ⇧H/⇧V voltean la selección (spec 013); sin selección no hacen nada ni cambian de herramienta.
        e.preventDefault();
        if (s.selection.length) flipSelection(e.code === "KeyH" ? "x" : "y");
      } else if (!mod && !e.altKey && !e.shiftKey && /^[0-9]$/.test(e.key)) {
        // 0–9: opacidad de la selección (5 = 50 %, 4 y 5 seguidos = 45 %, 0 = 100 %). Nunca recortando o editando un trazado.
        if (!paletteBlocker(s) && !hasPendingDrawing() && !e.repeat && typeOpacity(Number(e.key))) e.preventDefault();
      } else if (isRulersShortcut(e)) {
        // ⇧R: reglas y guías. Antes de las letras de herramienta (R sola sigue siendo Rectángulo).
        e.preventDefault();
        if (!e.repeat) toggleRulers();
      } else if (!mod && !e.altKey && !e.shiftKey && e.code === "KeyC") {
        // C = Cuentagotas (la I ya es Interactuar): color de la pantalla → relleno o color de texto de la selección.
        e.preventDefault();
        if (!e.repeat) void pickColorForSelection();
      } else if (isNoteShortcut(e)) {
        // N = Nota. Nunca con un texto en edición, recortando, editando un trazado o presentando (D: pizarra).
        if (!noteToolBlocker(s)) s.setTool("note");
      } else if (!mod && !e.altKey && e.code === "KeyL") {
        // L = Línea, ⇧L = Flecha. Por código: ⇧ cambia e.key y ⌘⇧L (bloquear) ya salió arriba.
        s.setTool(e.shiftKey ? "arrow" : "line");
      } else if (!mod && !e.altKey && TOOL_KEYS[key]) {
        // En pizarra, Pluma, Escala e Interactuar no están en la barra: su letra no las activa a ciegas.
        if (!isWhiteboard() || isBoardTool(TOOL_KEYS[key])) s.setTool(TOOL_KEYS[key]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
