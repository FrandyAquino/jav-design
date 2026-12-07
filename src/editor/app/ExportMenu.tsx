import { Code2, FileCode2, FileDown, ImageDown, Palette } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { locate } from "../../core/model/tree.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { activePage } from "../lib/doc.ts";
import { locateInEditor } from "../lib/documentLookup.ts";
import { slidesOf } from "../lib/slides.ts";
import { downloadPresentationPdf, downloadSelectionImages } from "../state/exportImage.ts";
import { presentationBlocked, presentationDetail, selectionExportDetail } from "../state/exportImageModel.ts";
import { useEditor } from "../state/store.ts";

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

/** Qué exporta el menú y sus URL: siempre a partir de la selección viva que recibe. */
export function exportTargets(doc: JavDocument | null, selection: string[], pageId: string) {
  const selected = selection.length === 1 && !selection[0].includes("/") ? selection[0] : null;
  const selectedName = selected && doc ? (locate(doc, selected)?.node.name ?? selected) : null;
  const scope = selected ? `&node=${encodeURIComponent(selected)}` : pageId ? `&page=${encodeURIComponent(pageId)}` : "";
  return { selected, selectedName, href: (format: string) => `/api/export?format=${format}${scope}` };
}

// Solo existe con el menú abierto: lee la selección viva (las URL de exportar nunca llevan un nodo anterior)
// y la cabecera no se vuelve a renderizar al seleccionar en el lienzo (F6).
export function ExportMenu({ close }: { close: () => void }) {
  const selection = useEditor((s) => s.selection);
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const { selected, selectedName, href: q } = exportTargets(doc, selection, pageId);
  const slidePage = useEditor((s) => activePage(s));
  const pageName = doc?.pages.find((p) => p.id === pageId)?.name;
  const imageDetail = useMemo(() => selectionExportDetail(doc, selection, locateInEditor), [doc, selection]);
  // La página activa cae a la primera mientras `pageId` está vacío (documento recién abierto).
  const slideCount = useMemo(() => (doc && slidePage ? slidesOf(doc, slidePage.id).length : 0), [doc, slidePage]);
  const slidesBlocked = presentationBlocked(slideCount);
  const emptyHint = pageName ? `Exporta la página «${pageName}» como HTML` : "Exporta la página activa como HTML";

  return (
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
  );
}
