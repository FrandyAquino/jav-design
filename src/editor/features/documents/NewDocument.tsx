import { FilePlus2 } from "lucide-react";
import { lazy, Suspense, useEffect, useRef } from "react";
import { Popover } from "../../ui/Popover.tsx";

const NewDocumentForm = lazy(() => import("./NewDocumentForm.tsx"));

function LoadingTemplates() {
  const status = useRef<HTMLParagraphElement>(null);
  // Mientras llega el formulario, las teclas siguen perteneciendo al diálogo, no al canvas.
  useEffect(() => status.current?.focus(), []);
  return <p ref={status} role="status" tabIndex={-1} onKeyDown={e => { e.preventDefault(); e.stopPropagation(); }} className="w-[280px] p-3 text-xs text-muted">Cargando plantillas…</p>;
}

/** Botón «Nuevo documento» de la barra superior (`data-jav-new-document`: lo pulsa la paleta de comandos). */
export function NewDocumentButton() {
  return (
    <Popover
      align="left"
      role="dialog"
      label="Nuevo documento"
      trigger={() => (
        <button data-tip="Nuevo documento" aria-label="Nuevo documento" data-jav-new-document="" className="grid size-8 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none">
          <FilePlus2 size={14} />
        </button>
      )}
    >
      {(close) => <Suspense fallback={<LoadingTemplates />}><NewDocumentForm close={close} /></Suspense>}
    </Popover>
  );
}
