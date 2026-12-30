import { useRef, type KeyboardEvent } from "react";
import type { ComponentCategory } from "../../../core/library/componentDiscovery.ts";

export const ALL_CATEGORIES = "todas";

/** Filtro de una sola elección con foco itinerante: flechas, Inicio y Fin; el lector anuncia nombre y cantidad. */
export function CategoryFilter({ categories, total, value, onChange }: { categories: (ComponentCategory & { count: number })[]; total: number; value: string; onChange: (id: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const options = [{ id: ALL_CATEGORIES, name: "Todas", count: total }, ...categories];
  const at = Math.max(0, options.findIndex((o) => o.id === value));

  const move = (i: number) => {
    const next = options[(i + options.length) % options.length]!;
    onChange(next.id);
    ref.current?.querySelectorAll<HTMLElement>('[role="radio"]')[options.indexOf(next)]?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") move(at + 1);
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") move(at - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(options.length - 1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div ref={ref} role="radiogroup" aria-label="Categoría de componentes" className="flex flex-wrap gap-1 px-3">
      {options.map((o, i) => {
        const on = i === at;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={`${o.name}, ${o.count} ${o.count === 1 ? "componente" : "componentes"}`}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(o.id)}
            onKeyDown={onKeyDown}
            className={`flex h-6 items-center gap-1 rounded-md px-2 text-[11px] leading-[13px] transition-colors duration-150 motion-reduce:transition-none ${
              on ? "bg-[var(--shell-pressed)] font-medium text-[var(--shell-ink)] shadow-[inset_0_0_0_1px_var(--shell-border)]" : "text-[var(--shell-muted)] hover:bg-[var(--shell-active)] hover:text-[var(--shell-ink)]"
            }`}
          >
            {o.name}
            <span aria-hidden className={`tabular-nums ${on ? "text-[var(--shell-ink)]" : "text-[var(--shell-muted)]"}`}>{o.count}</span>
          </button>
        );
      })}
    </div>
  );
}
