import { Ruler, X } from "lucide-react";
import { useRef } from "react";
import { MAX_PAGE_GUIDES } from "../../../core/model/canvasGuides.ts";
import { activePage } from "../../lib/doc.ts";
import { useEditor } from "../../state/store.ts";
import { Popover } from "../../ui/Popover.tsx";
import { GuidePosition } from "./GuidePosition.tsx";
import { editGuide } from "./guideActions.ts";

/** Acceso desde la esquina de las reglas: también permite alcanzar guías fuera del viewport. */
export function PrecisionControls() {
  const docId = useEditor(state => state.docId);
  const page = useEditor(state => activePage(state));
  const connected = useEditor(state => state.connected);
  const escape = useRef<(() => boolean) | null>(null);
  const guides = page?.guides ?? [];
  const context = { docId, pageId: page?.id ?? "", base: guides };
  return <Popover role="dialog" label="Guías de la página" side="right" align="left"
    onEscape={() => escape.current?.() ?? false} className="w-[260px] max-w-[calc(100vw-24px)]"
    trigger={() => <button type="button" aria-label="Guías de la página" data-tip="Añadir o editar guías"
      className="grid size-5 place-items-center text-muted hover:bg-field hover:text-fg"><Ruler size={13} aria-hidden /></button>}>
    {() => <section key={`${docId}/${page?.id}`} aria-label="Editar guías" className="max-h-[min(440px,70vh)] overflow-y-auto p-3 text-[12px]">
      <p className="mb-2 font-medium">Guías de la página</p>
      <div className="mb-3 flex gap-2">{(["x", "y"] as const).map(axis => <button key={axis} type="button"
        disabled={!connected || !page || guides.length >= MAX_PAGE_GUIDES} className="min-h-8 rounded bg-field px-2 disabled:opacity-40"
        onClick={() => editGuide(context, { action: "add", axis })}>{axis === "x" ? "+ Vertical" : "+ Horizontal"}</button>)}</div>
      {!guides.length && <p className="text-muted">Sin guías en esta página</p>}
      {guides.map((guide, index) => <div key={index} className="mb-1 flex min-h-8 items-center gap-2">
        <span className="w-3 text-muted">{guide.axis.toUpperCase()}</span>
        <GuidePosition guide={guide} index={index} context={context} escape={escape} />
        <button type="button" aria-label={`Eliminar guía ${index + 1}`} disabled={!connected} className="grid size-7 place-items-center rounded text-muted hover:bg-field hover:text-fg"
          onClick={() => editGuide(context, { action: "remove", index })}><X size={13} aria-hidden /></button>
      </div>)}
      <p className="mt-2 text-[11px] text-muted">Posición en píxeles. Escape cancela el valor antes de cerrar.</p>
    </section>}
  </Popover>;
}
