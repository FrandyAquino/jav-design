import { useEffect, useId, useLayoutEffect, useRef } from "react";
import { PAGE_PARTIAL_REASONS } from "../../../core/web/pageCoverage.ts";
import { decideCapturePage, setCaptureField, takeCapture, type CaptureState } from "../../state/capture.ts";
import { Button } from "../../ui/arc/button/button.tsx";
import { CANCEL_LABEL } from "./captureBarModel.ts";

type PageState = Pick<CaptureState, "pageProposal" | "phase" | "prepareOffscreen" | "region">;

/** Segundos que quedan para decidir, en «m:ss». */
export const decisionClock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/**
 * Importar página entera: el interruptor de preparación y, si el servidor devuelve una página disponible solo en parte,
 * la propuesta con sus paneles. La propuesta reemplaza al botón «Capturar», que tenía el foco: al montarse lo recibe
 * ella (`tabIndex -1`, nombre y estado se leen al enfocarla) y al desmontarse con el foco dentro avisa con
 * `onFocusLost` para que la barra lo devuelva a un control vivo (nunca a `body`).
 */
export function CaptureFullPage({ state, now, blocker, embedded = false, onFocusLost }: { state: PageState; now: number; blocker: string | null; embedded?: boolean; onFocusLost?: () => void }) {
  const proposal = state.pageProposal;
  // En el panel integrado, región y preparación viven en «Opciones de captura»: solo queda la propuesta.
  if (!proposal && embedded) return null;
  if (!proposal) return (
    <div data-capture-page="" className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 py-1.5 text-xs">
      {state.region !== "page" && (
        <Button type="button" size="sm" variant="secondary" disabled={!!blocker} data-tip={blocker ?? undefined} onClick={() => takeCapture("page")}>
          Importar página entera
        </Button>
      )}
      <label className="flex items-center gap-1.5 text-muted" data-tip="Recorre la página para cargar contenido diferido.">
        <input type="checkbox" checked={state.prepareOffscreen} disabled={state.phase !== "idle"} onChange={event => setCaptureField({ prepareOffscreen: event.currentTarget.checked })} />
        Preparar contenido fuera de pantalla
      </label>
    </div>
  );
  return <Proposal proposal={proposal} now={now} onFocusLost={onFocusLost} />;
}

/** La propuesta de página parcial, también para «Capas» del frame web (allí no hay barra de captura). */
export function CapturePageProposal(props: { proposal: NonNullable<PageState["pageProposal"]>; now: number; onFocusLost?: () => void }) {
  return <Proposal {...props} />;
}

function Proposal({ proposal, now, onFocusLost }: { proposal: NonNullable<PageState["pageProposal"]>; now: number; onFocusLost?: () => void }) {
  const { coverage } = proposal;
  const section = useRef<HTMLElement>(null);
  const detail = useId();
  const seconds = Math.max(0, Math.ceil((proposal.deadline - now) / 1000));
  const lost = useRef(onFocusLost);
  lost.current = onFocusLost;

  // El botón «Capturar» desaparece al llegar la propuesta: el foco pasa a ella (una vez por propuesta).
  useEffect(() => {
    section.current?.focus({ preventScroll: true });
  }, [proposal.id]);
  // Al desmontarse (decidir, Esc, caducar, destino nuevo) con el foco dentro, la barra lo recoge; si estaba fuera, no se toca.
  useLayoutEffect(() => () => {
    const el = section.current;
    if (el && document.activeElement && el.contains(document.activeElement)) lost.current?.();
  }, []);

  return (
    <section
      ref={section}
      tabIndex={-1}
      role="group"
      data-capture-proposal=""
      aria-labelledby={`${detail}-title`}
      aria-describedby={detail}
      className="space-y-2 px-2.5 py-2 text-xs outline-none"
    >
      <p id={`${detail}-title`} className="font-medium">Página disponible en parte</p>
      <div id={detail} role="status">
        <p>{coverage.reasons.map(reason => PAGE_PARTIAL_REASONS[reason]).join(" ")}</p>
        {coverage.end > coverage.start && <p>Intervalo {coverage.start}–{coverage.end} de {coverage.extent} px CSS.</p>}
        {coverage.steps > 0 && <p>{coverage.steps} pasos de preparación.</p>}
        {coverage.pendingImages > 0 && <p>Imágenes pendientes {coverage.pendingImages}.</p>}
        {coverage.missingImages > 0 && <p>Imágenes faltantes {coverage.missingImages}.</p>}
      </div>
      <p>{decisionClock(seconds)} para decidir. Esc cancela.</p>
      <div className="flex flex-wrap gap-1.5">
        {coverage.panes.map((pane, i) => (
          <Button key={i} type="button" variant="secondary" size="sm" disabled={!seconds} onClick={() => takeCapture("page", i)}>
            Panel {i + 1} · {pane.w}×{pane.h} · {pane.extent} px
          </Button>
        ))}
        <Button type="button" variant="primary" size="sm" disabled={!seconds} onClick={() => decideCapturePage(true)}>Importar contenido disponible</Button>
        <Button type="button" variant="secondary" size="sm" onClick={() => decideCapturePage(false)}>{CANCEL_LABEL}</Button>
      </div>
    </section>
  );
}
