import * as Lucide from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { iconKey } from "../../../core/render/style.ts";
import { matchesQuery } from "../../../core/library/catalog.ts";
import { insertLibraryItem, setLibraryDrag } from "./insert.ts";
import { useEditor } from "../../state/store.ts";

const PAGE = 96;
const ICONS = Lucide as unknown as Record<string, LucideIcon | undefined>;

// La lista (40 KB) se carga una sola vez y se comparte entre montajes.
let cache: readonly string[] | null = null;

function loadIcons(): Promise<readonly string[]> {
  if (cache) return Promise.resolve(cache);
  return import("../../../core/render/lucideIcons.gen.ts").then((m) => (cache = m.LUCIDE_ICONS));
}

const Cell = memo(function Cell({
  name,
  tab,
  disabled,
  onFocusCell,
  onHoverCell,
}: {
  name: string;
  tab: boolean;
  disabled: boolean;
  onFocusCell: (name: string) => void;
  onHoverCell: (name: string | null) => void;
}) {
  const Icon = ICONS[iconKey(name)] ?? Lucide.CircleQuestionMark;
  const insert = () => {
    if (!disabled) insertLibraryItem({ kind: "icon", icon: name });
  };
  return (
    <button
      type="button"
      role="option"
      data-icon={name}
      aria-label={`Insertar icono ${name}`}
      aria-disabled={disabled || undefined}
      title={disabled ? "Sin conexión con Jav" : name}
      tabIndex={tab ? 0 : -1}
      draggable={!disabled}
      onFocus={() => onFocusCell(name)}
      onMouseEnter={() => onHoverCell(name)}
      onMouseLeave={() => onHoverCell(null)}
      onClick={insert}
      onKeyUp={(e) => {
        // Firefox dispara click en keyup con Espacio: ya insertamos en keydown.
        if (e.key === " ") e.preventDefault();
      }}
      onDragStart={(e) => {
        setLibraryDrag(e, { kind: "icon", icon: name });
        e.dataTransfer.setDragImage(e.currentTarget, 16, 16);
      }}
      className={`grid size-8 place-items-center rounded-md transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${
        "text-muted hover:bg-field hover:text-fg focus-visible:bg-panel-hi focus-visible:text-fg"
      } ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer active:bg-panel-hi"}`}
    >
      <Icon size={16} strokeWidth={1.75} aria-hidden />
    </button>
  );
});

export function IconGrid({ query, onCount }: { query: string; onCount: (n: number | null) => void }) {
  const disabled = useEditor((s) => !s.connected || !s.doc);
  const [list, setList] = useState<readonly string[] | null>(cache);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [limit, setLimit] = useState(PAGE);
  const [limitQuery, setLimitQuery] = useState(query);
  const [active, setActive] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);

  // Se reinicia la paginación al cambiar la búsqueda (derivado en render, sin efecto).
  if (limitQuery !== query) {
    setLimitQuery(query);
    setLimit(PAGE);
  }

  useEffect(() => {
    if (list) return;
    let alive = true;
    setFailed(false);
    loadIcons().then(
      (l) => alive && setList(l),
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, [list, attempt]);

  const results = useMemo(() => (list ? list.filter((n) => matchesQuery(n, query)) : null), [list, query]);

  useEffect(() => {
    onCount(results ? results.length : null);
  }, [results, onCount]);

  const visible = useMemo(() => (results ? results.slice(0, limit) : []), [results, limit]);
  const remaining = results ? results.length - visible.length : 0;
  // Parada de Tab: la última enfocada si sigue visible; si no, la primera.
  const tabName = active && visible.includes(active) ? active : visible[0];

  const onFocusCell = useCallback((name: string) => setActive(name), []);
  const onHoverCell = useCallback((name: string | null) => setHover(name), []);
  const hint = hover ?? (focused && active && visible.includes(active) ? active : null);

  const focusAt = (i: number) => {
    const name = visible[i];
    if (!name) return;
    setActive(name);
    gridRef.current?.querySelector<HTMLElement>(`[data-icon="${CSS.escape(name)}"]`)?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const cur = tabName ? visible.indexOf(tabName) : -1;
    if (cur < 0) return;
    const grid = gridRef.current;
    const cols = Math.max(
      1,
      grid ? getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length : 1,
    );
    let next = -1;
    switch (e.key) {
      case "ArrowRight": next = Math.min(visible.length - 1, cur + 1); break;
      case "ArrowLeft": next = Math.max(0, cur - 1); break;
      case "ArrowDown": next = cur + cols < visible.length ? cur + cols : cur; break;
      case "ArrowUp": next = cur - cols >= 0 ? cur - cols : cur; break;
      case "Home": next = 0; break;
      case "End": next = visible.length - 1; break;
      case "Enter":
      case " ":
        e.preventDefault();
        e.stopPropagation();
        if (!disabled) insertLibraryItem({ kind: "icon", icon: visible[cur] });
        return;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
    focusAt(next);
  };

  if (failed) {
    return (
      <div className="flex flex-col items-start gap-2 px-3 py-2" role="alert">
        <p className="text-[12px] text-muted">No se pudieron cargar los iconos.</p>
        <button
          type="button"
          onClick={() => setAttempt((a) => a + 1)}
          className="h-7 rounded-md bg-field px-2.5 text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi"
        >
          Reintentar
        </button>
      </div>
    );
  }
  if (!results) {
    return (
      <p className="px-3 py-2 text-[11px] text-muted" role="status">
        Cargando iconos…
      </p>
    );
  }
  if (results.length === 0) {
    return <p className="px-3 py-2 text-[11px] text-muted">Sin coincidencias</p>;
  }

  return (
    <div className="min-w-0">
      <div
        ref={gridRef}
        role="listbox"
        aria-label="Iconos"
        onKeyDown={onKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
        }}
        className="grid grid-cols-[repeat(auto-fill,minmax(32px,1fr))] justify-items-center gap-1 px-3"
      >
        {visible.map((name) => (
          <Cell
            key={name}
            name={name}
            tab={name === tabName}
            disabled={disabled}
            onFocusCell={onFocusCell}
            onHoverCell={onHoverCell}
          />
        ))}
      </div>
      <p aria-live="off" title={hint ?? undefined} className="h-6 truncate px-3 font-mono text-[11px] leading-6 text-muted">
        {hint}
      </p>
      {remaining > 0 && (
        <div className="px-3">
          <button
            type="button"
            onClick={() => setLimit((l) => l + PAGE)}
            className="h-7 w-full truncate rounded-md bg-field px-2.5 text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi"
          >
            Mostrar más ({remaining} restantes)
          </button>
        </div>
      )}
    </div>
  );
}
