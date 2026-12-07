import { isIdeCanvas } from "../lib/ide.ts";
import { getHistoryUi, subscribeHistoryUi } from "../state/history.ts";
import { getShareUi, subscribeShareUi } from "../state/share.ts";
import { ChevronDown, Code2, Download, FileCode2, FileDown, ImageDown, Palette } from "lucide-react";
import { activePage } from "../lib/doc.ts";
import { lazy, Suspense, useCallback, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { locate } from "../../core/model/tree.ts";
import { WebImportDialog } from "../features/import/WebImportDialog.tsx";
import { slidesOf } from "../lib/slides.ts";
import { downloadPresentationPdf, downloadSelectionImages } from "../state/exportImage.ts";
import { presentationBlocked, presentationDetail, selectionExportDetail } from "../state/exportImageModel.ts";
import { locateInEditor } from "../lib/documentLookup.ts";
import { useEditor } from "../state/store.ts";
import { useDeferredSelection } from "../state/deferredSelection.ts";
import { Popover } from "../ui/Popover.tsx";
import { CommandsButton } from "../features/commands/CommandsButton.tsx";
import { DocumentsMenu } from "../features/documents/DocumentsMenu.tsx";
import { NewDocumentDialog } from "../features/documents/NewDocumentDialog.tsx";
import type { CollaborationPanelKind } from "../features/collaboration/CollaborationMenu.tsx";
import { Button } from "../ui/arc/button/button.tsx";
import { HeaderActions, headerActionsTrigger } from "./HeaderActions.tsx";
import styles from "./TopBar.module.css";

const preloadHome = () => { void import("../features/home/Home.tsx"); };
const CollaborationPanels = lazy(() => import("../features/collaboration/CollaborationMenu.tsx").then(m => ({ default: m.CollaborationPanels })));
const HistoryDialog = lazy(() => import("../features/history/HistoryDialog.tsx").then((m) => ({ default: m.HistoryDialog })));
const ShareDialog = lazy(() => import("../features/share/ShareDialog.tsx").then((m) => ({ default: m.ShareDialog })));

export function JavLogo({ size = 32 }: { size?: number }) {
  return <img src="/brand/jav-design-64.png" srcSet="/brand/jav-design-64.png 1x, /brand/jav-design-128.png 2x" alt="" width={size} height={size} draggable={false} />;
}

function MenuItem({ icon, title, detail, href, onClick, disabled, disabledTip = "Selecciona un frame para exportar" }: { icon: ReactNode; title: string; detail: string; href?: string; onClick?: () => void; disabled?: boolean; disabledTip?: string }) {
  const cls = `flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left focus-visible:outline-offset-[-2px] ${disabled ? "cursor-not-allowed opacity-50" : "hover:bg-field"}`;
  const body = (
    <>
      <span className="mt-0.5 text-muted">{icon}</span>
      <span className="min-w-0">
        <span className="block text-[12px] font-medium text-fg">{title}</span>
        {!disabled && <span className="block text-[11px] text-muted">{detail}</span>}
      </span>
    </>
  );
  if (disabled) {
    return (
      <button role="menuitem" aria-disabled="true" data-tip={disabledTip} className={cls} onClick={(e) => e.preventDefault()}>
        {body}
      </button>
    );
  }
  if (href) {
    return (
      <a role="menuitem" className={cls} href={href} onClick={onClick}>
        {body}
      </a>
    );
  }
  return (
    <button role="menuitem" className={cls} onClick={onClick}>
      {body}
    </button>
  );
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
  // Como el inspector: la cabecera se pone al día un frame después del contorno (F6); la imagen lee la selección viva.
  const selection = useDeferredSelection();
  const doc = useEditor((s) => s.doc);
  const selected = selection.length === 1 && !selection[0].includes("/") ? selection[0] : null;
  const selectedName = selected && doc ? (locate(doc, selected)?.node.name ?? selected) : null;
  const pageId = useEditor((s) => s.pageId);
  const slidePage = useEditor((s) => activePage(s));
  const pageName = doc?.pages.find((p) => p.id === pageId)?.name;
  const imageDetail = useMemo(() => selectionExportDetail(doc, selection, locateInEditor), [doc, selection]);
  // La página activa cae a la primera mientras `pageId` está vacío (documento recién abierto).
  const slideCount = useMemo(() => (doc && slidePage ? slidesOf(doc, slidePage.id).length : 0), [doc, slidePage]);
  const slidesBlocked = presentationBlocked(slideCount);
  const scope = selected ? `&node=${encodeURIComponent(selected)}` : pageId ? `&page=${encodeURIComponent(pageId)}` : "";
  const q = (format: string) => `/api/export?format=${format}${scope}`;
  const emptyHint = pageName ? `Exporta la página «${pageName}» como HTML` : "Exporta la página activa como HTML";

  return <>
    <header className={`jav-topbar ${styles.header}`}>
      <div className={styles.navigation} aria-label="Documentos y espacio de trabajo">
        {!isIdeCanvas() && onHome ? <Button size="sm" variant="ghost" type="button" aria-label="Inicio" aria-pressed={homeOpen}
          data-jav-home-trigger="" data-tip="Inicio · Proyectos y sistemas de diseño" onPointerEnter={preloadHome} onFocus={preloadHome} onClick={onHome} className={styles.home}>
          <JavLogo size={27} /><span>Inicio</span>
        </Button> : <div className={styles.brand} aria-label="Jav Design"><JavLogo size={27} /><span>Jav Design</span></div>}
        <span aria-hidden className={styles.breadcrumb}>/</span>
        <div className={`jav-document-control ${styles.document}`}>
          {isIdeCanvas() ? <span className="block truncate text-xs text-fg">{doc?.name}</span> : <DocumentsMenu />}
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
        {(close) => (
          <div className="flex flex-col">
            <p className="truncate px-2.5 pt-1 pb-1.5 text-[11px] text-muted" data-tip={selectedName ? `Exportar selección: ${selectedName}` : emptyHint}>
              {selectedName ? `Exportar selección: ${selectedName}` : emptyHint}
            </p>
            <MenuItem icon={<Code2 size={14} />} title="React + Tailwind (.tsx)" detail="Componente con los componentes Jav como funciones" href={q("react")} onClick={close} disabled={!selected} />
            <MenuItem icon={<Palette size={14} />} title="Tema Tailwind (.css)" detail="@theme con los tokens que usa la selección" href={q("theme")} onClick={close} disabled={!selected} />
            <MenuItem
              icon={<FileCode2 size={14} />}
              title={selected ? "HTML" : "Exportar HTML de la página"}
              detail={selected ? "Página con la selección" : `Todo lo que hay en ${pageName ? `«${pageName}»` : "la página activa"}`}
              href={q("html")}
              onClick={close}
            />
            <MenuItem
              icon={<ImageDown size={14} />}
              title="Imagen"
              detail={imageDetail ?? ""}
              onClick={() => {
                close();
                void downloadSelectionImages();
              }}
              disabled={!imageDetail}
              disabledTip="Selecciona una capa para exportarla como imagen"
            />
            <MenuItem
              icon={<FileDown size={14} />}
              title="Presentación (PDF)"
              detail={presentationDetail(slideCount) ?? ""}
              onClick={() => {
                close();
                void downloadPresentationPdf(slidePage?.id);
              }}
              disabled={slidesBlocked !== null}
              disabledTip={slidesBlocked ?? undefined}
            />
          </div>
        )}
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
