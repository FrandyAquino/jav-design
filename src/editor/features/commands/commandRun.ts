import { isNoteNode, noteTextOf } from "../../../core/model/note.ts";
import { locate } from "../../../core/model/tree.ts";
import { activePage, pageRoots } from "../../lib/doc.ts";
import { parentIdOf } from "../../lib/dom.ts";
import { isIdeCanvas } from "../../lib/ide.ts";
import { slidesOf } from "../../lib/slides.ts";
import { openDocument, redo, undo } from "../../services/net.ts";
import { focusLayerSearch, selectAll, zoomStep, zoomTo100 } from "../../state/actions.ts";
import { clearPageGuides, togglePixelSnap, toggleRulers } from "../../state/canvasAidsActions.ts";
import { busySlots, ensureAssetStatus, getAssets, openGenerateImage, openIconDialog, openProviderSettings, openStockPhotos } from "../../state/assets.ts";
import { getPreferences, openGeneralSettings } from "../../state/editorPreferences.ts";
import { toggleTheme } from "../../ui/ThemeToggle.tsx";
import { openHistory } from "../../state/history.ts";
import { openShare } from "../../state/share.ts";
import { launchCollaboration, launchCreativeTools, launchMotion, launchPrototype } from "./launchers.ts";
import { openNewDocument } from "../../state/newDocument.ts";
import { openExportDialog } from "../../services/exportDialogState.ts";
import { downloadDocument } from "../../state/downloadDocument.ts";
import { downloadExport, exportUrl, type ExportFormat } from "../../state/downloadExport.ts";
import { isImportingDocuments } from "../../state/importDocuments.ts";
import { lastClosedDocument } from "../../state/documentTabs.ts";
import { startPresentation } from "../../state/presentation.ts";
import { alignSelection, distributeSelection } from "../../state/alignActions.ts";
import { toggleBold, toggleTextStyle } from "../../state/transformActions.ts";
import { useEditor } from "../../state/store.ts";
import { getCapture, openCapture } from "../../state/capture.ts";
import { openWebFramePrompt } from "../../state/webFrame.ts";
import { BUSY_REASON, OFFLINE_REASON, getWebImport, openWebImport } from "../../state/webImport.ts";
import { captureBlockedReason } from "../capture/captureSettingsModel.ts";
import { insertMenuOptions, processReasons } from "../assets/assetsModel.ts";
import { runMenuAction } from "../canvas/menuActions.ts";
import { visiblePages } from "../libraries/sharedLibrariesModel.ts";
import { deletePageFromCommand, duplicatePageFromCommand, movePage, newPageFromCommand, renamePageFromCommand } from "../layers/PagesPanel.tsx";
import { isWhiteboard, toggleWhiteboard } from "../whiteboard/whiteboard.ts";
import { buildCommands, resolveCommand, type AppAction, type Command, type CommandContext } from "./commandModel.ts";

/** Contexto de la paleta leído del estado de ahora mismo (también al ejecutar: nunca de una lista vieja). */
export function currentContext(): CommandContext {
  const s = useEditor.getState();
  const page = activePage(s);
  const assets = getAssets();
  const busy = busySlots(assets.jobs, assets.pending);
  const doc = s.doc;
  const webRunning = getWebImport().phase === "running";
  return {
    doc,
    docId: s.docId,
    documents: s.documents,
    pageId: page?.id ?? "",
    selection: s.selection,
    parentOf: parentIdOf,
    panels: s.panels,
    rightPanel: s.rightPanel,
    showGrid: s.showGrid,
    snap: s.snap,
    follow: s.follow,
    showRulers: s.showRulers,
    pixelSnap: s.pixelSnap,
    closedTab: lastClosedDocument(useEditor.getState().documents) !== undefined,
    guideCount: page?.guides?.length ?? 0,
    whiteboard: isWhiteboard(),
    tool: s.tool,
    tab: s.tab,
    connected: s.connected,
    threads: s.threads,
    assets: {
      insert: insertMenuOptions({ status: assets.status, connected: s.connected, busy, agentsInstalled: s.providers.some((p) => p.available) }),
      process: (nodeId) => processReasons({ doc, nodeId, status: assets.status, busy, connected: s.connected }),
    },
    slideCount: doc && page ? slidesOf(doc, page.id).length : 0,
    rootCount: pageRoots(doc, s.pageId).length,
    importBlocked: !s.connected ? "Sin conexión con el servidor Jav" : isImportingDocuments() ? "Ya se está importando un documento" : null,
    webBlocked: !s.connected ? OFFLINE_REASON : webRunning ? BUSY_REASON : null,
    captureBlocked: captureBlockedReason(s.connected, getCapture().phase),
    theme: getPreferences().prefs.theme,
  };
}

export const currentCommands = (): Command[] => buildCommands(currentContext());

/** Pide el estado de los proveedores de imágenes (los motivos de «Generar imagen…» dependen de él). */
export const refreshCommandSources = () => ensureAssetStatus();

/** Descarga de `/api/export` como en el menú Exportar: selección única o, si no, la página activa. */
function download(format: ExportFormat) {
  const s = useEditor.getState();
  const one = s.selection.length === 1 && !s.selection[0]!.includes("/") ? s.selection[0]! : null;
  void downloadExport(exportUrl(format, { node: one, page: s.pageId }));
}

/** Abre un flujo de la barra superior pulsando su propio control (popover o selector de archivos). */
const clickTopBar = (selector: string) => document.querySelector<HTMLElement>(selector)?.click();

