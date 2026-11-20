import { configureMotionRenderer } from "../services/motionRenderer.ts";
configureMotionRenderer(async (host, signal) => { const m = await import("../features/motion/captureRenderer.tsx"); signal.throwIfAborted(); return m.mountMotionRenderer(host, signal); });
import { WifiOff, X } from "lucide-react";
import { Suspense, lazy, useEffect, useState, useSyncExternalStore } from "react";
import { Canvas } from "../features/canvas/Canvas.tsx";
import { ContextMenu } from "../features/canvas/ContextMenu.tsx";
import { ShortcutsDialog } from "./ShortcutsDialog.tsx";
import { CommandPalette } from "../features/commands/CommandPalette.tsx";
import { PasteConflictDialog } from "../features/libraries/PasteConflictDialog.tsx";
import { GeneralSettingsDialog } from "../features/settings/GeneralSettingsDialog.tsx";
import { CaptureStage } from "../features/canvas/CaptureStage.tsx";
import { Inspector } from "../features/inspector/Inspector.tsx";
import { LayersPanel } from "../features/layers/LayersPanel.tsx";
import { Toolbar } from "../features/canvas/Toolbar.tsx";
import { useAgentNotifications } from "../features/agent/useAgentNotifications.ts";
import { TooltipLayer } from "../ui/Tooltip.tsx";
import { ToastLayer } from "../ui/Toast.tsx";
import { TopBar } from "./TopBar.tsx";
import { useClipboard } from "./useClipboard.ts";
import { useShortcuts } from "./useShortcuts.ts";
import { publishSelection, showError } from "../services/net.ts";
import { getPreferences, subscribePreferences } from "../state/editorPreferences.ts";
import { useEditor } from "../state/store.ts";
import { onImportNotice } from "../state/importFiles.ts";
import { onFigmaPasteNotice } from "../state/importFig.ts";

// Presentar se carga al usarlo: no entra en el bundle inicial (topes de spec 033 · D5).
const Presenter = lazy(() => import("../features/slides/Presenter.tsx").then((m) => ({ default: m.Presenter })));
const AudienceWindow = lazy(() => import("../features/slides/AudienceWindow.tsx"));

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
  const hasDocument = useEditor((s) => s.doc !== null);
  const presenting = useEditor((s) => s.presenting !== null);
  // Tema del chrome (Ajustes generales): el logotipo de «Conectando…» necesita la variante legible sobre el fondo.
  const light = useSyncExternalStore(subscribePreferences, () => getPreferences().prefs.theme === "light");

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
              <img src={light ? "/brand/wordmark-dark.png" : "/brand/wordmark-light.png"} alt="Jav" width={240} height={113} className="animate-fade-in motion-reduce:animate-none" draggable={false} />
              <p className="text-[12px] text-muted">Conectando con el servidor Jav…</p>
            </div>
          )}
        </main>
        <Inspector />
      </div>
      <ContextMenu />
      <ShortcutsDialog />
      <CommandPalette />
      <PasteConflictDialog />
      <GeneralSettingsDialog />
      <TooltipLayer />
      {presenting && (
        <Suspense fallback={null}>
          <Presenter />
          <AudienceWindow />
        </Suspense>
      )}
    </div>
  );
}
