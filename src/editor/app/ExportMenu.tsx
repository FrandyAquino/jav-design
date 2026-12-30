import { ErrorBoundary } from "../ui/ErrorBoundary.tsx";
import { Code2, Download, FileCode2, FileDown, ImageDown, Package, Palette } from "lucide-react";
import { lazy, Suspense, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { locate } from "../../core/model/tree.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { activePage } from "../lib/doc.ts";
import { slidesOf } from "../lib/slides.ts";
import { downloadDocument } from "../state/downloadDocument.ts";
import { downloadExport, exportUrl, type ExportFormat } from "../state/downloadExport.ts";
import { presentationBlocked, presentationDetail, SLIDE_SCALE } from "../state/exportImageModel.ts";
import { getExportDialog, openExportDialog, subscribeExportDialog } from "../services/exportDialogState.ts";
import { openReactPackage } from "../state/reactPackageUi.ts";
import { useEditor } from "../state/store.ts";

const ExportDialog = lazy(() => import("../features/inspector/ExportDialog.tsx"));

export function ExportDialogHost() {
  const request = useSyncExternalStore(subscribeExportDialog, getExportDialog);
  return request ? <ErrorBoundary part="la exportación" resetKey={request} toast><Suspense fallback={null}><ExportDialog request={request} /></Suspense></ErrorBoundary> : null;
}

function MenuItem({ icon, title, detail, onClick, disabled, disabledTip = "Selecciona un frame para exportar" }: { icon: ReactNode; title: string; detail: string; onClick?: () => void; disabled?: boolean; disabledTip?: string }) {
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
  return (
    <button role="menuitem" className={cls} onClick={onClick}>
      {body}
    </button>
  );
}

/** Qué exporta el menú y sus URL: siempre a partir de la selección viva que recibe. */
export function exportTargets(doc: JavDocument | null, selection: string[], pageId: string) {
  const selected = selection.length === 1 && !selection[0].includes("/") ? selection[0] : null;
  const selectedName = selected && doc ? (locate(doc, selected)?.node.name ?? selected) : null;
  return { selected, selectedName, href: (format: ExportFormat) => exportUrl(format, { node: selected, page: pageId }) };
}

// Solo existe con el menú abierto: lee la selección viva (las URL de exportar nunca llevan un nodo anterior)
// y la cabecera no se vuelve a renderizar al seleccionar en el lienzo (F6).
export function ExportMenu({ close }: { close: () => void }) {
  const selection = useEditor((s) => s.selection);
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const docId = useEditor((s) => s.docId);
  const connected = useEditor((s) => s.connected);
  const { selected, selectedName, href } = exportTargets(doc, selection, pageId);
  const download = (format: ExportFormat) => () => {
    close();
    void downloadExport(href(format));
  };
  const slidePage = useEditor((s) => activePage(s));
  const pageName = doc?.pages.find((p) => p.id === pageId)?.name;
  // La página activa cae a la primera mientras `pageId` está vacío (documento recién abierto).
  const slideCount = useMemo(() => (doc && slidePage ? slidesOf(doc, slidePage.id).length : 0), [doc, slidePage]);
  const slidesBlocked = presentationBlocked(slideCount);
  const emptyHint = pageName ? `Exporta la página «${pageName}» como HTML` : "Exporta la página activa como HTML";

  return (
    <div className="flex flex-col">
      <p className="truncate px-2.5 pt-1 pb-1.5 text-[11px] text-muted" data-tip={selectedName ? `Exportar selección: ${selectedName}` : emptyHint}>
        {selectedName ? `Exportar selección: ${selectedName}` : emptyHint}
      </p>
      <MenuItem icon={<Code2 size={14} />} title="React + Tailwind (.tsx)" detail="Componente con los componentes Jav como funciones" onClick={download("react")} disabled={!selected} />
      <MenuItem
        icon={<Package size={14} />}
        title="Paquete React (.zip)"
        detail="Proyecto Vite listo para compilar, con tema e imágenes"
        onClick={() => {
          if (!selected || !docId) return;
          close();
          openReactPackage({ docId, nodeId: selected, nodeName: selectedName ?? selected });
        }}
        disabled={!selected || !docId || !connected}
        disabledTip={!connected ? "Sin conexión con el servidor" : "Selecciona un frame para exportar"}
      />
      <MenuItem icon={<Palette size={14} />} title="Tema Tailwind (.css)" detail="@theme con los tokens que usa la selección" onClick={download("theme")} disabled={!selected} />
      <MenuItem
        icon={<FileCode2 size={14} />}
        title={selected ? "HTML" : "Exportar HTML de la página"}
        detail={selected ? "Página con la selección" : `Todo lo que hay en ${pageName ? `«${pageName}»` : "la página activa"}`}
        onClick={download("html")}
      />
      <MenuItem
        icon={<ImageDown size={14} />}
        title="Imágenes y PDF"
        detail="PNG, JPEG, WebP, SVG y PDF"
        onClick={() => {
          openExportDialog();
          close();
        }}
        disabled={!doc}
        disabledTip="Abre un documento para exportar"
      />
      <MenuItem
        icon={<FileDown size={14} />}
        title="Presentación (PDF)"
        detail={presentationDetail(slideCount) ?? ""}
        onClick={() => {
          openExportDialog({ scope: "frames", format: "pdf", scale: SLIDE_SCALE });
          close();
        }}
        disabled={slidesBlocked !== null}
        disabledTip={slidesBlocked ?? undefined}
      />
      <div role="separator" className="my-1 h-px bg-line" />
      <MenuItem
        icon={<Download size={14} />}
        title="Proyecto Jav (.jav)"
        detail="Todo el proyecto, para abrirlo en otro equipo"
        onClick={() => {
          close();
          void downloadDocument(docId);
        }}
        disabled={!doc || !docId || !connected}
        disabledTip={!connected ? "Sin conexión con el servidor" : "Abre un documento para descargarlo"}
      />
    </div>
  );
}
