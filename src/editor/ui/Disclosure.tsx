import { ChevronRight } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

/**
 * Sección plegable del chrome: un botón con `aria-expanded` y la región que controla. Sin `<details>` nativo
 * (su triángulo no es del sistema de diseño). Controlada si se pasa `open`; si no, guarda su propio estado.
 */
export function Disclosure({ label, children, open, onOpenChange, defaultOpen = false, hint }: {
  label: string;
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  defaultOpen?: boolean;
  /** Texto corto a la derecha de la etiqueta («3 tareas»). */
  hint?: string;
}) {
  const [own, setOwn] = useState(defaultOpen);
  const id = useId();
  const on = open ?? own;
  return (
    <div className="flex flex-col">
      <button
        type="button"
        aria-expanded={on}
        aria-controls={id}
        onClick={() => (onOpenChange ? onOpenChange(!on) : setOwn(!on))}
        className="flex h-7 min-w-0 items-center gap-1 self-stretch rounded-md px-1.5 text-left text-[12px] text-muted hover:bg-field hover:text-fg focus-visible:outline-offset-0"
      >
        <ChevronRight size={12} aria-hidden className={`shrink-0 transition-transform duration-150 motion-reduce:transition-none ${on ? "rotate-90" : ""}`} />
        <span className="min-w-0 truncate">{label}</span>
        {hint && <span className="ml-auto shrink-0 text-[11px] tabular-nums">{hint}</span>}
      </button>
      <div id={id} role="region" aria-label={label} hidden={!on} className="pt-1 pl-4">
        {on && children}
      </div>
    </div>
  );
}
