import { ErrorBoundary } from "../ui/ErrorBoundary.tsx";
import { isIdeCanvas } from "../lib/ide.ts";
import { getHistoryUi, subscribeHistoryUi } from "../state/history.ts";
import { getShareUi, subscribeShareUi } from "../state/share.ts";
import { getReactPackageUi, subscribeReactPackageUi } from "../state/reactPackageUi.ts";
import { ChevronDown, Download } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { WebImport } from "../features/import/WebImport.tsx";
import { useEditor } from "../state/store.ts";
import { Popover } from "../ui/Popover.tsx";
import { CommandsButton } from "../features/commands/CommandsButton.tsx";
import { DocumentsMenu } from "../features/documents/DocumentsMenu.tsx";
import { DocumentTabs } from "../features/documents/DocumentTabs.tsx";
import { NewDocumentDialog } from "../features/documents/NewDocumentDialog.tsx";
import { onCollaborationRequest } from "../features/commands/launchers.ts";
import type { CollaborationPanelKind } from "../features/collaboration/CollaborationMenu.tsx";
import { SaveState } from "./SaveState.tsx";
import { ExportDialogHost, ExportMenu } from "./ExportMenu.tsx";
import { ThemeToggle } from "./ThemeToggle.tsx";
import { HeaderActions, headerActionsTrigger } from "./HeaderActions.tsx";
import { PanelToggle } from "../ui/PanelToggle.tsx";
import styles from "./TopBar.module.css";

const preloadHome = () => { void import("../features/home/Home.tsx"); };
const CollaborationPanels = lazy(() => import("../features/collaboration/CollaborationMenu.tsx").then(m => ({ default: m.CollaborationPanels })));
const HistoryDialog = lazy(() => import("../features/history/HistoryDialog.tsx").then((m) => ({ default: m.HistoryDialog })));
const ReactPackageDialog = lazy(() => import("../features/export/ReactPackageDialog.tsx").then((m) => ({ default: m.ReactPackageDialog })));
const ShareDialog = lazy(() => import("../features/share/ShareDialog.tsx").then((m) => ({ default: m.ShareDialog })));

export function TopBar({ homeOpen = false, onHome }: { homeOpen?: boolean; onHome?: () => void }) {
  const historyOpen = useSyncExternalStore(subscribeHistoryUi, () => getHistoryUi().open);
  const shareOpen = useSyncExternalStore(subscribeShareUi, () => getShareUi().open);
  const packageOpen = useSyncExternalStore(subscribeReactPackageUi, () => getReactPackageUi().open);
  const [collaboration, setCollaboration] = useState<CollaborationPanelKind | null>(null);
  // Desde la paleta, al cerrar se vuelve a donde estaba el foco; desde «Más acciones», a su botón.
  const collaborationOpener = useRef<HTMLElement | null>(null);
  useEffect(() => onCollaborationRequest((panel) => {
    collaborationOpener.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    setCollaboration(panel);
  }), []);
  const closeCollaboration = useCallback(() => {
    setCollaboration(null);
    const opener = collaborationOpener.current;
    collaborationOpener.current = null;
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) (opener?.isConnected ? opener : headerActionsTrigger())?.focus();
    });
  }, []);
  const connected = useEditor((s) => s.connected);
  const docName = useEditor((s) => s.doc?.name);

  return <>
    <header className={`jav-topbar ${styles.header}`}>
      {!isIdeCanvas() && onHome ? <button type="button" aria-label="Inicio" aria-pressed={homeOpen}
        data-jav-home-trigger="" data-tip="Inicio · Proyectos y sistemas de diseño" onPointerEnter={preloadHome} onFocus={preloadHome} onClick={onHome} className={styles.home}>
        <span aria-hidden className={`jav-raised-sm ${styles.logo}`}>J</span><span className={styles.crumb}>Inicio</span>
      </button> : <div className={styles.home} aria-label="Jav Design"><span aria-hidden className={`jav-raised-sm ${styles.logo}`}>J</span><span className={styles.crumb}>Jav Design</span></div>}
      {!homeOpen && <PanelToggle />}
      <nav className={styles.navigation} aria-label="Documento">
        <span aria-hidden className={styles.separator}>/</span>
        <div className={`jav-document-control ${styles.document}`}>
          {isIdeCanvas() ? <span className={styles.ideName}>{docName}</span> : <DocumentsMenu />}
        </div>
        <SaveState />
        {!isIdeCanvas() && <DocumentTabs active={!homeOpen} />}
      </nav>
      <div className={styles.delivery} role="group" aria-label="Acciones del documento">
        <CommandsButton />
        <Popover
          trigger={() => (
            <button type="button" data-jav-export-trigger="" className={`jav-raised ${styles.export}`}>
              <Download size={15} aria-hidden /> Exportar <ChevronDown size={13} aria-hidden className={styles.chevron} />
            </button>
          )}
          role="menu"
          label="Exportar"
          className="w-[280px]"
        >
          {(close) => <ExportMenu close={close} />}
        </Popover>
        <ThemeToggle />
        <HeaderActions onCollaboration={setCollaboration} />
        <span className={styles.presence}><span role="img" aria-label={connected ? "Conectado al servidor Jav" : "Sin conexión con el servidor Jav"}
          data-tip={connected ? "Conectado al servidor Jav" : "Sin conexión con el servidor Jav"}
          className={styles.status} data-online={connected || undefined} /></span>
      </div>
    </header>
    {/* Hosts estables: cerrar los menús nunca destruye sus formularios ni tareas. */}
    <ErrorBoundary part="la importación web" toast><WebImport /></ErrorBoundary>
    <NewDocumentDialog />
    <ExportDialogHost />
    {historyOpen && <ErrorBoundary part="el historial" toast><Suspense fallback={<span role="status" className="sr-only">Abriendo historial…</span>}><HistoryDialog /></Suspense></ErrorBoundary>}
    {packageOpen && <ErrorBoundary part="el paquete React" toast><Suspense fallback={<span role="status" className="sr-only">Abriendo paquete React…</span>}><ReactPackageDialog /></Suspense></ErrorBoundary>}
    {shareOpen && <ErrorBoundary part="compartir" toast><Suspense fallback={<span role="status" className="sr-only">Abriendo snapshots…</span>}><ShareDialog /></Suspense></ErrorBoundary>}
    {collaboration && <ErrorBoundary part="la colaboración" toast><Suspense fallback={<span role="status" className="sr-only">Abriendo colaboración…</span>}><CollaborationPanels panel={collaboration} close={closeCollaboration} /></Suspense></ErrorBoundary>}
  </>;
}
