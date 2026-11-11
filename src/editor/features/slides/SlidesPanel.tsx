import { FileDown } from "lucide-react";
import { lazy, Suspense, useMemo, useState } from "react";
import { activePage } from "../../lib/doc.ts";
import { slidesOf } from "../../lib/slides.ts";
import { downloadPresentationPdf } from "../../state/exportImage.ts";
import { useEditor } from "../../state/store.ts";
import { PresentMenu } from "./PresentMenu.tsx";

// La lista y «Notas» se cargan al abrir la pestaña: no pesan en el arranque del editor (spec 036 · rendimiento).
// La cabecera se queda aquí: PDF y Presentar responden desde el primer fotograma.
const SlidesPanelBody = lazy(() => import("./SlidesPanelBody.tsx").then((m) => ({ default: m.SlidesPanelBody })));

/** Pestaña «Diapositivas» (spec 029 · D2, spec 036): cada frame raíz visible de la página es una diapositiva. */
export function SlidesPanel() {
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => activePage(s)?.id ?? "");
  const slides = useMemo(() => (doc && pageId ? slidesOf(doc, pageId) : []), [doc, pageId]);
  const [exporting, setExporting] = useState(false);
  const empty = slides.length === 0;

  const pdf = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await downloadPresentationPdf(pageId);
    } finally {
      setExporting(false);
    }
  };

  const count = `${slides.length} ${slides.length === 1 ? "diapositiva" : "diapositivas"}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="@container flex h-10 shrink-0 items-center gap-1.5 border-b border-line px-2">
        <span className="hidden min-w-0 flex-1 truncate pl-1 text-[11px] text-muted tabular-nums @[230px]:block">{empty ? "" : count}</span>
        <button
          type="button"
          onClick={() => void pdf()}
          disabled={empty || exporting}
          data-tip={empty ? "Crea un frame para exportar" : exporting ? "Exportando la presentación…" : "Descargar la presentación en PDF"}
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-field px-2 text-[12px] font-medium text-fg transition-colors duration-150 hover:bg-panel-hi disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-field motion-reduce:transition-none"
        >
          <FileDown size={13} aria-hidden="true" />
          PDF
        </button>
        <PresentMenu pageId={pageId} empty={empty} />
      </div>
      {/* Mientras llega la lista, el hueco vacío: sin texto de «cargando» (es local y tarda milisegundos). */}
      <Suspense fallback={<div aria-busy="true" className="min-h-0 flex-1" />}>
        <SlidesPanelBody doc={doc} pageId={pageId} slides={slides} />
      </Suspense>
    </div>
  );
}
