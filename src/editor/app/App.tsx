import { focusEditor } from "../features/home/focusEditor.ts";
import { DamagedProjectAnnouncer, DamagedProjectNotices } from "../features/documents/DamagedProjectNotice.tsx";
import { useDocNotice } from "../state/docNotice.ts";
import { configureMotionRenderer } from "../services/motionRenderer.ts";
configureMotionRenderer(async (host, signal) => { const m = await import("../features/motion/captureRenderer.tsx"); signal.throwIfAborted(); return m.mountMotionRenderer(host, signal); });
import { WifiOff, X } from "lucide-react";
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { Canvas } from "../features/canvas/Canvas.tsx";
import { ContextMenu } from "../features/canvas/ContextMenu.tsx";
import { ShortcutsDialog } from "./ShortcutsDialog.tsx";
import { PasteConflictDialog } from "../features/libraries/PasteConflictDialog.tsx";
import { ReturnToInstance } from "../features/libraries/ReturnToInstance.tsx";
import { CropSendDialog } from "../features/agent/CropSendDialog.tsx";
import { GeneralSettings } from "../features/settings/GeneralSettings.tsx";
import { HandoffConsentDialog } from "../features/handoff/HandoffConsentDialog.tsx";
import { CaptureStage } from "../features/canvas/CaptureStage.tsx";
import { CaptureView } from "../features/capture/CaptureGate.tsx";
import { Inspector } from "../features/inspector/Inspector.tsx";
import { LayersPanel } from "../features/layers/LayersPanel.tsx";
import { Toolbar } from "../features/canvas/Toolbar.tsx";
import { useAgentNotifications } from "../features/agent/useAgentNotifications.ts";
import { TooltipLayer } from "../ui/Tooltip.tsx";
import { ErrorBoundary } from "../ui/ErrorBoundary.tsx";
import { isMissingChunk, renderFailure } from "../lib/renderFailure.ts";
import { ToastLayer } from "../ui/Toast.tsx";
import { TopBar } from "./TopBar.tsx";
import { useClipboard } from "./useClipboard.ts";
import { EditorHotkeys } from "./EditorHotkeys.tsx";
import { publishSelection, showError } from "../services/net.ts";
import { closeGeneralSettings } from "../state/editorPreferences.ts";
import { stopPresentation } from "../state/presentation.ts";
import { useEditor } from "../state/store.ts";
import { onImportNotice } from "../state/importFiles.ts";
import { onFigmaPasteNotice } from "../state/importFig.ts";
import { isIdeCanvas } from "../lib/ide.ts";
import { openNewDocument } from "../state/newDocument.ts";
import { recordRecentDocument } from "../state/recentDocuments.ts";
import { acceptOpenEditor } from "../state/openEditorRequest.ts";

// Presentar se carga al usarlo: no entra en el bundle inicial (topes de spec 033 · D5).
const Presenter = lazy(() => import("../features/slides/Presenter.tsx").then((m) => ({ default: m.Presenter })));
const AudienceWindow = lazy(() => import("../features/slides/AudienceWindow.tsx"));
const loadPalette = () => import("../features/commands/CommandPalette.tsx");
const CommandPalette = lazy(() => loadPalette().then((m) => ({ default: m.CommandPalette })));
const Home = lazy(() => import("../features/home/Home.tsx"));
const AgentBubbles = lazy(() => import("../features/agent/AgentBubbles.tsx"));

