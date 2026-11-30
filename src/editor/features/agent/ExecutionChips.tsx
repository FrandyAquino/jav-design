import { useRef, type KeyboardEvent } from "react";

export interface ChipOption<T extends string | number> {
  value: T;
  label: string;
  /** Nombre accesible si el texto visible no basta («Ninguna variación»). */
  name?: string;
  /** Motivo por el que no se puede elegir: `aria-disabled` (sigue enfocable y con tooltip) y el clic no hace nada. */
  blocked?: string | null;
}

const CHIP =
  "grid h-7 min-w-0 flex-1 place-items-center rounded-md px-1 text-[12px] tabular-nums text-muted transition-colors duration-150 hover:text-fg focus-visible:outline-offset-[-2px] aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:text-muted motion-reduce:transition-none";
const CHIP_ON = "bg-accent/15 font-medium text-accent-soft hover:text-accent-soft";

/**
 * Fila de opciones cortas (1·2·3·4·5·6, No·1·2…): un `radiogroup` con una sola parada de Tab y flechas que eligen
 * (patrón de radio). Las opciones bloqueadas no se eligen pero se leen (tooltip con el motivo); las flechas las saltan.
 */
export function Chips<T extends string | number>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: readonly ChipOption<T>[];
  onChange: (value: T) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const tab = options.some((o) => o.value === value) ? value : options[0]?.value;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step && e.key !== "Home" && e.key !== "End") return;
    const free = options.filter((o) => !o.blocked || o.value === value);
    if (!free.length) return;
    e.preventDefault();
    e.stopPropagation();
    const at = free.findIndex((o) => o.value === value);
    const next = e.key === "Home" ? free[0]! : e.key === "End" ? free.at(-1)! : free[(at + step + free.length) % free.length]!;
    onChange(next.value);
    // El foco sigue a la opción elegida (el botón nuevo ya existe: solo cambia aria-checked).
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-chip="${String(next.value)}"]`)?.focus());
  };

  return (
    <div ref={root} role="radiogroup" aria-label={label} onKeyDown={onKeyDown} className="flex gap-0.5 rounded-lg bg-field p-0.5">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={on}
            aria-disabled={o.blocked ? true : undefined}
            aria-label={o.name}
            data-chip={String(o.value)}
            data-tip={o.blocked ?? undefined}
            tabIndex={o.value === tab ? 0 : -1}
            onClick={() => !o.blocked && onChange(o.value)}
            className={`${CHIP} ${on ? CHIP_ON : ""}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
