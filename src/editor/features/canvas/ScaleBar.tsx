import { useState, type KeyboardEvent } from "react";
import { isLocked } from "../../lib/doc.ts";
import { scaleSelection } from "../../state/scaleActions.ts";
import { useEditor } from "../../state/store.ts";
import { Field } from "../../ui/fields.tsx";
import { formatScale, parseScale, stepScale } from "./scaleInput.ts";

const RESET = formatScale(1);

/**
 * Barra del campo «Escala» (spec 014 · D7): visible con la herramienta Escala, arriba y centrada en el
 * canvas (no encima de la barra de herramientas: ahí salen los avisos, `bottom-16`, y el de «Escalado al…»
 * la taparía justo después de aplicar). Enter escala la selección desde la esquina superior izquierda.
 */
export function ScaleBar() {
  // Booleano: selector estable.
  const enabled = useEditor((s) => !!s.doc && s.selection.some((id) => !id.includes("/") && !isLocked(s.doc!, id)));
  const [draft, setDraft] = useState(RESET);
  // Sin conexión, App pinta una banda de 32 px arriba del canvas (`top-0 h-8`): la barra baja para no quedar debajo.
  const offline = useEditor((s) => !s.connected && !!s.doc);

  const apply = () => {
    const f = parseScale(draft);
    setDraft(RESET);
    if (f !== null && f !== 1) scaleSelection(f);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      apply();
    } else if (e.key === "Escape") {
      setDraft(RESET);
      e.currentTarget.blur();
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      // Solo ajusta el texto: no aplica hasta Enter.
      e.preventDefault();
      const step = (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 10 : 1);
      setDraft(formatScale(stepScale(parseScale(draft) ?? 1, step)));
    }
  };

  return (
    <div className={`pointer-events-none absolute inset-x-0 flex justify-center px-4 ${offline ? "top-11" : "top-3"}`}>
      <div
        data-jav-ignore=""
        role="group"
        aria-label="Escala"
        className="pointer-events-auto flex min-w-0 animate-fade-in items-center gap-2 rounded-lg border border-line bg-panel/95 p-1 pl-2 shadow-2xl shadow-black/40 backdrop-blur motion-reduce:animate-none"
      >
        <Field label="Escala" title="Porcentaje desde la esquina superior izquierda. Enter aplica">
          <input
            inputMode="decimal"
            disabled={!enabled}
            value={enabled ? draft : RESET}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={() => setDraft(RESET)}
            className="h-7 w-[72px] shrink-0 rounded-md border border-transparent bg-field px-2 text-right text-[12px] text-fg tabular-nums outline-none transition-colors duration-150 hover:border-line focus-visible:border-focus disabled:cursor-not-allowed disabled:text-muted disabled:hover:border-transparent motion-reduce:transition-none"
          />
        </Field>
        {!enabled && (
          <span className="min-w-0 truncate pr-1.5 text-[11px] text-muted" data-tip="Selecciona capas para escalar">
            Selecciona capas para escalar
          </span>
        )}
      </div>
    </div>
  );
}
