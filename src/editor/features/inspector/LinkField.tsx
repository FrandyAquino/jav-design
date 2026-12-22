import { Link, Link2Off } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { hrefError } from "./textSectionModel.ts";

/**
 * Campo «Enlace» de textos y frames (A.9). Un enlace inválido no se envía: el campo queda con anillo de
 * peligro y el motivo debajo hasta que cambie. Vacío = quitar el enlace.
 */
export function LinkField({ value, onCommit }: { value: string | undefined; onCommit: (href: string | null) => void }) {
  const saved = value ?? "";
  const [draft, setDraft] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  useEffect(() => {
    setDraft(saved);
    setError(null);
  }, [saved]);

  const commit = () => {
    const next = draft.trim();
    if (next === saved) return setError(null);
    const problem = hrefError(next);
    setError(problem);
    if (!problem) onCommit(next || null);
  };

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 items-center gap-1">
        <label className="flex min-w-0 flex-1 items-center gap-1.5">
          <span className="min-w-4 shrink-0 text-[11px] text-muted">Enlace</span>
          <span className="relative flex min-w-0 flex-1 items-center">
            <Link size={12} aria-hidden className="pointer-events-none absolute left-2 text-muted" />
            <input
              value={draft}
              placeholder="https://… o #seccion"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              onChange={(e) => {
                setDraft(e.target.value);
                if (error) setError(null);
              }}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") {
                  setDraft(saved);
                  setError(null);
                  const el = e.currentTarget;
                  requestAnimationFrame(() => el.blur());
                }
              }}
              className={`h-7 w-full min-w-0 rounded-md border border-transparent bg-field pr-2 pl-6 text-[12px] text-fg outline-none transition-colors duration-150 hover:border-line focus-visible:border-focus motion-reduce:transition-none ${
                error ? "ring-2 ring-danger/60" : ""
              }`}
            />
          </span>
        </label>
        {saved && (
          <button
            type="button"
            aria-label="Quitar enlace"
            data-tip="Quitar enlace"
            onClick={() => onCommit(null)}
            className="grid size-6 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-panel-hi hover:text-fg motion-reduce:transition-none"
          >
            <Link2Off size={12} aria-hidden />
          </button>
        )}
      </div>
      {error ? (
        <p id={errorId} role="alert" className="text-[11px] leading-snug text-danger">
          {error}
        </p>
      ) : (
        saved && <p className="text-[11px] leading-snug text-muted">El enlace se usa al exportar; en el canvas no navega.</p>
      )}
    </div>
  );
}
