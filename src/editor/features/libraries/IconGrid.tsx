import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { iconCatalogIfLoaded, ICON_SETS, loadIconCatalog, type IconCatalog, type IconSetId } from "../../../core/render/iconSets.ts";
import { matchesQuery } from "../../../core/library/catalogLayout.ts";
import { useCanvasIcon } from "../../lib/canvasIcons.ts";
import { IconGlyph } from "../../ui/IconGlyph.tsx";
import { Segmented } from "../../ui/fields.tsx";
import { insertLibraryItem, setLibraryDrag, type LibraryItem } from "./insert.ts";
import { useEditor } from "../../state/store.ts";
import {
  cellLabel,
  hintText,
  ICON_SET_OPTIONS,
  noMatchesText,
  otherMatches,
  readIconSet,
  saveIconSet,
  seeInText,
  totalMatches,
  type IconCounts,
} from "./iconPicker.ts";

const PAGE = 96;

const itemOf = (set: IconSetId, icon: string): LibraryItem => (set === "lucide" ? { kind: "icon", icon } : { kind: "icon", icon, iconSet: set });

const Cell = memo(function Cell({
  name,
  set,
  tab,
  disabled,
  onFocusCell,
  onHoverCell,
}: {
  name: string;
  set: IconSetId;
  tab: boolean;
  disabled: boolean;
  onFocusCell: (name: string) => void;
  onHoverCell: (name: string | null) => void;
}) {
  // Mismo glifo que el canvas (trazo 2 en Lucide): lo que se ve es lo que se inserta. Los fragmentos se piden al pintar.
  const glyph = useCanvasIcon(set, name);
  const insert = () => {
    if (!disabled) void insertLibraryItem(itemOf(set, name));
  };
  return (
    <button
      type="button"
      role="option"
      data-icon={name}
      aria-label={cellLabel(name, set)}
      aria-disabled={disabled || undefined}
      aria-busy={glyph ? undefined : true}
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
        setLibraryDrag(e, itemOf(set, name));
        e.dataTransfer.setDragImage(e.currentTarget, 16, 16);
      }}
      className={`grid size-8 place-items-center rounded-md transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent motion-reduce:transition-none ${
        "text-muted hover:bg-field hover:text-fg focus-visible:bg-panel-hi focus-visible:text-fg"
      } ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer active:bg-panel-hi"}`}
    >
      {glyph && <IconGlyph glyph={glyph} size={16} />}
    </button>
  );
});

const initialCatalogs = (): Record<IconSetId, IconCatalog | null> => ({
  lucide: iconCatalogIfLoaded("lucide"),
  material: iconCatalogIfLoaded("material"),
  phosphor: iconCatalogIfLoaded("phosphor"),
});

/**
 * Rejilla de iconos de Librerías (spec 033 · D10): segmentado de familia (recordado), búsqueda en la activa y, sin
 * coincidencias, las otras familias que sí tienen. `onCount(activa, todas)`: lo que cuenta la sección y lo que
 * decide el «nada coincide» del panel (null = aún no se sabe).
 */
