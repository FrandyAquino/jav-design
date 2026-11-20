import { openGeneralSettings } from "../state/editorPreferences.ts";
import { isIdeCanvas } from "../lib/ide.ts";
import { getHistoryUi, openHistory, subscribeHistoryUi } from "../state/history.ts";
import { History, Share2 } from "lucide-react";
import { getShareUi, openShare, subscribeShareUi } from "../state/share.ts";
import { GENERAL_SETTINGS_MENU_LABEL, GENERAL_SETTINGS_TIP } from "../features/settings/generalSettingsModel.ts";
import { ChevronDown, Code2, Download, FileCode2, FileDown, ImageDown, Keyboard, Palette, ImagePlus, PanelLeftClose, PanelLeftOpen, Redo2, Scan, Settings, SlidersHorizontal, Undo2 } from "lucide-react";
import { activePage } from "../lib/doc.ts";
import { lazy, Suspense, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { locate } from "../../core/model/tree.ts";
import { redo, undo } from "../services/net.ts";
import { OFFLINE_REASON } from "../state/webImport.ts";
import { WebImportDialog } from "../features/import/WebImportDialog.tsx";
import { slidesOf } from "../lib/slides.ts";
import { downloadPresentationPdf, downloadSelectionImages } from "../state/exportImage.ts";
import { presentationBlocked, presentationDetail, selectionExportDetail } from "../state/exportImageModel.ts";
import { useEditor } from "../state/store.ts";
import { openProviderSettings } from "../state/assets.ts";
import { SETTINGS_MENU_LABEL } from "../features/assets/providerSettingsModel.ts";
import { Popover } from "../ui/Popover.tsx";
import { CommandsButton } from "../features/commands/CommandsButton.tsx";
import { DocumentsMenu } from "../features/documents/DocumentsMenu.tsx";
import { NewDocumentButton } from "../features/documents/NewDocument.tsx";

const CollaborationMenu = lazy(() => import("../features/collaboration/CollaborationMenu.tsx"));
const HistoryDialog = lazy(() => import("../features/history/HistoryDialog.tsx").then((m) => ({ default: m.HistoryDialog })));
const ShareDialog = lazy(() => import("../features/share/ShareDialog.tsx").then((m) => ({ default: m.ShareDialog })));

export function JavLogo({ size = 32 }: { size?: number }) {
  return <img src="/brand/icon-dark-32.png" srcSet="/brand/icon-dark-32.png 1x, /brand/icon-dark-64.png 2x" alt="" width={size} height={size} draggable={false} />;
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

function PanelsToggle() {
  const open = useEditor((s) => s.panels);
  const togglePanels = useEditor((s) => s.togglePanels);
  const label = open ? "Ocultar paneles" : "Mostrar paneles";
  return (
    <button
      data-tip={label}
      aria-label={label}
      aria-pressed={!open}
      aria-keyshortcuts="Meta+\\"
      onClick={togglePanels}
      // Márgenes negativos: el icono queda a la misma distancia del nombre y del separador.
      className="-mr-2 -ml-1 grid size-8 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none"
    >
      {open ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
    </button>
  );
}

function ZoomButton() {
  const percent = useEditor((s) => Math.round(s.camera.zoom * 100));
  return (
    <button
      data-tip="Ajustar a pantalla"
      aria-keyshortcuts="Shift+1"
      aria-label={`Zoom ${percent} %. Ajustar a pantalla`}
      onClick={() => useEditor.getState().requestFit()}
      className="flex h-8 items-center gap-1.5 rounded-md px-2 text-[12px] text-muted tabular-nums transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none"
    >
      <Scan size={13} />
      {percent}%
    </button>
  );
}

export function TopBar() {
  const historyOpen = useSyncExternalStore(subscribeHistoryUi, () => getHistoryUi().open);
  const shareOpen = useSyncExternalStore(subscribeShareUi, () => getShareUi().open);
  const connected = useEditor((s) => s.connected);
  const selection = useEditor((s) => s.selection);
  const doc = useEditor((s) => s.doc);
  const selected = selection.length === 1 && !selection[0].includes("/") ? selection[0] : null;
  const selectedName = selected && doc ? (locate(doc, selected)?.node.name ?? selected) : null;
  const pageId = useEditor((s) => s.pageId);
  const slidePage = useEditor((s) => activePage(s));
  const pageName = doc?.pages.find((p) => p.id === pageId)?.name;
  const imageDetail = selectionExportDetail(doc, selection);
  // La página activa cae a la primera mientras `pageId` está vacío (documento recién abierto).
  const slideCount = useMemo(() => (doc && slidePage ? slidesOf(doc, slidePage.id).length : 0), [doc, slidePage]);
  const slidesBlocked = presentationBlocked(slideCount);
  const scope = selected ? `&node=${encodeURIComponent(selected)}` : pageId ? `&page=${encodeURIComponent(pageId)}` : "";
  const q = (format: string) => `/api/export?format=${format}${scope}`;
  const emptyHint = pageName ? `Exporta la página «${pageName}» como HTML` : "Exporta la página activa como HTML";

  return (
    <header className="flex h-11 shrink-0 items-center gap-3 border-b border-line bg-panel px-3">
      <div className="flex items-center gap-2">
        <JavLogo />
        <span className="text-[13px] font-semibold tracking-tight text-fg">Jav Design</span>
      </div>
      <PanelsToggle />
      <button type="button" aria-label="Herramientas IA" className="rounded px-2 py-1 text-xs hover:bg-field" onClick={(e) => { const opener = e.currentTarget; const id = useEditor.getState().docId; void import("../features/creative/launcher.tsx").then(m => { if (useEditor.getState().docId === id) m.openCreativeTools(opener); }); }}>Herramientas IA</button>
      <button className="rounded px-2 py-1 text-xs hover:bg-field" onClick={(e) => { const opener = e.currentTarget; const snapshot = useEditor.getState(); void import("../features/motion/launcher.tsx").then(m => { if (useEditor.getState().doc === snapshot.doc) m.openMotion(opener); }); }}>Motion</button>
      <button className="rounded px-2 py-1 text-xs hover:bg-field" onClick={(e) => { const opener = e.currentTarget; const snapshot = useEditor.getState(); void import("../features/prototype/launcher.tsx").then((m) => { const now = useEditor.getState(); if (now.doc === snapshot.doc && now.docId === snapshot.docId) m.playPrototype(opener); }); }}>Jugar prototipo</button>
      <div className="mx-1 h-5 w-px bg-line" />
      {isIdeCanvas() ? <span className="max-w-56 truncate text-xs text-fg">{doc?.name}</span> : <DocumentsMenu />}
      <WebImportDialog />
      <Suspense fallback={null}><CollaborationMenu /></Suspense>
      {!isIdeCanvas() && <NewDocumentButton />}

      <div className="flex-1" />

      <CommandsButton />
      <button type="button" aria-label="Historial y versiones" data-tip="Historial y versiones" onClick={(e) => openHistory(e.currentTarget)} className="grid size-8 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none">
        <History size={14} />
      </button>
      {historyOpen && <Suspense fallback={<span role="status" className="sr-only">Abriendo historial…</span>}><HistoryDialog /></Suspense>}
      <button type="button" aria-label="Compartir snapshot" data-tip="Compartir snapshot" onClick={(e) => openShare(e.currentTarget)} className="grid size-8 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none">
        <Share2 size={14} />
      </button>
      {shareOpen && <Suspense fallback={<span role="status" className="sr-only">Abriendo snapshots…</span>}><ShareDialog /></Suspense>}
      <button data-tip="Deshacer" aria-label="Deshacer" aria-keyshortcuts="Meta+Z" onClick={undo} className="grid size-8 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none">
        <Undo2 size={14} />
      </button>
      <button data-tip="Rehacer" aria-label="Rehacer" aria-keyshortcuts="Shift+Meta+Z" onClick={redo} className="grid size-8 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none">
        <Redo2 size={14} />
      </button>
      <ZoomButton />
      <Popover
        trigger={(open) => (
          <button className={`flex h-8 items-center gap-1.5 rounded-md px-3 text-[12px] font-medium text-white transition-[background-color,transform] duration-100 hover:bg-accent-hi active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 ${open ? "bg-accent-hi" : "bg-accent"}`}>
            <Download size={13} /> Exportar <ChevronDown size={12} />
          </button>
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
      <Popover
        align="right"
        role="menu"
        label="Ajustes"
        className="w-[240px] max-w-[calc(100vw-16px)]"
        trigger={(open) => (
          <button
            data-tip="Ajustes"
            aria-label="Ajustes"
            data-jav-settings-trigger=""
            className={`grid size-8 place-items-center rounded-md transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none ${open ? "bg-field text-fg" : "text-muted"}`}
          >
            <Settings size={14} />
          </button>
        )}
      >
        {(close) => (
          <>
          <button role="menuitem" data-tip={GENERAL_SETTINGS_TIP}
            onClick={() => { close(); openGeneralSettings(document.querySelector<HTMLElement>("[data-jav-settings-trigger]")); }}
            className="flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[12px] text-fg hover:bg-field">
            <SlidersHorizontal size={14} className="shrink-0 text-muted-hi" />
            <span>{GENERAL_SETTINGS_MENU_LABEL}</span>
          </button>
          <button
            role="menuitem"
            aria-disabled={!connected ? "true" : undefined}
            data-tip={connected ? "Claves de OpenAI y Unsplash y URL del generador local" : OFFLINE_REASON}
            onClick={(e) => {
              if (!connected) {
                e.preventDefault();
                return;
              }
              close();
              openProviderSettings(document.querySelector<HTMLElement>("[data-jav-settings-trigger]"));
            }}
            className={`flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[12px] text-fg focus-visible:outline-offset-[-2px] ${!connected ? "cursor-not-allowed opacity-50" : "transition-colors duration-150 hover:bg-field motion-reduce:transition-none"}`}
          >
            <ImagePlus size={14} className="shrink-0 text-muted-hi" />
            <span className="min-w-0 flex-1 truncate">{SETTINGS_MENU_LABEL}</span>
          </button>
          </>
        )}
      </Popover>
      <button
        data-tip="Atajos de teclado"
        aria-label="Atajos de teclado"
        aria-keyshortcuts="?"
        onClick={() => useEditor.setState({ shortcutsOpen: true })}
        className="grid size-8 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none"
      >
        <Keyboard size={14} />
      </button>
      <span
        role="img"
        aria-label={connected ? "Conectado al servidor Jav" : "Sin conexión con el servidor Jav"}
        data-tip={connected ? "Conectado al servidor Jav" : "Sin conexión con el servidor Jav"}
        className={`size-2 rounded-full ${connected ? "bg-ok" : "bg-danger"}`}
      />
    </header>
  );
}
