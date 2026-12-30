import { Search, SlidersHorizontal, X } from "lucide-react";
import { useId, useRef } from "react";
import { SelectInput } from "../../ui/fields.tsx";
import { LAYER_KIND_OPTIONS, LAYER_STATE_OPTIONS, layerFilterStatus, type LayerFilterResult } from "./layerFilter.ts";
import { FILTERED_DND_TIP } from "./LayerRow.tsx";
import { resetLayerQuery, setLayerQuery, useLayerQuery } from "./layerTreeState.ts";

/**
 * En «Buscar capas», Esc borra el texto, Enter / ⇧Enter recorren las coincidencias en el lienzo y ↓ enfoca la primera coincidencia cuando hay un filtro.
 * El contador va en una región `status` para que el lector anuncie cuántas coinciden.
 */
export function LayerSearch({ treeId, result, onLeaveDown, onStep }: { treeId: string; result: LayerFilterResult | null; onLeaveDown: () => void; onStep: (dir: 1 | -1) => void }) {
  const query = useLayerQuery((s) => s.query);
  const filtersOpen = useLayerQuery((s) => s.filtersOpen);
  const input = useRef<HTMLInputElement>(null);
  const filtersId = useId();
  const statusId = useId();
  const filtering = query.kind !== "any" || query.state !== "any";

  return (
    <div className="shrink-0 pb-3">
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search size={14} aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[var(--shell-muted)]" />
          <input
            ref={input}
            type="search"
            value={query.text}
            aria-label="Buscar capas"
            aria-controls={treeId}
            aria-describedby={result ? statusId : undefined}
            placeholder="Buscar capas"
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setLayerQuery({ text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                // Esc con texto lo borra; vacío deja que el foco vuelva al canvas como siempre.
                if (!query.text) return;
                e.preventDefault();
                e.stopPropagation();
                setLayerQuery({ text: "" });
              } else if (e.key === "Enter" && result?.matchCount && !e.nativeEvent.isComposing) {
                e.preventDefault();
                onStep(e.shiftKey ? -1 : 1);
              } else if (e.key === "ArrowDown" && result?.matchCount !== 0) {
                e.preventDefault();
                onLeaveDown();
              }
            }}
            className="h-9 w-full min-w-0 rounded-[10px] border border-transparent bg-[var(--shell-ground)] pr-8 pl-8 text-[16px] text-[var(--shell-ink)] shadow-[inset_2px_2px_4px_var(--shell-sh),inset_-2px_-2px_4px_var(--shell-hi)] outline-none transition-colors duration-150 placeholder:text-[var(--shell-faint)] focus-visible:border-focus motion-reduce:transition-none [&::-webkit-search-cancel-button]:hidden"
          />
          {query.text && (
            <button
              type="button"
              aria-label="Borrar búsqueda"
              data-tip="Borrar búsqueda · Esc"
              onClick={() => {
                setLayerQuery({ text: "" });
                input.current?.focus();
              }}
              className="absolute top-1/2 right-1.5 grid size-6 -translate-y-1/2 place-items-center rounded-md text-[var(--shell-muted)] hover:bg-[var(--shell-active)] hover:text-[var(--shell-ink)]"
            >
              <X size={12} />
            </button>
          )}
        </div>
        <button
          type="button"
          aria-label="Filtros de capas"
          aria-expanded={filtersOpen}
          aria-controls={filtersId}
          data-tip={filtering ? "Filtros de capas (activos)" : "Filtros de capas"}
          onClick={() => useLayerQuery.setState({ filtersOpen: !filtersOpen })}
          className={`jav-raised relative grid size-9 shrink-0 place-items-center rounded-[9px] ${filtersOpen ? "shadow-[inset_2px_2px_4px_var(--shell-sh),inset_-2px_-2px_4px_var(--shell-hi)]" : ""}`}
        >
          <SlidersHorizontal size={15} aria-hidden />
          {filtering && <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-accent" />}
        </button>
      </div>
      {filtersOpen && (
        <div id={filtersId} role="group" aria-label="Filtros de capas" className="mt-1.5 grid grid-cols-2 gap-1">
          <SelectInput label="Tipo" value={query.kind} options={LAYER_KIND_OPTIONS} onChange={(kind) => setLayerQuery({ kind })} muted={query.kind === "any"} />
          <SelectInput label="Estado" value={query.state} options={LAYER_STATE_OPTIONS} onChange={(state) => setLayerQuery({ state })} muted={query.state === "any"} />
        </div>
      )}
      {/* La región existe siempre para que el lector anuncie los cambios del contador; «Limpiar» va fuera de ella. */}
      <div className={`flex items-center gap-2 text-[11px] text-muted ${result ? "mt-1.5" : ""}`}>
        <span id={statusId} role="status" data-tip={result ? FILTERED_DND_TIP : undefined} className={result ? "min-w-0 flex-1 truncate tabular-nums" : "sr-only"}>
          {result ? layerFilterStatus(result) : ""}
        </span>
        {result && (
          <button
            type="button"
            onClick={() => {
              resetLayerQuery();
              input.current?.focus();
            }}
            className="h-5 shrink-0 rounded px-1.5 font-medium text-accent-soft hover:bg-field hover:text-fg"
          >
            Limpiar
          </button>
        )}
      </div>
    </div>
  );
}
