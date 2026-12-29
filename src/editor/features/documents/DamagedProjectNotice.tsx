import { History, TriangleAlert, X } from "lucide-react";
import { damagedNoticeKey, damagedNoticeText } from "../../../core/model/damagedProject.ts";
import { dismissDocNotice, useDocNotice } from "../../state/docNotice.ts";

/**
 * Región viva de los avisos de proyecto dañado (#24), montada una sola vez en la raíz de la app (fuera del editor
 * inerte). Cada aviso es un párrafo propio: al llegar uno nuevo solo se anuncia ese, y cambiar entre Inicio y el
 * editor no vuelve a leer nada porque esta región no se desmonta.
 */
export function DamagedProjectAnnouncer() {
  const notices = useDocNotice((s) => s.notices);
  return (
    <div role="status" aria-live="polite" className="sr-only">
      {notices.map((n) => {
        const text = damagedNoticeText(n);
        return <p key={damagedNoticeKey(n)}>{`${text.title}. ${text.body}`}</p>;
      })}
    </div>
  );
}

/**
 * Tarjetas visibles (no son región viva: no se leen dos veces; nunca roban el foco). Van en el flujo, nunca encima:
 * en el editor, entre la barra superior y el lienzo; en Inicio, bajo el encabezado, donde ya van sus avisos. Solo se
 * monta en uno de los dos sitios a la vez.
 */
export function DamagedProjectNotices() {
  const notices = useDocNotice((s) => s.notices);
  if (!notices.length) return null;
  const cards = notices.map((n) => {
    const key = damagedNoticeKey(n);
    const text = damagedNoticeText(n);
    const danger = n.kind === "unreadable";
    const Icon = danger ? TriangleAlert : History;
    return (
      <section
        key={key}
        aria-label="Aviso del proyecto"
        data-testid="damaged-project-notice"
        className={`flex w-full max-w-[560px] items-start gap-2.5 rounded-lg border bg-panel py-2.5 pr-1.5 pl-3 text-[12px] text-fg shadow-xl animate-pop-in motion-reduce:animate-none ${danger ? "border-danger/40" : "border-line"}`}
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
          onClick={() => dismissDocNotice(key)}
          className="grid size-6 shrink-0 place-items-center rounded-md text-muted hover:bg-panel-hi hover:text-fg"
        >
          <X size={13} aria-hidden />
        </button>
      </section>
    );
  });
  return <>{cards}</>;
}
