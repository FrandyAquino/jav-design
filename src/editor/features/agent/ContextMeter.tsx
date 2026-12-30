import type { ReactNode } from "react";
import type { ChatThread } from "../../../core/agents/chat.ts";
import { Popover } from "../../ui/Popover.tsx";
import { TONE_TEXT, meterView, type MeterView } from "./contextMeterModel.ts";

const RING_R = 7;
const RING_C = 2 * Math.PI * RING_R;

/** Anillo de 16 px: pista `stroke-line` y valor con el color del tono (`currentColor`). No anima su valor. */
function Ring({ fraction }: { fraction: number }) {
  return (
    <svg width={16} height={16} viewBox="0 0 16 16" aria-hidden className="shrink-0 -rotate-90">
      <circle cx={8} cy={8} r={RING_R} fill="none" strokeWidth={2} className="stroke-line" />
      {fraction > 0 && (
        <circle cx={8} cy={8} r={RING_R} fill="none" strokeWidth={2} strokeLinecap="round" stroke="currentColor" strokeDasharray={`${fraction * RING_C} ${RING_C}`} />
      )}
    </svg>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[11px] text-muted">{label}</span>
      {children}
    </div>
  );
}

const Approx = () => <span className="ml-1 text-[11px] text-muted">aprox.</span>;

function Details({ view, onNewConversation, close }: { view: MeterView; onNewConversation: () => void; close: () => void }) {
  const tone = TONE_TEXT[view.tone];
  return (
    <div className="flex flex-col gap-2.5 text-[12px] text-fg">
      <p className="text-[12px] font-medium text-fg">Uso de la conversación</p>
      {view.contextLine && (
        <Row label="Contexto">
          <span className="tabular-nums">
            {view.contextLine}
            {view.contextApprox && <Approx />}
          </span>
          {view.pct !== null && (
            <span className={`mt-1 block h-1.5 overflow-hidden rounded-full bg-field ${tone}`}>
              <span className="block h-full rounded-full bg-current" style={{ width: `${view.ring * 100}%` }} />
            </span>
          )}
        </Row>
      )}
      {view.warning && (
        <div className={`flex flex-col items-start gap-2 text-[11.5px] leading-relaxed ${tone}`}>
          <p>{view.warning}</p>
          <button
            onClick={() => {
              close();
              onNewConversation();
            }}
            className="h-7 rounded-md bg-panel-hi px-2.5 text-[11.5px] font-medium text-fg transition-colors duration-150 hover:bg-field motion-reduce:transition-none"
          >
            Nueva conversación
          </button>
        </div>
      )}
      <Row label="Tokens">
        <span className="tabular-nums">{view.totalLine}</span>
        <span className="text-[11px] text-muted tabular-nums">{view.breakdown}</span>
      </Row>
      <Row label={view.costLabel}>
        <span className="tabular-nums">
          {view.costValue}
          {view.costApprox && <Approx />}
        </span>
      </Row>
      <p className="text-[11px] leading-relaxed text-muted">{view.note}</p>
    </div>
  );
}

/**
 * Medidor de uso de la conversación (spec 022 · D2) para la cabecera del chat. No pinta nada si el hilo no tiene
 * datos de uso. Necesita un ancestro `@container` (la raíz de `AgentChat`, ancho del panel): por debajo de 300 px
 * solo queda el anillo, así el panel por defecto (340, con 314 útiles) enseña «anillo + 38 %» y a 320 px la cabecera no se desborda. `onNewConversation`: lo mismo que el botón «Nueva conversación» de la cabecera.
 */
export function ContextMeter({ thread, onNewConversation }: { thread: ChatThread; onNewConversation: () => void }) {
  const view = meterView(thread);
  if (!view) return null;
  const tone = TONE_TEXT[view.tone];
  return (
    <Popover
      role="dialog"
      label="Uso de la conversación"
      side="bottom"
      align="right"
      className="w-[260px] p-3!"
      trigger={(open) => (
        <button
          aria-label={view.ariaLabel}
          data-tip={open ? undefined : view.ariaLabel}
          data-tip-side="bottom"
          className={`flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-1.5 text-[11px] tabular-nums transition-colors duration-150 hover:bg-field motion-reduce:transition-none ${tone} ${view.tone === "ok" ? "hover:text-fg" : ""} ${open ? "bg-field" : ""}`}
        >
          <Ring fraction={view.ring} />
          {view.short && <span className="@max-[300px]:hidden">{view.short}</span>}
        </button>
      )}
    >
      {(close) => <Details view={view} onNewConversation={onNewConversation} close={close} />}
    </Popover>
  );
}
