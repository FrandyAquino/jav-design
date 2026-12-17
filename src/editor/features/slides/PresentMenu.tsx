import { ChevronDown, Play, Presentation, Route } from "lucide-react";
import { startPresentation } from "../../state/presentation.ts";
import { Popover } from "../../ui/Popover.tsx";
import { formatShortcut, isMac } from "../../ui/tooltipModel.ts";

const EMPTY_TIP = "Crea un frame para presentar";

interface Entry {
  label: string;
  icon: typeof Play;
  tip: string;
  keys?: string;
  start: (pageId: string) => void;
}

// `presenterView` abre la ventana del público: tiene que ocurrir síncrono dentro del clic (sin `await` antes).
const ENTRIES: Entry[] = [
  { label: "Presentar", icon: Play, tip: "A pantalla completa en esta ventana", keys: "Meta+Enter", start: (p) => startPresentation(p) },
  {
    label: "Con vista del presentador",
    icon: Presentation,
    tip: "Abre una ventana para el público; aquí ves notas, la siguiente y el tiempo",
    keys: "Meta+Alt+Enter",
    start: (p) => startPresentation(p, { presenterView: true }),
  },
  { label: "Tour por el lienzo", icon: Route, tip: "Viaja de frame en frame por el lienzo", start: (p) => startPresentation(p, { mode: "tour" }) },
];

/** Botón dividido «Presentar» (spec 036): la parte principal presenta como siempre; el chevron abre las otras formas. */
export function PresentMenu({ pageId, empty }: { pageId: string; empty: boolean }) {
  const mac = isMac();
  return (
    // Pen · «Present Split»: una pieza de marca de 34 px con la línea divisoria al 35 % de blanco.
    <div className="jav-btn-primary flex h-[34px] min-w-0 flex-1 rounded-[9px]">
      <button
        type="button"
        onClick={() => startPresentation(pageId)}
        disabled={empty}
        aria-keyshortcuts="Meta+Enter Control+Enter"
        data-tip={empty ? EMPTY_TIP : "Presentar desde la diapositiva seleccionada"}
        data-tip-key="⌘↵"
        className="flex min-w-0 flex-1 items-center justify-center gap-[7px] rounded-l-[9px] text-[13px] leading-4 font-semibold text-white transition-[filter] duration-150 hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none"
      >
        <Play size={13} aria-hidden="true" />
        Presentar
      </button>
      <Popover
        align="left"
        label="Formas de presentar"
        className="w-[248px] max-w-[calc(100vw-16px)]"
        trigger={() => (
          <button
            type="button"
            disabled={empty}
            aria-label="Más formas de presentar"
            data-tip={empty ? EMPTY_TIP : "Más formas de presentar"}
            className="relative grid h-[34px] w-8 place-items-center rounded-r-[9px] text-white transition-[filter] duration-150 before:absolute before:top-2 before:left-0 before:h-[18px] before:w-px before:bg-white/35 hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none"
          >
            <ChevronDown size={13} aria-hidden="true" />
          </button>
        )}
      >
        {(close) =>
          ENTRIES.map((entry) => (
            <button
              key={entry.label}
              type="button"
              role="menuitem"
              data-tip={entry.tip}
              data-tip-side="bottom"
              onClick={() => {
                close();
                entry.start(pageId);
              }}
              className="flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[12px] text-fg transition-colors duration-150 hover:bg-field focus-visible:outline-offset-[-2px] motion-reduce:transition-none"
            >
              <entry.icon size={14} className="shrink-0 text-muted-hi" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{entry.label}</span>
              {entry.keys && <span className="shrink-0 text-[11px] tabular-nums text-muted">{formatShortcut(entry.keys, mac)}</span>}
            </button>
          ))
        }
      </Popover>
    </div>
  );
}
