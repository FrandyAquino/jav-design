import { isIdeCanvas } from "../lib/ide.ts";
import { getHistoryUi, subscribeHistoryUi } from "../state/history.ts";
import { getShareUi, subscribeShareUi } from "../state/share.ts";
import { ChevronDown, Download } from "lucide-react";
import { lazy, Suspense, useCallback, useState, useSyncExternalStore } from "react";
import { WebImportDialog } from "../features/import/WebImportDialog.tsx";
import { useEditor } from "../state/store.ts";
import { Popover } from "../ui/Popover.tsx";
import { CommandsButton } from "../features/commands/CommandsButton.tsx";
import { DocumentsMenu } from "../features/documents/DocumentsMenu.tsx";
import { NewDocumentDialog } from "../features/documents/NewDocumentDialog.tsx";
import type { CollaborationPanelKind } from "../features/collaboration/CollaborationMenu.tsx";
import { Button } from "../ui/arc/button/button.tsx";
import { ExportMenu } from "./ExportMenu.tsx";
import { HeaderActions, headerActionsTrigger } from "./HeaderActions.tsx";
import styles from "./TopBar.module.css";

const preloadHome = () => { void import("../features/home/Home.tsx"); };
const CollaborationPanels = lazy(() => import("../features/collaboration/CollaborationMenu.tsx").then(m => ({ default: m.CollaborationPanels })));
const HistoryDialog = lazy(() => import("../features/history/HistoryDialog.tsx").then((m) => ({ default: m.HistoryDialog })));
const ShareDialog = lazy(() => import("../features/share/ShareDialog.tsx").then((m) => ({ default: m.ShareDialog })));

export function JavLogo({ size = 32 }: { size?: number }) {
  return <img src="/brand/jav-design-64.png" srcSet="/brand/jav-design-64.png 1x, /brand/jav-design-128.png 2x" alt="" width={size} height={size} draggable={false} />;
}

export function TopBar({ homeOpen = false, onHome }: { homeOpen?: boolean; onHome?: () => void }) {
  const historyOpen = useSyncExternalStore(subscribeHistoryUi, () => getHistoryUi().open);
  const shareOpen = useSyncExternalStore(subscribeShareUi, () => getShareUi().open);
  const [collaboration, setCollaboration] = useState<CollaborationPanelKind | null>(null);
  const closeCollaboration = useCallback(() => {
    setCollaboration(null);
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) headerActionsTrigger()?.focus();
    });
  }, []);
  const connected = useEditor((s) => s.connected);
  const docName = useEditor((s) => s.doc?.name);

  return <>
    <header className={`jav-topbar ${styles.header}`}>
      <div className={styles.navigation} aria-label="Documentos y espacio de trabajo">
        {!isIdeCanvas() && onHome ? <Button size="sm" variant="ghost" type="button" aria-label="Inicio" aria-pressed={homeOpen}
          data-jav-home-trigger="" data-tip="Inicio · Proyectos y sistemas de diseño" onPointerEnter={preloadHome} onFocus={preloadHome} onClick={onHome} className={styles.home}>
          <JavLogo size={27} /><span>Inicio</span>
        </Button> : <div className={styles.brand} aria-label="Jav Design"><JavLogo size={27} /><span>Jav Design</span></div>}
        <span aria-hidden className={styles.breadcrumb}>/</span>
        <div className={`jav-document-control ${styles.document}`}>
          {isIdeCanvas() ? <span className="block truncate text-xs text-fg">{docName}</span> : <DocumentsMenu />}
        </div>
      </div>
      <div className={styles.delivery} role="group" aria-label="Acciones del documento">
        <div className={styles.command}><CommandsButton /></div>
      <Popover
        trigger={(open) => (
          <Button size="sm" variant="secondary" className={`${styles.export} ${open ? "bg-panel-hi" : ""}`}>
            <Download size={13} /> Exportar <ChevronDown size={12} />
          </Button>
        )}
        role="menu"
        label="Exportar"
        className="w-[280px]"
      >
        {(close) => <ExportMenu close={close} />}
      </Popover>
        <HeaderActions onCollaboration={setCollaboration} />
        <span role="img" aria-label={connected ? "Conectado al servidor Jav" : "Sin conexión con el servidor Jav"}
          data-tip={connected ? "Conectado al servidor Jav" : "Sin conexión con el servidor Jav"}
          className={`${styles.status} ${connected ? "bg-ok" : "bg-danger"}`} />
      </div>
    </header>
    {/* Hosts estables: cerrar los menús nunca destruye sus formularios ni tareas. */}
    <WebImportDialog />
    <NewDocumentDialog />
    {historyOpen && <Suspense fallback={<span role="status" className="sr-only">Abriendo historial…</span>}><HistoryDialog /></Suspense>}
    {shareOpen && <Suspense fallback={<span role="status" className="sr-only">Abriendo snapshots…</span>}><ShareDialog /></Suspense>}
    {collaboration && <Suspense fallback={<span role="status" className="sr-only">Abriendo colaboración…</span>}><CollaborationPanels panel={collaboration} close={closeCollaboration} /></Suspense>}
  </>;
}