/** Página anterior/siguiente entre las que muestra el panel «Páginas» (las de librería no cuentan). */
function stepVisiblePage(dir: -1 | 1) {
  const s = useEditor.getState();
  if (!s.doc) return;
  const pages = visiblePages(s.doc);
  const next = pages[pages.findIndex((p) => p.id === activePage(s)?.id) + dir];
  if (next) s.setPage(next.id);
}

/** Mueve la página activa una posición entre las visibles (misma acción que Alt+↑/↓ en el panel). */
function moveActivePage(dir: -1 | 1) {
  const s = useEditor.getState();
  const id = activePage(s)?.id;
  const i = s.doc && id ? visiblePages(s.doc).findIndex((p) => p.id === id) : -1;
  if (id && i >= 0) movePage(id, i + dir, false);
}

const activePageId = () => activePage(useEditor.getState())?.id ?? "";

/** Mismo mecanismo que Enter con un texto seleccionado: `setEditingText` (el catálogo ya comprobó bloqueo y conexión). */
function editSelectedText() {
  const { doc, selection, setEditingText } = useEditor.getState();
  if (selection.length !== 1) return;
  const node = doc ? locate(doc, selection[0]!)?.node : undefined;
  // Nota adhesiva: se escribe en su texto y la nota sigue elegida.
  const noteText = node && isNoteNode(node) ? noteTextOf(node) : undefined;
  setEditingText(noteText?.id ?? selection[0]!);
}

const APP: Record<AppAction, () => void> = {
  undo,
  redo,
  selectAll,
  zoomIn: () => zoomStep(false),
  zoomOut: () => zoomStep(true),
  fit: () => useEditor.getState().requestFit(),
  zoom100: () => zoomTo100(),
  togglePanels: () => useEditor.getState().togglePanels(),
  toggleGrid: () => useEditor.getState().setShowGrid(!useEditor.getState().showGrid),
  toggleSnap: () => useEditor.getState().setSnap(!useEditor.getState().snap),
  toggleFollow: () => useEditor.getState().setFollow(!useEditor.getState().follow),
  toggleRulers,
  togglePixelSnap,
  clearGuides: () => void clearPageGuides(),
  prevPage: () => stepVisiblePage(-1),
  nextPage: () => stepVisiblePage(1),
  pageNew: newPageFromCommand,
  pageRename: () => renamePageFromCommand(activePageId()),
  pageDuplicate: () => duplicatePageFromCommand(activePageId()),
  pageDelete: () => deletePageFromCommand(activePageId()),
  pageMoveUp: () => moveActivePage(-1),
  pageMoveDown: () => moveActivePage(1),
  editText: editSelectedText,
  findLayers: () => focusLayerSearch(),
  reopenTab: () => { const id = lastClosedDocument(useEditor.getState().documents); if (id) openDocument(id); },
  present: () => startPresentation(),
  // Abre la ventana del público: va dentro del gesto de la paleta, sin await antes.
  presentPresenter: () => startPresentation(undefined, { presenterView: true }),
  presentTour: () => startPresentation(undefined, { mode: "tour" }),
  toggleWhiteboard,
  newDocument: () => { if (!isIdeCanvas()) openNewDocument(); },
  // Sigue dentro del gesto (Enter o clic) de la paleta: el selector de archivos necesita esa activación.
  importDocuments: () => clickTopBar('input[data-jav-import="jav"]'),
  importWeb: () => openWebImport(),
  newWebFrame: () => openWebFramePrompt(),
  captureWeb: () => openCapture(),
  exportReact: () => download("react"),
  exportTheme: () => download("theme"),
  exportHtml: () => download("html"),
  exportPdf: () => openExportDialog({ scope: "frames", format: "pdf", scale: 2 }),
  downloadDocument: () => void downloadDocument(useEditor.getState().docId),
  generateImage: () => openGenerateImage(),
  stockPhotos: () => openStockPhotos(),
  generateIcon: () => openIconDialog(),
  providerSettings: () => openProviderSettings(),
  generalSettings: () => openGeneralSettings(),
  toggleTheme: () => toggleTheme(),
  creativeTools: () => launchCreativeTools(),
  motion: () => launchMotion(),
  playPrototype: () => launchPrototype(),
  history: () => openHistory(),
  share: () => openShare(),
  branches: () => launchCollaboration("branches"),
  people: () => launchCollaboration("people"),
  plugins: () => launchCollaboration("plugins"),
  shortcuts: () => useEditor.setState({ shortcutsOpen: true }),
};

function run(c: Command) {
  const r = c.run;
  const s = useEditor.getState();
  if (r.kind === "menu") runMenuAction(r.action);
  else if (r.kind === "align") alignSelection(r.mode);
  else if (r.kind === "distribute") distributeSelection(r.axis);
  else if (r.kind === "textStyle") r.style === "bold" ? toggleBold() : toggleTextStyle(r.style);
  else if (r.kind === "tool") s.setTool(r.tool);
  else if (r.kind === "tab") s.setTab(r.tab);
  else if (r.kind === "page") s.setPage(r.pageId);
  else if (r.kind === "document") openDocument(r.docId);
  else APP[r.action]();
}

/**
 * Activa un comando por id: recalcula el catálogo con el estado actual y, si sigue disponible, llama a `beforeRun`
 * (la paleta se cierra y devuelve el foco, así el diálogo que se abra recuerda a quién volver) y lo ejecuta una vez.
 * Devuelve el motivo si no se pudo.
 */
export function executeCommand(id: string, beforeRun: () => void): string | null {
  const { command, reason } = resolveCommand(currentCommands(), id);
  if (!command) return reason;
  beforeRun();
  run(command);
  return null;
}