/** Aviso de error pedido por evento (`ui/ErrorBoundary.tsx`, capturas de ui-shots): window.dispatchEvent(new CustomEvent("jav:error", { detail })). */
function useErrorEvent() {
  useEffect(() => {
    const onError = (e: Event) => {
      const detail = (e as CustomEvent<unknown>).detail;
      if (typeof detail === "string" && detail) showError(detail);
    };
    // Funciones que se cargan al usarlas (`import()` fuera de `lazy`): sin esto el botón no hacía nada.
    const onRejection = (e: PromiseRejectionEvent) => {
      if (isMissingChunk(e.reason)) showError(renderFailure(e.reason, "esta función").hint);
    };
    window.addEventListener("jav:error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("jav:error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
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
  // Solo la primera visita evita construir el editor. Al volver a Inicio se
  // conserva el mismo árbol, con la cámara, los paneles y sus borradores.
  const [view, setView] = useState<"initial-home" | "home" | "editor">(() =>
    isIdeCanvas() || new URLSearchParams(location.search).get("view") === "editor" ? "editor" : "initial-home",
  );
  const homeOpen = view !== "editor";
  const editorMounted = view !== "initial-home";
  // Burbujas de agentes: el módulo solo se carga la primera vez que algún agente trabaja, y luego se queda.
  const agentRunning = useEditor((s) => { for (const id in s.threads) if (s.threads[id]!.status === "running") return true; return false; });
  const [agentsSeen, setAgentsSeen] = useState(false);
  useEffect(() => { if (agentRunning) setAgentsSeen(true); }, [agentRunning]);
  const homeVisible = useRef(homeOpen);
  homeVisible.current = homeOpen;
  const requestedEditor = useRef<string | null>(null);
  const navigationTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** Volver antes de que Inicio llegue a montarse: su limpieza no puede devolver el foco. */
  const leaveHome = () => { closeHome(); requestAnimationFrame(() => focusEditor(true)); };
  const closeHome = useCallback(() => {
    requestedEditor.current = null;
    clearTimeout(navigationTimer.current);
    setView("editor");
    const state = useEditor.getState();
    if (state.doc && state.docId) recordRecentDocument(state.docId);
  }, []);
  const lastHomeAt = useRef(0);
  const openHome = useCallback(() => {
    lastHomeAt.current = Date.now();
    requestedEditor.current = null;
    clearTimeout(navigationTimer.current);
    setView("home");
  }, []);
  useEffect(() => {
    const request = (event: Event) => {
      const id = acceptOpenEditor((event as CustomEvent).detail, lastHomeAt.current);
      if (!id) return;
      clearTimeout(navigationTimer.current);
      requestedEditor.current = id;
      const state = useEditor.getState();
      if (state.docId === id && state.doc) { closeHome(); return; }
      navigationTimer.current = setTimeout(() => {
        if (requestedEditor.current === id) {
          requestedEditor.current = null;
          showError("No se confirmó la apertura. Revisa Proyectos antes de volver a intentarlo.");
        }
      }, 10_000);
    };
    const unsubscribe = useEditor.subscribe((state, previous) => {
      if (state.doc && requestedEditor.current === state.docId) { closeHome(); return; }
      if (!homeVisible.current && state.doc && state.docId !== previous.docId) recordRecentDocument(state.docId);
    });
    const initial = useEditor.getState();
    if (!homeVisible.current && initial.doc && initial.docId) recordRecentDocument(initial.docId);
    const showNewDocument = () => {
      if (isIdeCanvas() || !useEditor.getState().connected || document.querySelector('.jav-popover[data-state="open"]')) return;
      if (!homeVisible.current && !document.querySelector('[aria-modal="true"]') && !useEditor.getState().presenting) openNewDocument();
    };
    window.addEventListener("jav:open-editor", request);
    window.addEventListener("jav:new-document", showNewDocument);
    return () => {
      unsubscribe();
      window.removeEventListener("jav:open-editor", request);
      window.removeEventListener("jav:new-document", showNewDocument);
      clearTimeout(navigationTimer.current);
    };
  }, [closeHome]);
  const openLibraries = useCallback(() => {
    closeHome();
    useEditor.getState().setPanel("left", true);
    requestAnimationFrame(() => document.getElementById("left-tab-libraries")?.click());
  }, [closeHome]);
  useClipboard();
  useErrorEvent();
  // Aquí y no en AgentChat: el chat solo está montado con la pestaña Agente abierta (spec 022 · D3).
  useAgentNotifications();
  const error = useEditor((s) => s.error);
  const hasDamagedNotice = useDocNotice((s) => s.notices.length > 0);
  const connected = useEditor((s) => s.connected);
  const hasDocument = useEditor((s) => s.doc !== null);
  const presenting = useEditor((s) => s.presenting !== null);
  const menuOpen = useEditor((s) => s.contextMenu !== null);
  const paletteOpen = useEditor((s) => s.commandsOpen);
  // En reposo, para que ⌘K abra al momento.
  useEffect(() => { if (!editorMounted) return; const timer = setTimeout(() => void loadPalette().catch(() => {}), 1500); return () => clearTimeout(timer); }, [editorMounted]);

  // El servidor guarda la selección para que los agentes sepan qué estás mirando.
  useEffect(() => {
    if (connected && hasDocument) publishSelection(useEditor.getState().selection, homeOpen);
    return useEditor.subscribe((s, prev) => {
      if (s.doc && (s.selection !== prev.selection || s.docId !== prev.docId || s.pageId !== prev.pageId)) {
        publishSelection(s.selection, homeVisible.current);
      }
    });
  }, [homeOpen, connected, hasDocument]);

  return (
    <div
      className="h-dvh"
      onKeyDown={(event) => { if (homeOpen) event.stopPropagation(); }}
      onCopy={(event) => { if (homeOpen) event.stopPropagation(); }}
      onCut={(event) => { if (homeOpen) event.stopPropagation(); }}
      onPaste={(event) => { if (homeOpen) event.stopPropagation(); }}
    >
    <EditorHotkeys active={!homeOpen} />
    <div inert={homeOpen} className="jav-shell flex h-dvh flex-col">
      {editorMounted && <ErrorBoundary part="la cabecera" className="h-14 shrink-0 !flex-row !p-0"><TopBar homeOpen={homeOpen} onHome={openHome} /></ErrorBoundary>}
      {/* #24: en el flujo, entre la barra y el lienzo: empuja el contenido en vez de tapar herramientas o avisos. */}
      {editorMounted && !homeOpen && !isIdeCanvas() && hasDamagedNotice && (
        <div data-testid="damaged-project-strip" className="flex max-h-[40dvh] shrink-0 flex-col items-center gap-2 overflow-y-auto px-3 pt-2">
          <DamagedProjectNotices />
        </div>
      )}
      <div className="jav-stage">
      <div className="jav-canvas-card">
        {editorMounted && <ErrorBoundary part="el panel izquierdo" className="w-60 shrink-0"><LayersPanel /></ErrorBoundary>}
        {/* Capa de composición propia y contenida: sin esto, cualquier fotograma del chrome (un hover, un borde que se
            arrastra) vuelve a recorrer en la pintura todos los nodos del lienzo (`scripts/perf/panel-probe.ts --micro`). */}
        <main className="jav-canvas-main relative isolate min-w-0 flex-1 contain-strict will-change-transform"
          data-jav-capture-only={!editorMounted && hasDocument ? "" : undefined}>
          {editorMounted && <ErrorBoundary part="el lienzo" className="absolute inset-0"><Canvas /></ErrorBoundary>}
          {/* El puente puede recibir una captura explícita antes de abrir el editor. */}
          <ErrorBoundary part="la captura" fallback={null}><CaptureStage /></ErrorBoundary>
          {editorMounted && <>
            <Toolbar />
            <ReturnToInstance />
            {agentsSeen && <ErrorBoundary part="los agentes" fallback={null}><Suspense fallback={null}><AgentBubbles /></Suspense></ErrorBoundary>}
          </>}
          <ToastLayer />
          <ImportAnnouncer />
          {!connected && hasDocument && (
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
              data-jav-chrome=""
              className={`absolute left-1/2 z-30 flex max-w-[min(560px,calc(100%-24px))] -translate-x-1/2 items-start gap-2 rounded-lg border border-danger/40 bg-panel py-2 pr-1.5 pl-3 text-[12px] text-fg shadow-xl ${!connected && hasDocument ? "top-11" : "top-3"}`}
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
          {!connected && !hasDocument && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-5">
              <img src="/brand/jav-design-128.png" srcSet="/brand/jav-design-128.png 1x, /brand/jav-design-256.png 2x" alt="Jav Design" width={80} height={80} className="animate-fade-in motion-reduce:animate-none" draggable={false} />
              <p className="text-[12px] text-muted">Conectando con el servidor Jav…</p>
            </div>
          )}
        </main>
        {/* Spec 066 · F4-T7: vista integrada del navegador de captura (escritorio), a la derecha del lienzo. */}
        {editorMounted && <CaptureView />}
        {editorMounted && <ErrorBoundary part="el panel derecho" className="w-72 shrink-0"><Inspector /></ErrorBoundary>}
      </div>
      </div>
      <ErrorBoundary part="el menú" toast resetKey={menuOpen} onError={() => useEditor.setState({ contextMenu: null })}><ContextMenu /></ErrorBoundary>
      <ShortcutsDialog />
      <ErrorBoundary part="la paleta de comandos" toast resetKey={paletteOpen} onError={() => useEditor.setState({ commandsOpen: false })}>{paletteOpen && <Suspense fallback={null}><CommandPalette /></Suspense>}</ErrorBoundary>
      <PasteConflictDialog />
      <CropSendDialog />
      <ErrorBoundary part="los ajustes" toast onError={closeGeneralSettings}><GeneralSettings /></ErrorBoundary>
      <HandoffConsentDialog />
      <TooltipLayer />
      {presenting && (
        <ErrorBoundary part="la presentación" exit={{ label: "Salir de la presentación", run: stopPresentation }} className="fixed inset-0 z-50 bg-canvas">
          <Suspense fallback={null}>
            <Presenter />
            <AudienceWindow />
          </Suspense>
        </ErrorBoundary>
      )}
    </div>
    {homeOpen && <ErrorBoundary part="Inicio" className="fixed inset-0 z-40 bg-canvas"><Suspense fallback={
      <div role="dialog" aria-modal="true" aria-label="Inicio" tabIndex={-1} ref={(element) => element?.focus()} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); leaveHome(); } }} className="fixed inset-0 z-40 grid place-items-center bg-canvas text-fg">
        <div className="flex flex-col items-center gap-4"><p role="status" className="text-[13px] text-muted">Abriendo Inicio…</p><button className="jav-action rounded px-3 py-2 text-[12px]" onClick={leaveHome}>Volver al editor</button></div>
      </div>
    }><Home onClose={closeHome} onOpenLibraries={openLibraries} /></Suspense></ErrorBoundary>}
    {/* #24: fuera del editor inerte y por encima de Inicio; uno solo para Inicio y el editor. */}
    {!isIdeCanvas() && <>
      <DamagedProjectAnnouncer />
    </>}
    </div>
  );
}
