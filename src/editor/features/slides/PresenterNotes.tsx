import { useState, type ReactNode } from "react";
import { AArrowDown, AArrowUp } from "lucide-react";
import { NOTES_EMPTY, NOTES_SIZE_KEY, NOTES_SIZE_MAX, NOTES_SIZE_MIN, parseNotesSize, stepNotesSize } from "./presenterViewModel.ts";

function readSize(): number {
  try {
    return parseNotesSize(localStorage.getItem(NOTES_SIZE_KEY));
  } catch {
    return parseNotesSize(null);
  }
}

function saveSize(size: number): void {
  try {
    localStorage.setItem(NOTES_SIZE_KEY, String(size));
  } catch {
    // Sin almacenamiento (modo privado, cuota): el tamaño vale para esta presentación.
  }
}

interface SizeButtonProps {
  label: string;
  blocked: string | null;
  onRun: () => void;
  children: ReactNode;
}

function SizeButton({ label, blocked, onRun, children }: SizeButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-disabled={blocked ? "true" : undefined}
      data-tip={blocked ? `${label} · ${blocked}` : undefined}
      onClick={() => {
        if (!blocked) onRun();
      }}
      className={`grid size-7 shrink-0 place-items-center rounded-md transition-colors duration-150 motion-reduce:transition-none ${
        blocked ? "cursor-not-allowed text-muted opacity-40" : "text-muted hover:bg-field hover:text-fg"
      }`}
    >
      {children}
    </button>
  );
}

/**
 * Notas del presentador (spec 036 · D3, S3): texto plano tal cual llega del documento, pintado como texto de React
 * (nunca HTML ni markdown) con los saltos de línea respetados. Scroll propio: notas largas no mueven la barra.
 */
export function PresenterNotes({ notes, className = "" }: { notes: string; className?: string }) {
  const [size, setSize] = useState(readSize);
  const change = (dir: 1 | -1) => {
    const next = stepNotesSize(size, dir);
    setSize(next);
    saveSize(next);
  };
  const empty = notes.trim() === "";

  return (
    <section aria-labelledby="presenter-notes-title" className={`flex min-h-0 min-w-0 flex-col ${className}`}>
      <header className="flex h-9 shrink-0 items-center gap-1 pr-2 pl-3">
        <h2 id="presenter-notes-title" className="min-w-0 flex-1 truncate text-[11px] font-semibold text-muted">
          Notas
        </h2>
        <SizeButton label="Reducir texto de las notas" blocked={size <= NOTES_SIZE_MIN ? "Tamaño mínimo" : null} onRun={() => change(-1)}>
          <AArrowDown size={14} aria-hidden />
        </SizeButton>
        <SizeButton label="Ampliar texto de las notas" blocked={size >= NOTES_SIZE_MAX ? "Tamaño máximo" : null} onRun={() => change(1)}>
          <AArrowUp size={14} aria-hidden />
        </SizeButton>
      </header>
      <div
        // Enfocable para que se pueda llegar a las notas con Tab; las flechas y Re Pág/Av Pág siguen siendo de la presentación.
        tabIndex={0}
        aria-label="Texto de las notas"
        data-jav-presenter-notes=""
        className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        {empty ? (
          <p className="text-[12px] leading-relaxed text-muted">{NOTES_EMPTY}</p>
        ) : (
          <p className="whitespace-pre-wrap break-words text-fg leading-relaxed" style={{ fontSize: size }}>
            {notes}
          </p>
        )}
      </div>
    </section>
  );
}
