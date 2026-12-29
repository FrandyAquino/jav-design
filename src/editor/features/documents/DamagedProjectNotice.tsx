import { History, TriangleAlert, X } from "lucide-react";
import { damagedNoticeText } from "../../../core/model/damagedProject.ts";
import { dismissDocNotice, useDocNotice } from "../../state/docNotice.ts";

/**
 * Aviso de proyecto dañado (#24), por encima de Inicio y del editor (fuera del editor inerte): uno solo, persistente
 * hasta que la persona lo cierra. La región `status` está siempre montada para que el lector lo anuncie una vez al
 * llegar; la tarjeta visible no es una región viva (no se lee dos veces) y nunca roba el foco.
 */
export function DamagedProjectNotice() {
  const notice = useDocNotice((s) => s.notice);
  const text = notice ? damagedNoticeText(notice) : null;
  const danger = notice?.kind === "unreadable";
  const Icon = danger ? TriangleAlert : History;
  return (
    <>
      <div role="status" aria-live="polite" className="sr-only">
        {text ? `${text.title}. ${text.body}` : ""}
      </div>
      {text && (
        <section
          aria-label="Aviso del proyecto"
          data-testid="damaged-project-notice"
          className={`fixed bottom-4 left-1/2 z-50 flex w-max max-w-[min(520px,calc(100%-24px))] -translate-x-1/2 animate-pop-in items-start gap-2.5 rounded-lg border bg-panel py-2.5 pr-1.5 pl-3 text-[12px] text-fg shadow-xl motion-reduce:animate-none ${danger ? "border-danger/40" : "border-line"}`}
        >
          <Icon size={14} aria-hidden className={`mt-0.5 shrink-0 ${danger ? "text-danger" : "text-muted"}`} />
          <div className="min-w-0 flex-1 py-0.5">
            <p className="font-semibold break-words">{text.title}</p>
            <p className="mt-0.5 break-words text-muted">{text.body}</p>
          </div>
          <button
            type="button"
            aria-label="Cerrar aviso"
            data-tip="Cerrar"
            onClick={dismissDocNotice}
            className="grid size-6 shrink-0 place-items-center rounded-md text-muted hover:bg-panel-hi hover:text-fg"
          >
            <X size={13} aria-hidden />
          </button>
        </section>
      )}
    </>
  );
}
