import { hasForegroundLayer } from "../lib/keyboardScope.ts";
import { useEffect } from "react";
import { saveInIde } from "../lib/ide.ts";
import { isNoteNode, noteTextOf } from "../../core/model/note.ts";
import { locate } from "../../core/model/tree.ts";
import type { BooleanOperation } from "../../core/operations/booleanCheck.ts";
import { allowedInInteract } from "../features/canvas/interactKeys.ts";
import { TOOL_KEYS } from "../features/canvas/toolKeys.ts";
import { arrowScroll } from "../features/canvas/interactModel.ts";
import { isPaletteShortcut, paletteBlocker } from "../features/commands/commandModel.ts";
import { nudgeDelta } from "../lib/editorPreferences.ts";
import { redo, undo } from "../services/net.ts";
import {
  addAutoLayout,
  arrange,
  copyAsHtml,
  deleteSelection,
  detachInstance,
  duplicateSelection,
  group,
  makeComponent,
  nudgeSelection,
  openContextMenuAtSelection,
  renameSelection,
  selectAll,
  selectParent,
  selectSimilar,
  stepPage,
  toggleLock,
  toggleVisibility,
  ungroup,
  zoomStep,
  zoomToSelection,
} from "../state/actions.ts";
import { isPixelSnapShortcut, isRulersShortcut } from "../features/canvas/canvasShortcuts.ts";
import { togglePixelSnap, toggleRulers } from "../state/canvasAidsActions.ts";
import { enterCrop } from "../state/cropActions.ts";
import { currentPreferences } from "../state/editorPreferences.ts";
import { scrollActiveBy } from "../state/interactActions.ts";
import { isMaskShortcut, toggleMask } from "../state/maskActions.ts";
import { startPresentation } from "../state/presentation.ts";
import { useEditor } from "../state/store.ts";
import { flipSelection } from "../state/transformActions.ts";
import { booleanSelection, enterPathEdit, flattenSelection } from "../state/vectorActions.ts";
import { isWhiteboard } from "../features/whiteboard/whiteboard.ts";
import { isBoardTool, isNoteShortcut, noteToolBlocker } from "../features/whiteboard/whiteboardModel.ts";

// Atajos globales del editor (fuera de campos, chat, menús y diálogos). Se monta una vez en App.

const CONTROLS = "button, a[href], summary, [role=button], [role^=menuitem], [role=radio], [role=tab], [role=option], [role=switch], [role=checkbox], [role=slider], [role=combobox]";
const CONTROL_KEYS = new Set(["Backspace", "Delete", "Enter", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);
/** ⌥⇧ + letra (por código: ⌥ cambia e.key en Mac) = booleana de la selección (spec 020 · D14). */
const BOOLEAN_KEYS: Record<string, BooleanOperation> = { KeyU: "union", KeyS: "subtract", KeyI: "intersect", KeyX: "exclude" };

export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "s" && saveInIde()) {
        e.preventDefault();
        return;
      }
      const t = e.target as HTMLElement;
      if (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName)) return;
      // Zonas de texto que se leen y copian (el chat): sus teclas son suyas, no del canvas.
      if (t.closest?.("[data-text-region]")) return;
      // Un componente que ya usó la tecla (lista, grupo de opciones…) no la comparte con el canvas.
      if (e.defaultPrevented) return;
      if (hasForegroundLayer()) return;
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
        if (!t.closest?.("[role=menu], [role=dialog], [role=listbox]") && !paletteBlocker(s)) useEditor.setState({ commandsOpen: true });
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
      } else if (isMaskShortcut(e)) {
        // ⌃⌘M (Ctrl+Alt+M fuera de Mac), por código: ⌥ cambia e.key en Mac. Alterna usar / quitar máscara.
        e.preventDefault();
        if (!e.repeat) toggleMask();
      } else if (mod && e.altKey && !e.shiftKey && e.code === "KeyC") {
        // ⌘⌥C (Ctrl+Alt+C fuera de Mac), por código: ⌥ cambia e.key en Mac («ç»). Copiar como HTML (spec 028 · D6).
        e.preventDefault();
        if (!e.repeat && s.selection.length) void copyAsHtml();
      } else if (mod && !e.altKey && !e.shiftKey && e.code === "KeyE") {
        e.preventDefault();
        if (!e.repeat) flattenSelection();
      } else if (mod && (e.code === "BracketRight" || e.code === "BracketLeft")) {
        // Por código: ⌥ cambia e.key en Mac. ⌘] sube, ⌘[ baja; con ⌥, al frente o al fondo.
        e.preventDefault();
        const up = e.code === "BracketRight";
        arrange(e.altKey ? (up ? "front" : "back") : up ? "forward" : "backward");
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
        s.togglePanels();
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
      } else if (mod && e.altKey && key === "k") {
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
      } else if (mod && (key === "=" || key === "+" || key === "-")) {
        e.preventDefault();
        zoomStep(key === "-");
      } else if ((mod && key === "0") || (e.shiftKey && e.code === "Digit1")) {
        e.preventDefault();
        s.requestFit();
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
      } else if (key === "escape") {
        if (s.tool !== "select") s.setTool("select");
        else selectParent();
      } else if (key === "enter" && s.selection.length === 1) {
        const node = s.doc && locate(s.doc, s.selection[0])?.node;
        // Nota adhesiva: Enter escribe en su texto (la nota sigue elegida), no entra en sus hijos.
        const noteText = node && isNoteNode(node) ? noteTextOf(node) : undefined;
        if (noteText) {
          e.preventDefault();
          s.setEditingText(noteText.id);
        } else if (node?.type === "text") s.setEditingText(node.id);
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
      } else if (isRulersShortcut(e)) {
        // ⇧R: reglas y guías. Antes de las letras de herramienta (R sola sigue siendo Rectángulo).
        e.preventDefault();
        if (!e.repeat) toggleRulers();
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
