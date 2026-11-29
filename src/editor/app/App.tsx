import { WifiOff, X } from "lucide-react";
import { useEffect, useState } from "react";
import { locate } from "../../core/model/tree.ts";
import { Canvas } from "../features/canvas/Canvas.tsx";
import { ContextMenu } from "../features/canvas/ContextMenu.tsx";
import { ShortcutsDialog } from "./ShortcutsDialog.tsx";
import { PasteConflictDialog } from "../features/libraries/PasteConflictDialog.tsx";
import { CaptureStage } from "../features/canvas/CaptureStage.tsx";
import { Inspector } from "../features/inspector/Inspector.tsx";
import { LayersPanel } from "../features/layers/LayersPanel.tsx";
import { Toolbar } from "../features/canvas/Toolbar.tsx";
import { useAgentNotifications } from "../features/agent/useAgentNotifications.ts";
import { TooltipLayer } from "../ui/Tooltip.tsx";
import { ToastLayer } from "../ui/Toast.tsx";
import { TopBar } from "./TopBar.tsx";
import { CLIPBOARD_MIME, nodeIdsText } from "../../core/operations/edit.ts";
import {
  addAutoLayout,
  arrange,
  clipboardPayload,
  copyAsHtml,
  copyPayload,
  deleteSelection,
  detachInstance,
  duplicateSelection,
  group,
  makeComponent,
  nudgeSelection,
  openContextMenuAtSelection,
  paste,
  renameSelection,
  selectParent,
  selectSimilar,
  toggleLock,
  toggleVisibility,
  ungroup,
  zoomToSelection,
} from "../state/actions.ts";
import { activePage, pageRoots } from "../lib/doc.ts";
import { publishSelection, redo, showError, undo } from "../services/net.ts";
import { useEditor, type Tool } from "../state/store.ts";
import { allowedInInteract } from "../features/canvas/interactKeys.ts";
import { arrowScroll } from "../features/canvas/interactModel.ts";
import { scrollActiveBy } from "../state/interactActions.ts";
import { flipSelection } from "../state/transformActions.ts";
import { booleanSelection, enterPathEdit, flattenSelection } from "../state/vectorActions.ts";
import { enterCrop } from "../state/cropActions.ts";
import { startPresentation } from "../state/presentation.ts";
import { Presenter } from "../features/slides/Presenter.tsx";
import { importSvgTexts, insertDroppedFiles, onImportNotice, pastedSvgText } from "../state/importFiles.ts";
import { onFigmaPasteNotice, pasteFigma, pastedFigmaHtml } from "../state/importFig.ts";
import { isMaskShortcut, toggleMask } from "../state/maskActions.ts";
import type { BooleanOperation } from "../../core/operations/booleanCheck.ts";

