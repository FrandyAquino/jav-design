import { CornerUpLeft, X } from "lucide-react";
import { returnToInstance } from "../../state/actions.ts";
import { setComponentReturn, useComponentReturn } from "../../state/componentReturn.ts";
import { useEditor } from "../../state/store.ts";
import { locate } from "../../../core/model/tree.ts";

/** Tras «Ir al componente principal»: un clic devuelve a la instancia de origen, revalidada al pulsar. */
export function ReturnToInstance() {
  const back = useComponentReturn();
  const docId = useEditor((s) => s.docId);
  const name = useEditor((s) => (back && s.doc ? (locate(s.doc, back.instanceId)?.node.name ?? null) : null));
  if (!back || back.docId !== docId) return null;
  return (
    <div role="region" aria-label="Volver a la instancia" className="absolute bottom-16 left-1/2 z-30 flex -translate-x-1/2 items-center gap-0.5 rounded-lg border border-line bg-panel p-0.5 text-[12px] text-fg shadow-xl">
      <button type="button" onClick={returnToInstance} className="flex h-7 items-center gap-1.5 rounded-md px-2 hover:bg-panel-hi">
        <CornerUpLeft size={13} aria-hidden />
        <span className="max-w-[260px] truncate">Volver a la instancia{name ? ` «${name}»` : ""}</span>
      </button>
      <button type="button" aria-label="Descartar vuelta a la instancia" data-tip="Descartar" onClick={() => setComponentReturn(null)} className="grid size-7 place-items-center rounded-md text-muted hover:bg-panel-hi hover:text-fg">
        <X size={13} aria-hidden />
      </button>
    </div>
  );
}