export function IconGrid({ query, onCount }: { query: string; onCount: (active: number | null, total: number | null) => void }) {
  const disabled = useEditor((s) => !s.connected || !s.doc);
  const [set, setSet] = useState<IconSetId>(readIconSet);
  const [catalogs, setCatalogs] = useState(initialCatalogs);
  const [failed, setFailed] = useState<Partial<Record<IconSetId, boolean>>>({});
  const [attempt, setAttempt] = useState(0);
  const [limit, setLimit] = useState(PAGE);
  const [limitKey, setLimitKey] = useState(`${set}\n${query}`);
  const [active, setActive] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);

  // Se reinicia la paginación al cambiar la búsqueda o la familia (derivado en render, sin efecto).
  if (limitKey !== `${set}\n${query}`) {
    setLimitKey(`${set}\n${query}`);
    setLimit(PAGE);
  }

  // La activa siempre; con búsqueda, también las demás (para ofrecer cambiar y para el «nada» del panel).
  const wanted = useMemo(() => (query ? ICON_SETS : [set]), [query, set]);
  useEffect(() => {
    let alive = true;
    for (const s of wanted) {
      if (catalogs[s] || failed[s]) continue;
      loadIconCatalog(s).then(
        (c) => alive && setCatalogs((prev) => (prev[s] ? prev : { ...prev, [s]: c })),
        () => alive && setFailed((prev) => ({ ...prev, [s]: true })),
      );
    }
    return () => {
      alive = false;
    };
  }, [wanted, catalogs, failed, attempt]);

  const counts = useMemo<IconCounts>(() => {
    const out: IconCounts = {};
    for (const s of ICON_SETS) {
      const c = catalogs[s];
      out[s] = c ? (query ? c.names.reduce((n, name) => n + (matchesQuery(name, query) ? 1 : 0), 0) : c.names.length) : failed[s] ? 0 : null;
    }
    return out;
  }, [catalogs, failed, query]);

  const catalog = catalogs[set];
  const results = useMemo(() => (catalog ? (query ? catalog.names.filter((n) => matchesQuery(n, query)) : catalog.names) : null), [catalog, query]);
  const total = query ? totalMatches(counts) : (results?.length ?? null);

  useEffect(() => {
    onCount(results ? results.length : null, total);
  }, [results, total, onCount]);

  const visible = useMemo(() => (results ? results.slice(0, limit) : []), [results, limit]);
  const remaining = results ? results.length - visible.length : 0;
  // Parada de Tab: la última enfocada si sigue visible; si no, la primera.
  const tabName = active && visible.includes(active) ? active : visible[0];

  const onFocusCell = useCallback((name: string) => setActive(name), []);
  const onHoverCell = useCallback((name: string | null) => setHover(name), []);
  const hintName = hover ?? (focused && active && visible.includes(active) ? active : null);

  const chooseSet = (next: IconSetId) => {
    setSet(next);
    saveIconSet(next);
    setActive(null);
    setHover(null);
  };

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
        if (!disabled) void insertLibraryItem(itemOf(set, visible[cur]));
        return;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
    focusAt(next);
  };

  const others = otherMatches(counts, set);

  let body: React.ReactNode;
  if (failed[set]) {
    body = (
      <div className="flex flex-col items-start gap-2 px-3 py-2" role="alert">
        <p className="text-[12px] text-muted">No se pudieron cargar los iconos.</p>
        <button
          type="button"
          onClick={() => {
            setFailed((prev) => ({ ...prev, [set]: false }));
            setAttempt((a) => a + 1);
          }}
          className="h-7 rounded-md bg-field px-2.5 text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none"
        >
          Reintentar
        </button>
      </div>
    );
  } else if (!results) {
    body = (
      <p className="px-3 py-2 text-[11px] text-muted" role="status">
        Cargando iconos…
      </p>
    );
  } else if (results.length === 0) {
    body = (
      <div className="flex flex-col gap-1 px-3 py-2">
        <p className="text-[11px] text-muted">{others.length ? noMatchesText(set) : "Sin coincidencias"}</p>
        {others.length > 0 && (
          <p className="flex min-w-0 flex-wrap items-center gap-x-1 text-[11px] text-muted">
            {others.map((o, i) => (
              <span key={o.set} className="flex items-center gap-1">
                {i > 0 && <span aria-hidden>·</span>}
                <button
                  type="button"
                  data-tip={seeInText(o.set)}
                  onClick={() => chooseSet(o.set)}
                  className="rounded-sm text-accent-soft hover:underline focus-visible:outline-2 focus-visible:outline-accent"
                >
                  En {ICON_SET_OPTIONS.find((x) => x.value === o.set)!.label}: {o.count}
                </button>
              </span>
            ))}
          </p>
        )}
      </div>
    );
  } else {
    body = (
      <>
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
              set={set}
              tab={name === tabName}
              disabled={disabled}
              onFocusCell={onFocusCell}
              onHoverCell={onHoverCell}
            />
          ))}
        </div>
        <p aria-live="off" title={hintName ? hintText(hintName, set) : undefined} className="h-6 truncate px-3 font-mono text-[11px] leading-6 text-muted">
          {hintName && hintText(hintName, set)}
        </p>
        {remaining > 0 && (
          <div className="px-3">
            <button
              type="button"
              onClick={() => setLimit((l) => l + PAGE)}
              className="h-7 w-full truncate rounded-md bg-field px-2.5 text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none"
            >
              Mostrar más ({remaining} restantes)
            </button>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="min-w-0">
      <div className="px-3 pb-2">
        <Segmented label="Familia de iconos" value={set} onChange={chooseSet} options={ICON_SET_OPTIONS} />
      </div>
      {body}
    </div>
  );
}