const CONTROLS = "button, a[href], summary, [role=button], [role^=menuitem], [role=radio], [role=tab], [role=option], [role=switch], [role=checkbox], [role=slider], [role=combobox]";
const CONTROL_KEYS = new Set(["Backspace", "Delete", "Enter", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);
const TOOL_KEYS: Record<string, Tool> = { v: "select", f: "frame", r: "rect", o: "ellipse", t: "text", p: "pen", k: "scale", i: "interact", h: "hand", z: "zoom" };
/** ⌥⇧ + letra (por código: ⌥ cambia e.key en Mac) = booleana de la selección (spec 020 · D14). */
const BOOLEAN_KEYS: Record<string, BooleanOperation> = { KeyU: "union", KeyS: "subtract", KeyI: "intersect", KeyX: "exclude" };

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName)) return;
      // Zonas de texto que se leen y copian (el chat): sus teclas son suyas, no del canvas.
      if (t.closest?.("[data-text-region]")) return;
      // Un componente que ya usó la tecla (lista, grupo de opciones…) no la comparte con el canvas.
      if (e.defaultPrevented) return;
      // Sobre un botón u opción enfocados, Retroceso/Supr/Enter/flechas son del control: no borran ni mueven capas.
      // Las filas de Capas (treeitem) no cuentan: ahí Supr borra la capa, como en el canvas.
      if (CONTROL_KEYS.has(e.key) && !e.metaKey && !e.ctrlKey && t.closest?.(CONTROLS)) return;
      const s = useEditor.getState();
      // Con el menú contextual abierto, las teclas son suyas (Enter activa la opción, no entra en el grupo).
      if (s.contextMenu || s.shortcutsOpen) return;
      // Con un diálogo modal abierto (galería de imágenes…) el canvas de detrás no recibe atajos.
      if (document.querySelector('[aria-modal="true"]')) return;
      // ⌘↵ / Ctrl+↵: presentar la página (spec 029 · D3). Los campos editables ya salieron arriba, así que el ⌘↵
      // del compositor del chat (interrumpir) nunca llega aquí. Antes del filtro de Interactuar: también vale ahí.
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key === "Enter") {
        e.preventDefault();
        if (!e.repeat) startPresentation();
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
        useEditor.setState({ shortcutsOpen: true });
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
      } else if (mod && (e.code === "Quote" || e.key === "'")) {
        e.preventDefault();
        if (!e.repeat) s.setPrecision("pixelSnap", !s.pixelSnap);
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
        s.setSelection(pageRoots(s.doc, s.pageId).map((n) => n.id));
      } else if (!mod && !e.altKey && (e.key === "PageUp" || e.key === "PageDown") && s.doc) {
        // RePág/AvPág: página anterior/siguiente (sin dar la vuelta).
        e.preventDefault();
        const pages = s.doc.pages;
        const i = pages.findIndex((p) => p.id === activePage(s)?.id);
        const next = pages[i + (e.key === "PageUp" ? -1 : 1)];
        if (next) s.setPage(next.id);
      } else if (mod && (key === "=" || key === "+" || key === "-")) {
        e.preventDefault();
        const c = s.camera;
        const zoom = Math.min(8, Math.max(0.05, c.zoom * (key === "-" ? 1 / 1.25 : 1.25)));
        const cx = window.innerWidth / 2 - 240;
        const cy = window.innerHeight / 2;
        s.setCamera({ zoom, x: cx - (cx - c.x) * (zoom / c.zoom), y: cy - (cy - c.y) * (zoom / c.zoom) });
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
        if (node?.type === "text") s.setEditingText(node.id);
        else if (node && !e.repeat && enterPathEdit(node.id)) e.preventDefault();
        else if (node?.type === "image" && !e.repeat && enterCrop(node.id)) e.preventDefault();
        else if (node?.children?.length) s.setSelection([node.children[0].id]);
      } else if (key.startsWith("arrow") && s.doc) {
        const step = e.shiftKey ? 10 : 1;
        const dx = key === "arrowleft" ? -step : key === "arrowright" ? step : 0;
        const dy = key === "arrowup" ? -step : key === "arrowdown" ? step : 0;
        if (nudgeSelection(dx, dy)) e.preventDefault();
      } else if (!mod && !e.altKey && e.shiftKey && (e.code === "KeyH" || e.code === "KeyV")) {
        // ⇧H/⇧V voltean la selección (spec 013); sin selección no hacen nada ni cambian de herramienta.
        e.preventDefault();
        if (s.selection.length) flipSelection(e.code === "KeyH" ? "x" : "y");
      } else if (!mod && !e.altKey && e.code === "KeyL") {
        // L = Línea, ⇧L = Flecha. Por código: ⇧ cambia e.key y ⌘⇧L (bloquear) ya salió arriba.
        s.setTool(e.shiftKey ? "arrow" : "line");
      } else if (!mod && !e.altKey && TOOL_KEYS[key]) {
        s.setTool(TOOL_KEYS[key]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

/** Copiar/cortar/pegar con los eventos del sistema: funcionan entre pestañas y documentos sin pedir permisos. */
function useClipboard() {
  useEffect(() => {
    const typing = () => {
      const t = document.activeElement as HTMLElement | null;
      return !!t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
    };
    // Texto seleccionado en la interfaz (el chat, un aviso…): ⌘C copia ese texto, no las capas del canvas.
    const textSelected = () => {
      const sel = window.getSelection();
      return !!sel && !sel.isCollapsed && sel.toString().trim() !== "";
    };
    const onCopy = (e: ClipboardEvent, cut: boolean) => {
      // Cortar edita la selección invisible: en Interactuar solo se copia.
      if (typing() || textSelected() || (cut && useEditor.getState().tool === "interact")) return;
      const payload = copyPayload();
      if (!payload) return;
      e.preventDefault();
      // Texto plano: solo los ids (para pegarlos en un chat o a un agente). El JSON completo, en su tipo propio.
      e.clipboardData?.setData("text/plain", nodeIdsText(payload.nodes.map((n) => n.id)));
      e.clipboardData?.setData(CLIPBOARD_MIME, JSON.stringify(payload));
      if (cut) deleteSelection({ cut: true });
    };
    const onPaste = (e: ClipboardEvent) => {
      if (typing() || !e.clipboardData || useEditor.getState().tool === "interact") return;
      const files = [...e.clipboardData.files];
      // Centro aproximado del lienzo visible, en coordenadas del canvas.
      const center = () => {
        const { camera } = useEditor.getState();
        return { x: (window.innerWidth / 2 - 240 - camera.x) / camera.zoom, y: (window.innerHeight / 2 - camera.y) / camera.zoom };
      };
      // Orden (spec 023 · D4): 1) archivos: SVG por contenido a «Importar SVG», el resto a insertImages (magic bytes).
      if (files.length) {
        e.preventDefault();
        void insertDroppedFiles(files, center());
        return;
      }
      // 2) capas de Jav.
      const payload = clipboardPayload(e.clipboardData.getData("text/plain"), e.clipboardData.getData(CLIPBOARD_MIME));
      if (payload) {
        e.preventDefault();
        paste(payload);
        return;
      }
      // 2b) capas de Figma (spec 026 · D10): `text/html` con `(figma)`…`(/figma)`. Antes del SVG: Figma también pone texto.
      const figma = pastedFigmaHtml(e.clipboardData);
      if (figma) {
        e.preventDefault();
        void pasteFigma(figma, center());
        return;
      }
      // 3) texto SVG (Figma, Illustrator, un editor de código): `image/svg+xml` o `text/plain` que lo parece.
      const svg = pastedSvgText(e.clipboardData);
      if (svg) {
        e.preventDefault();
        importSvgTexts([{ text: svg }], center());
      }
    };
    const copy = (e: ClipboardEvent) => onCopy(e, false);
    const cut = (e: ClipboardEvent) => onCopy(e, true);
    window.addEventListener("copy", copy);
    window.addEventListener("cut", cut);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("copy", copy);
      window.removeEventListener("cut", cut);
      window.removeEventListener("paste", onPaste);
    };
  }, []);
}

/** Permite forzar el aviso de error desde fuera (capturas de ui-shots): window.dispatchEvent(new CustomEvent("jav:error", { detail })). */
function useErrorEvent() {
  useEffect(() => {
    const onError = (e: Event) => {
      const detail = (e as CustomEvent<unknown>).detail;
      if (typeof detail === "string" && detail) showError(detail);
    };
    window.addEventListener("jav:error", onError);
    return () => window.removeEventListener("jav:error", onError);
  }, []);
}

/** Región `status` oculta de «SVG importado»: sin avisos no hay toast, pero el lector de pantalla debe enterarse. */
function ImportAnnouncer() {
  const [message, setMessage] = useState("");
  useEffect(() => onImportNotice((m) => setMessage((prev) => (prev === m ? `${m} ` : m))), []);
  // Spec 026: «Pegado desde Figma» por la misma región.
  useEffect(() => onFigmaPasteNotice((m) => setMessage((prev) => (prev === m ? `${m} ` : m))), []);
  return (
    <p role="status" aria-live="polite" className="sr-only">
      {message}
    </p>
  );
}

export function App() {
  useShortcuts();
  useClipboard();
  useErrorEvent();
  // Aquí y no en AgentChat: el chat solo está montado con la pestaña Agente abierta (spec 022 · D3).
  useAgentNotifications();
  const error = useEditor((s) => s.error);
  const connected = useEditor((s) => s.connected);
  const doc = useEditor((s) => s.doc);
  const presenting = useEditor((s) => s.presenting !== null);

  // El servidor guarda la selección para que los agentes sepan qué estás mirando.
  useEffect(() => useEditor.subscribe((s, prev) => {
    if (s.selection !== prev.selection) publishSelection(s.selection);
  }), []);

  return (
    <div className="flex h-dvh flex-col bg-canvas text-fg">
      <TopBar />
      <div className="flex min-h-0 flex-1">
        <LayersPanel />
        <main className="relative min-w-0 flex-1">
          <Canvas />
          <CaptureStage />
          <Toolbar />
          <ToastLayer />
          <ImportAnnouncer />
          {!connected && doc && (
            <div
              role="status"
              aria-live="polite"
              className="absolute inset-x-0 top-0 z-30 flex h-8 items-center justify-center gap-2 border-b border-danger/50 bg-[color-mix(in_srgb,var(--color-danger)_15%,var(--color-panel))] px-3 text-[12px] text-fg"
            >
              <WifiOff size={13} className="shrink-0 text-danger" aria-hidden />
              <span className="truncate">Sin conexión con el servidor Jav. Reintentando…</span>
            </div>
          )}
          {error && (
            <div
              role="alert"
              className={`absolute left-1/2 z-30 flex max-w-[min(560px,calc(100%-24px))] -translate-x-1/2 items-start gap-2 rounded-lg border border-danger/40 bg-panel py-2 pr-1.5 pl-3 text-[12px] text-fg shadow-xl ${!connected && doc ? "top-11" : "top-3"}`}
            >
              <p className="min-w-0 flex-1 py-0.5 break-words">
                <span className="font-semibold text-danger">Error · </span>
                {error}
              </p>
              <button
                type="button"
                aria-label="Cerrar aviso"
                data-tip="Cerrar"
                onClick={() => useEditor.setState({ error: null })}
                className="grid size-6 shrink-0 place-items-center rounded-md text-muted hover:bg-panel-hi hover:text-fg"
              >
                <X size={13} aria-hidden />
              </button>
            </div>
          )}
          {!connected && !doc && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-5">
              <img src="/brand/wordmark-light.png" alt="Jav" width={240} height={113} className="animate-fade-in motion-reduce:animate-none" draggable={false} />
              <p className="text-[12px] text-muted">Conectando con el servidor Jav…</p>
            </div>
          )}
        </main>
        <Inspector />
      </div>
      <ContextMenu />
      <ShortcutsDialog />
      <PasteConflictDialog />
      <TooltipLayer />
      {presenting && <Presenter />}
    </div>
  );
}
