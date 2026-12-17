import { ArrowRight, ChevronDown, Library, Search, X } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { KITS } from "../../../core/library/kits.ts";
import { kitInDocument, matchesQuery } from "../../../core/library/catalog.ts";
import { components } from "../../../core/model/tree.ts";
import { useEditor } from "../../state/store.ts";
import { importKit } from "../../services/net.ts";
import { worldEl } from "../../lib/dom.ts";
import { ComponentGrid } from "./ComponentGrid.tsx";
import { IconGrid } from "./IconGrid.tsx";
import { FEATURED_KITS, KitList } from "./KitList.tsx";
import { SharedLibraries } from "./SharedLibraries.tsx";
import { hasChanges, linkRows, SECTION_TITLE } from "./sharedLibrariesModel.ts";
import { getSharedLibraries, subscribeSharedLibraries } from "../../state/libraries.ts";

const RegistriesDialog = lazy(() => import('../registries/RegistriesDialog.tsx'));

type SectionId = "components" | "shared" | "kits" | "icons";
type OpenState = Record<SectionId, boolean>;
const ALL_OPEN: OpenState = { components: true, shared: true, kits: true, icons: true };
const OPEN_KEY = "jav.libraries.open";

function readOpen(): OpenState {
  try {
    const raw = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "null") as Partial<Record<SectionId, unknown>> | null;
    if (!raw || typeof raw !== "object") return ALL_OPEN;
    return {
      components: raw.components !== false,
      shared: raw.shared !== false,
      kits: raw.kits !== false,
      icons: raw.icons !== false,
    };
  } catch {
    return ALL_OPEN;
  }
}

function Section({
  id,
  title,
  hint,
  count,
  open,
  onToggle,
  hidden,
  icon,
  dot,
  children,
}: {
  id: SectionId;
  title: string;
  hint?: string;
  count: number | null;
  open: boolean;
  onToggle: () => void;
  hidden?: boolean;
  icon?: ReactNode;
  /** Punto `bg-accent` 6 px con su texto para lectores (spec 032: librerías con cambios). */
  dot?: string;
  children: ReactNode;
}) {
  const bodyId = `lib-section-${id}`;
  return (
    <section hidden={hidden} className="flex min-w-0 flex-col gap-1">
      <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={onToggle} className="jav-block-head w-full px-1">
        <ChevronDown size={13} aria-hidden className={`transition-transform duration-150 motion-reduce:transition-none ${open ? "" : "-rotate-90"}`} />
        {icon}
        <span className="jav-block-title" title={hint ?? title}>
          {title}
          {dot && <span className="sr-only">. {dot}</span>}
        </span>
        {dot && <span aria-hidden data-tip={dot} className="size-1.5 shrink-0 rounded-full bg-[var(--shell-accent)]" />}
        {count !== null && <span className="jav-block-meta tabular-nums">{count}</span>}
      </button>
      {/* Plegada se oculta en lugar de desmontarse: los iconos ya cargados no se vuelven a pedir. */}
      <div id={bodyId} hidden={!open} className="pb-1">
        {children}
      </div>
    </section>
  );
}

