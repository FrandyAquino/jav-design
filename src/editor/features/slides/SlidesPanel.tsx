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

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {/* Pen ha4WG · «Present Row»: Presentar (con sus otras formas) y PDF. El recuento vive en «Orden de la presentación». */}
      <div className="flex h-[34px] shrink-0 items-center gap-2">
        <PresentMenu pageId={pageId} empty={empty} />
        <button
          type="button"
          onClick={() => void pdf()}
          disabled={empty || exporting}
          data-tip={empty ? "Crea un frame para exportar" : exporting ? "Exportando la presentación…" : "Descargar la presentación en PDF"}
          className="jav-btn h-[34px]"
        >
          <FileDown size={13} aria-hidden="true" />
          PDF
        </button>
      </div>
      {/* Mientras llega la lista, el hueco vacío: sin texto de «cargando» (es local y tarda milisegundos). */}
      <Suspense fallback={<div aria-busy="true" className="min-h-0 flex-1" />}>
        <SlidesPanelBody doc={doc} pageId={pageId} slides={slides} />
      </Suspense>
    </div>
  );
}
