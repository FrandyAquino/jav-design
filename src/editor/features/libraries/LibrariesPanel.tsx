import { ChevronRight, Library, Search, X } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { KITS } from "../../../core/library/kits.ts";
import { kitInDocument, matchesQuery } from "../../../core/library/catalog.ts";
import { components } from "../../../core/model/tree.ts";
import { useEditor } from "../../state/store.ts";
import { importKit } from "../../services/net.ts";
import { worldEl } from "../../lib/dom.ts";
import { ComponentGrid } from "./ComponentGrid.tsx";
import { IconGrid } from "./IconGrid.tsx";
import { KitList } from "./KitList.tsx";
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
    <section hidden={hidden} className="border-b border-line last:border-b-0">
      <button
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={onToggle}
        className="sticky top-0 z-10 flex h-8 w-full items-center gap-1.5 bg-panel px-3 text-left text-[12px] font-semibold text-fg transition-colors duration-150 hover:bg-field focus-visible:outline-offset-[-2px]"
      >
        <ChevronRight size={11} className={`shrink-0 text-muted transition-transform duration-150 ease-jav-out motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
        {icon}
        <span className="min-w-0 flex-1 truncate" title={hint ?? title}>
          {title}
          {dot && <span className="sr-only">. {dot}</span>}
        </span>
        {dot && <span aria-hidden data-tip={dot} className="size-1.5 shrink-0 rounded-full bg-accent" />}
        {count !== null && <span className="shrink-0 text-[11px] font-normal text-muted tabular-nums">{count}</span>}
      </button>
      {/* Plegada se oculta en lugar de desmontarse: los iconos ya cargados no se vuelven a pedir. */}
      <div id={bodyId} hidden={!open} className="pb-3">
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
  const allKits = useMemo(() => Object.values(KITS), []);
  const foundKits = useMemo(() => allKits.filter((k) => matchesQuery(`${k.name} ${k.description}`, q)), [allKits, q]);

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

  return (
    <div ref={rootRef} className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 border-b border-line px-3 py-2">
        <div className="relative">
          <Search size={13} aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => changeQuery(e.target.value)}
            onKeyDown={onSearchKey}
            placeholder="Buscar en librerías"
            aria-label="Buscar en librerías"
            spellCheck={false}
            className={`h-8 w-full min-w-0 rounded-md bg-field pl-7.5 text-[12px] text-fg placeholder:text-muted ${query ? "pr-8" : "pr-2.5"}`}
          />
          {query && (
            <button
              aria-label="Borrar búsqueda"
              title="Borrar búsqueda (Esc)"
              onClick={() => {
                changeQuery("");
                inputRef.current?.focus();
              }}
              className="absolute top-1/2 right-1 grid size-6 -translate-y-1/2 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-panel-hi hover:text-fg"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>
      <div className="border-b border-line px-3 py-2"><button className="w-full rounded-md bg-field px-2 py-2 text-left text-[12px] text-fg hover:bg-panel-hi disabled:opacity-40" disabled={disabled} onClick={() => setRegistriesOpen(true)}>Importar registry de shadcn…</button></div>
      {registriesOpen && <Suspense fallback={<div role="status" className="px-3 py-2 text-xs text-muted">Abriendo registries… <button onClick={() => setRegistriesOpen(false)}>Cancelar</button></div>}><RegistriesDialog onClose={() => setRegistriesOpen(false)} /></Suspense>}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        {nothing && (
          <div role="status" className="flex flex-col items-center gap-1.5 px-4 py-10 text-center">
            <p className="max-w-full text-[13px] break-words text-fg">Nada coincide con «{q}»</p>
            <p className="text-[12px] text-muted">Prueba con otro nombre o en inglés para iconos.</p>
          </div>
        )}
        <Section id="components" title="Componentes" hint="Componentes de este documento" count={foundComponents.length} open={open.components} onToggle={() => toggle("components")} hidden={nothing}>
          <ComponentGrid items={foundComponents} total={allComponents.length} disabled={disabled} hasJav={inDoc.jav === true} searching={!!q} pending={pending !== null} onAddJav={() => addKit("jav")} />
        </Section>
        <Section
          id="shared"
          title={SECTION_TITLE}
          icon={<Library size={13} aria-hidden className="shrink-0 text-muted" />}
          dot={sharedChanges ? "Hay cambios" : undefined}
          count={null}
          open={open.shared}
          onToggle={() => toggle("shared")}
          hidden={nothing}
        >
          <SharedLibraries />
        </Section>
        <Section id="kits" title="Kits" count={foundKits.length} open={open.kits} onToggle={() => toggle("kits")} hidden={nothing}>
          <KitList kits={foundKits} disabled={disabled} inDoc={inDoc} pending={pending} onAdd={addKit} />
        </Section>
        <Section id="icons" title="Iconos" count={iconCount} open={open.icons} onToggle={() => toggle("icons")} hidden={nothing}>
          {iconsMounted && <IconGrid query={q} onCount={onIconCount} />}
        </Section>
      </div>
    </div>
  );
}