export function LibrariesPanel() {
  const doc = useEditor((s) => s.doc);
  const connected = useEditor((s) => s.connected);
  const [query, setQuery] = useState("");
  const [registriesOpen, setRegistriesOpen] = useState(false);
  const [open, setOpenState] = useState<OpenState>(readOpen);
  const [iconCount, setIconCount] = useState<number | null>(null);
  // Coincidencias de iconos en todas las familias (spec 033 · D10): la sección cuenta la activa, el «nada» todas.
  const [iconTotal, setIconTotal] = useState<number | null>(null);
  const onIconCount = useCallback((active: number | null, total: number | null) => {
    setIconCount(active);
    setIconTotal(total);
  }, []);
  // IconGrid carga la lista al montarse: solo cuando se abre la sección o se busca por primera vez.
  const [iconsMounted, setIconsMounted] = useState(() => readOpen().icons);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const q = query.trim();
  if (!iconsMounted && (open.icons || q)) setIconsMounted(true);

  // Al cambiar la búsqueda el conteo de iconos queda obsoleto hasta que IconGrid lo recalcule.
  const changeQuery = (next: string) => {
    if (next.trim() !== q) {
      setIconCount(null);
      setIconTotal(null);
      // Los resultados cambian de alto: se vuelve arriba para que la cabecera fija no tape el primero.
      scrollRef.current?.scrollTo({ top: 0 });
    }
    setQuery(next);
  };

  const toggle = (id: SectionId) => {
    const next = { ...open, [id]: !open[id] };
    setOpenState(next);
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify(next));
    } catch {
      // Sin almacenamiento disponible.
    }
  };

  const allComponents = useMemo(() => (doc ? components(doc) : []), [doc]);
  const foundComponents = useMemo(() => allComponents.filter((c) => matchesQuery(c.name ?? c.id, q)), [allComponents, q]);
  const shared = useSyncExternalStore(subscribeSharedLibraries, getSharedLibraries);
  const sharedChanges = useMemo(() => !!doc && hasChanges(linkRows(doc, shared.reply?.links ?? [])), [doc, shared.reply]);
  // Destacados primero (Pen ha4WG · «Kits Section»), luego el resto en el orden del catálogo.
  const allKits = useMemo(() => {
    const all = Object.values(KITS);
    const featured = FEATURED_KITS.map((id) => KITS[id]).filter((k) => k !== undefined);
    return [...featured, ...all.filter((k) => !featured.includes(k))];
  }, []);
  const foundKits = useMemo(() => allKits.filter((k) => matchesQuery(`${k.name} ${k.description}`, q)), [allKits, q]);
  const [allShown, setAllShown] = useState(false);
  const shownKits = q || allShown ? foundKits : foundKits.slice(0, FEATURED_KITS.length);

  // Una sola pasada por documento para todos los kits (no una por fila en cada cambio del store).
  const inDoc = useMemo(() => Object.fromEntries(allKits.map((k) => [k.id, doc ? kitInDocument(doc, k.id) : false])), [allKits, doc]);

  const disabled = !connected || !doc;
  const error = useEditor((s) => s.error);
  const [pending, setPending] = useState<string | null>(null);
  const pendingInDoc = pending !== null && inDoc[pending] === true;
  useEffect(() => {
    // Expirar/cerrar un aviso no es una respuesta a la importación.
    if (pendingInDoc || error !== null || disabled) setPending(null);
  }, [pendingInDoc, error, disabled]);
  const addKit = (id: string) => {
    if (disabled || pending || inDoc[id]) return;
    // Permite detectar también dos errores consecutivos con el mismo mensaje.
    useEditor.setState({ error: null });
    setPending(id);
    importKit(id, false);
  };
  const nothing = !!q && foundComponents.length === 0 && foundKits.length === 0 && iconTotal === 0;

  const focusFirstOption = () => {
    const root = rootRef.current;
    if (!root) return;
    const visible = (el: HTMLElement) => el.getClientRects().length > 0;
    const options = Array.from(root.querySelectorAll<HTMLElement>('[role="option"]')).filter(visible);
    const target = options[0] ?? Array.from(root.querySelectorAll<HTMLElement>("section button:not([disabled])")).find(visible);
    target?.focus();
  };

  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (query) changeQuery("");
      else worldEl()?.parentElement?.focus({ preventScroll: true });
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      e.stopPropagation();
      focusFirstOption();
    }
  };

  const owned = foundComponents.length;
  return (
    <div ref={rootRef} className="flex min-h-0 flex-1 flex-col gap-3.5">
      {/* Pen ha4WG · «Library Search»: 38 px hundido, texto de 16 px (sin zoom en táctil). */}
      <div className="relative shrink-0">
        <Search size={15} aria-hidden className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--shell-muted)]" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => changeQuery(e.target.value)}
          onKeyDown={onSearchKey}
          placeholder="Buscar componentes o kits"
          aria-label="Buscar en librerías"
          spellCheck={false}
          className={`h-[38px] w-full min-w-0 rounded-xl border border-transparent bg-[var(--shell-ground)] pl-[35px] text-[16px] text-[var(--shell-ink)] shadow-[inset_2px_2px_4px_var(--shell-sh),inset_-2px_-2px_4px_var(--shell-hi)] outline-none transition-colors duration-150 placeholder:text-[var(--shell-faint)] focus:border-[var(--shell-accent)] motion-reduce:transition-none ${query ? "pr-9" : "pr-3"}`}
        />
        {query && (
          <button
            type="button"
            aria-label="Borrar búsqueda"
            data-tip="Borrar búsqueda · Esc"
            onClick={() => {
              changeQuery("");
              inputRef.current?.focus();
            }}
            className="absolute top-1/2 right-1.5 grid size-7 -translate-y-1/2 place-items-center rounded-lg text-[var(--shell-muted)] transition-colors duration-150 hover:bg-[var(--shell-active)] hover:text-[var(--shell-ink)]"
          >
            <X size={14} aria-hidden />
          </button>
        )}
      </div>
      {registriesOpen && <Suspense fallback={<div role="status" className="text-xs text-[var(--shell-muted)]">Abriendo registries… <button type="button" onClick={() => setRegistriesOpen(false)}>Cancelar</button></div>}><RegistriesDialog onClose={() => setRegistriesOpen(false)} /></Suspense>}
      {/* El scroll sale 4 px por los lados para no recortar el relieve de los botones «+». */}
      <div ref={scrollRef} className="-mx-1 flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-1 pb-1 [scrollbar-width:thin]">
        {nothing && (
          <div role="status" className="flex flex-col items-center gap-1.5 px-4 py-10 text-center">
            <p className="m-0 max-w-full text-[13px] break-words text-[var(--shell-ink)]">Nada coincide con «{q}»</p>
            <p className="m-0 text-[12px] text-[var(--shell-muted)]">Prueba con otro nombre o en inglés para iconos.</p>
          </div>
        )}
        {/* Pen · «Own Components»: los componentes de este documento. */}
        <section hidden={nothing} aria-labelledby="lib-own-title" className="flex shrink-0 flex-col gap-2 rounded-[14px] border border-[var(--shell-border)] p-3">
          <div className="flex h-5 min-w-0 items-center gap-1.5">
            <h3 id="lib-own-title" className="m-0 min-w-0 flex-1 truncate text-[13px] leading-4 font-semibold text-[var(--shell-ink)]" title="Componentes de este documento">En esta librería</h3>
            <span className="flex h-5 shrink-0 items-center rounded-md bg-[var(--shell-pressed)] px-[7px] text-[11px] leading-[13px] font-medium text-[var(--shell-muted)] tabular-nums">
              {owned} {owned === 1 ? "componente" : "componentes"}
            </span>
          </div>
          <div id="lib-section-components" className="-mx-3">
            {allComponents.length === 0 && !q ? (
              <div className="flex flex-col gap-2 px-3">
                <div aria-hidden className="grid h-[34px] grid-cols-4 gap-1.5">
                  {[0, 1, 2, 3].map((i) => <span key={i} className="rounded-lg border border-[var(--shell-border)]" />)}
                </div>
                <p className="m-0 text-[12px] leading-[15px] text-[var(--shell-muted)]">
                  Convierte un frame en componente con ⌥⌘K y aparecerá aquí.
                </p>
              </div>
            ) : (
              <ComponentGrid items={foundComponents} total={allComponents.length} disabled={disabled} hasJav={inDoc.jav === true} searching={!!q} pending={pending !== null} onAddJav={() => addKit("jav")} />
            )}
          </div>
        </section>
        {/* Pen · «Kits Section»: seis destacados y el resto al desplegar; al buscar, todos los que coinciden. */}
        <section hidden={nothing} aria-labelledby="lib-kits-title" className="flex shrink-0 flex-col gap-1">
          <div className="flex h-[26px] min-w-0 items-center px-1 pt-1 pb-1.5">
            <h3 id="lib-kits-title" className="m-0 min-w-0 flex-1 truncate text-[13px] leading-4 font-semibold text-[var(--shell-ink)]">Copiar desde un kit</h3>
            <span className="shrink-0 text-[12px] leading-[15px] text-[var(--shell-faint)] tabular-nums">{foundKits.length} kits</span>
          </div>
          <KitList id="lib-section-kits" kits={shownKits} disabled={disabled} inDoc={inDoc} pending={pending} onAdd={addKit} />
          {!q && foundKits.length > FEATURED_KITS.length && (
            <button
              type="button"
              aria-expanded={allShown}
              aria-controls="lib-section-kits"
              onClick={() => setAllShown(!allShown)}
              className="flex h-8 items-center gap-1.5 self-start rounded-lg px-2 text-[13px] leading-4 font-medium text-[var(--shell-accent)] transition-colors duration-150 hover:bg-[var(--shell-active)] motion-reduce:transition-none"
            >
              {allShown ? "Ver menos kits" : `Ver los ${foundKits.length} kits`}
              <ArrowRight size={14} aria-hidden className={`transition-transform duration-150 motion-reduce:transition-none ${allShown ? "-rotate-90" : ""}`} />
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            onClick={() => setRegistriesOpen(true)}
            className="flex h-8 items-center gap-1.5 self-start rounded-lg px-2 text-[12px] leading-[15px] text-[var(--shell-muted)] transition-colors duration-150 hover:bg-[var(--shell-active)] hover:text-[var(--shell-ink)] disabled:opacity-45 motion-reduce:transition-none"
          >Importar registry de shadcn…</button>
        </section>
        <Section
          id="shared"
          title={SECTION_TITLE}
          icon={<Library size={13} aria-hidden className="shrink-0" />}
          dot={sharedChanges ? "Hay cambios" : undefined}
          count={null}
          open={open.shared}
          onToggle={() => toggle("shared")}
          hidden={nothing}
        >
          <SharedLibraries />
        </Section>
        <Section id="icons" title="Iconos" count={iconCount} open={open.icons} onToggle={() => toggle("icons")} hidden={nothing}>
          {iconsMounted && <IconGrid query={q} onCount={onIconCount} />}
        </Section>
      </div>
    </div>
  );
}
