import { focusEditor } from "./focusEditor.ts";
import { DamagedProjectNotices } from "../documents/DamagedProjectNotice.tsx";
import { ArrowLeft, Ban, Sparkles, FileDown, LoaderCircle, PanelLeft, Plus, Search, X } from "lucide-react";
import { lazy, Suspense, useDeferredValue, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { createDocumentConfirmed, DocumentCreationError } from "../../services/createDocument.ts";
import { manageDocument, openDocument } from "../../services/net.ts";
import { importDocumentFiles, isImportingDocuments, onImportingDocuments } from "../../state/importDocuments.ts";
import { getRecentDocuments, subscribeRecentDocuments } from "../../state/recentDocuments.ts";
import { useEditor } from "../../state/store.ts";
import { commandKeyHandler } from "../../state/appHotkeys.ts";
import { keyPlatform } from "../../lib/keyboardScope.ts";
import { NewDocumentButton } from "../documents/NewDocument.tsx";
import { Button } from "../../ui/arc/button/button.tsx";
import { openGeneralSettings } from "../../state/editorPreferences.ts";
import { ThemeToggle } from "../../ui/ThemeToggle.tsx";
import { startPresentation } from "../../state/presentation.ts";
import { HomePanels, HomeSidebar } from "./HomePanels.tsx";
import { calendarDay, savedLabel, timelineItems, timelineWindow, type Range } from "./timelineModel.ts";
import type { CreatedProject } from "../documents/documentTemplates.ts";
import { Timeline } from "./Timeline.tsx";
import { useHomeSummary } from "./useHomeSummary.ts";
import type { SystemImport } from "./HomeSystems.tsx";
import { SearchLayers } from "./search/SearchLayers.tsx";
import { revealMatch, useProjectSearch } from "./search/useProjectSearch.ts";
import type { Destination, SearchHit } from "./search/searchModel.ts";
import { projectRows, type HomeView } from "./homeModel.ts";
import { SORTS, type ProjectSort } from "./projects/projectModel.ts";
import workspace from "../../ui/workspace/workspace.module.css";
import styles from "./Home.module.css";

const HOME_PLATFORM = keyPlatform();
const HomeSystems = lazy(() => import("./HomeSystems.tsx"));
const ProjectLibrary = lazy(() => import("./ProjectLibrary.tsx"));
const PIN_KEY = "jav.home.pins.v1";
const KIT_KEY = "jav.home.lastKit";
function readPins(): string[] | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(PIN_KEY) ?? "null");
    return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === "string"))].slice(0, 3) : null;
  } catch { return null; }
}
function lastTemplate() {
  try { return localStorage.getItem(KIT_KEY); } catch { return null; }
}

const COPY: Record<HomeView, { title: string; description: string }> = {
  recent: { title: "Recientes", description: "Tu trabajo, listo para continuar." },
  projects: { title: "Todos los proyectos", description: "Una biblioteca visual de tus documentos de diseño." },
  systems: { title: "Sistemas de diseño", description: "Componentes compartidos y bases para empezar con un lenguaje visual consistente." },
};

function focusables(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], summary, [tabindex="0"]')]
    .filter(element => element.tabIndex >= 0 && !element.matches(":disabled") && !element.closest("[inert]") && element.getClientRects().length > 0);
}

/** El primer montaje del lienzo espera al documento confirmado. Las visitas posteriores conservan el editor. */
export default function Home({ onClose, onOpenLibraries }: { onClose: () => void; onOpenLibraries?: () => void }) {
  const documents = useEditor(s => s.documents);
  const docId = useEditor(s => s.docId);
  const hasDocument = useEditor(s => s.doc !== null);
  const starter = useEditor(s => s.docId === "jav-starter" && s.doc?.name === "Jav Starter"
    && !!s.doc.meta?.createdAt && s.doc.meta.createdAt === s.doc.meta.updatedAt);
  const connected = useEditor(s => s.connected);
  const serverError = useEditor(s => s.error);
  const recent = useSyncExternalStore(subscribeRecentDocuments, getRecentDocuments);
  const importing = useSyncExternalStore(onImportingDocuments, isImportingDocuments);
  const [order, setOrder] = useState<ProjectSort>("newest");
  const [view, setView] = useState<HomeView>("recent");
  const [input, setQuery] = useState("");
  const query = useDeferredValue(input);
  const [collapsed, setCollapsed] = useState(() => window.innerWidth <= 780);
  const [searchFocus, setSearchFocus] = useState(false);
  const [pins, setPins] = useState(readPins);
  const [lastKit, setLastKit] = useState(lastTemplate);
  const [range, setRange] = useState<Range>(56);
  const [selection, setSelection] = useState<string | null>(null);
  const [connectionDelayed, setConnectionDelayed] = useState(false);
  useEffect(() => {
    if (connected || hasDocument) return;
    const timer = setTimeout(() => setConnectionDelayed(true), 4000);
    return () => clearTimeout(timer);
  }, [connected, hasDocument]);
  const [today, setToday] = useState(() => calendarDay(new Date()));
  const [systemImport, setSystemImport] = useState<SystemImport | null>(null);
  const [systemSubtitle, setSystemSubtitle] = useState("");
  const [systemBusy, setSystemBusy] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const summary = useHomeSummary(documents, connected && hasDocument && view !== "systems");
  const [message, setMessage] = useState<string | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const items = useMemo(() => timelineItems(documents), [documents]);
  const term = view === "recent" ? query.trim() : "";
  const lookup = useProjectSearch(documents, today, connected && view === "recent", term, !!input.trim(), items, range);
  const data = useMemo(() => timelineWindow(items, today, range), [items, today, range]);
  const searchWindow = lookup.searchWindow ?? data;
  const selected = Math.max(0, data.visible.findIndex(item => item.id === (selection ?? recent[0]?.id)));
  const select = (index: number) => setSelection(data.visible[index]?.id ?? null);
  const togglePin = (id: string) => {
    const next = pinnedIds.includes(id) ? pinnedIds.filter(key => key !== id) : [id, ...pinnedIds].slice(0, 3);
    setPins(next);
    try { localStorage.setItem(PIN_KEY, JSON.stringify(next)); } catch { /* La sesión conserva la selección. */ }
  };
  useEffect(() => {
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    const timer = setTimeout(() => setToday(calendarDay(new Date())), midnight.getTime() - Date.now() + 50);
    return () => clearTimeout(timer);
  }, [today]);
  const [pending, setPending] = useState<{ id: string; previousError: string | null; libraries: boolean; present: boolean; target?: Destination; created?: boolean } | null>(null);
  const pendingRef = useRef<typeof pending>(null);
  const [creating, setCreating] = useState<string | null>(null);
  const creation = useRef<AbortController | null>(null);
  const [projectCreating, setProjectCreating] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const restoreSearch = useRef(false);
  useLayoutEffect(() => {
    if (lookup.palette || !restoreSearch.current) return;
    restoreSearch.current = false;
    search.current?.focus({ preventScroll: true });
    search.current?.setSelectionRange(input.length, input.length);
  }, [lookup.palette, input]);
  const returning = useRef(false);
  const goBack = () => { returning.current = true; onClose(); };
  const finish = useRef((libraries: boolean) => { if (libraries && onOpenLibraries) onOpenLibraries(); else onClose(); });
  finish.current = libraries => { if (libraries && onOpenLibraries) onOpenLibraries(); else onClose(); };

  useEffect(() => {
    search.current?.focus();
    return () => {
      creation.current?.abort();
      focusEditor(returning.current);
    };
  }, []);

  useEffect(() => {
    if (!pending) return;
    if (hasDocument && docId === pending.id) { revealMatch(pending.id, pending.target); finish.current(pending.libraries); if (pending.present) startPresentation(); return; }
    const fail = (text: string) => {
      pendingRef.current = null;
      setPending(null);
      setMessage(pending.created ? "Se creó el proyecto, pero no se confirmó la apertura. Puedes buscarlo en Proyectos." : text);
    };
    if (!connected || (serverError && serverError !== pending.previousError)) {
      fail(!connected ? "Se perdió la conexión. Puedes volver al editor o intentar abrir el proyecto cuando se restablezca." : serverError!);
      return;
    }
    const timer = setTimeout(() => fail("No se confirmó la apertura. Comprueba la conexión antes de volver a intentarlo."), 10_000);
    return () => clearTimeout(timer);
  }, [pending, docId, hasDocument, connected, serverError]);

  // Crear ya activa el documento. El snapshot puede llegar antes o después del RPC.
  const createdActive = hasDocument && docId === createdId;
  useLayoutEffect(() => {
    if (!createdId) return;
    const stay = () => setCreatedId(null);
    if (!connected) {
      stay();
      setMessage("Se creó el archivo. Revisa Proyectos para abrirlo cuando esté disponible.");
      return;
    }
    if (document.hidden || !document.hasFocus()) { stay(); return; }
    if (createdActive) { onClose(); return; }
    search.current?.focus({ preventScroll: true });
    const hide = () => { if (document.hidden) stay(); };
    window.addEventListener("blur", stay);
    document.addEventListener("visibilitychange", hide);
    const timer = setTimeout(() => {
      stay();
      setMessage("Se creó el proyecto, pero no se confirmó la apertura. Puedes buscarlo en Proyectos.");
    }, 10_000);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("blur", stay);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [createdId, createdActive, connected, onClose]);

  const recentRows = useMemo(() => projectRows(documents, recent, "", "recent"), [documents, recent]);
  // La demo inicial sigue disponible en Proyectos, pero no cuenta como trabajo de la persona.
  const welcome = starter && documents.length === 1 && !recent.length;
  const pinned = welcome ? [] : pins ? pins.map(id => documents.find(item => item.id === id)).filter(item => item !== undefined) : recentRows.slice(0, 3);
  const pinnedIds = pins ? pinned.map(item => item.id) : [];
  const timeline = view === "recent";
  const preparing = createdId !== null;
  const busy = systemBusy || preparing || !!pending || !!creating || projectCreating || uncertain || duplicating || importing;
  const waitForDocument = (next: NonNullable<typeof pending>) => {
    pendingRef.current = next;
    setPending(next);
  };
  const open = (id: string, libraries = false, present = false, target?: Destination) => {
    const state = useEditor.getState();
    if (pendingRef.current || (!state.connected && id !== state.docId)) return;
    if (id === state.docId && state.doc) { revealMatch(id, target); finish.current(libraries); if (present) startPresentation(); return; }
    if (!state.connected) return;
    setMessage(null);
    waitForDocument({ id, previousError: state.error, libraries, present, target });
    openDocument(id);
  };
  const create = async (template: string, name: string, libraries: boolean) => {
    if (creation.current || pendingRef.current || uncertain || !useEditor.getState().connected) return;
    const controller = new AbortController();
    creation.current = controller;
    setCreating(template);
    setMessage(null);
    // La descarga de Librerías se solapa con la creación, solo si se va a abrir ese panel.
    if (libraries) void import("../libraries/LibrariesPanel.tsx").catch(() => {});
    try {
      const { id } = await createDocumentConfirmed(name, template, controller.signal);
      // Crear ya activó el documento. Un segundo «open» retransmitiría todo el kit si el WS llega después del RPC.
      if (!controller.signal.aborted && !pendingRef.current) {
        waitForDocument({ id, previousError: useEditor.getState().error, libraries, present: false, created: true });
      }
    } catch (error) {
      if (!controller.signal.aborted) { setMessage(error instanceof Error ? error.message : "No se pudo crear el proyecto."); setUncertain(error instanceof DocumentCreationError && error.uncertain); }
    } finally {
      if (creation.current === controller) { creation.current = null; setCreating(null); }
    }
  };
  const duplicate = async (id: string) => {
    if (busy || !connected) return;
    setDuplicating(true);
    try {
      const copy = await manageDocument("duplicate", { id });
      if (root.current) open(copy.id);
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "No se confirmó la copia. Revisa los proyectos antes de repetir.");
    } finally { setDuplicating(false); }
  };
  const creator = {
    disabled: busy || !connected,
    onPendingChange: setProjectCreating,
    onCreated: (created: CreatedProject) => {
      const last = created.template === "starter" ? null : created.template;
      try { if (last) localStorage.setItem(KIT_KEY, last); else localStorage.removeItem(KIT_KEY); } catch { /* Preferencia opcional. */ }
      setLastKit(last);
      setMessage(null);
      changeView("recent");
      setSelection(created.id);
      setCreatedId(created.id);
    },
  };
  const showAfterSwitch = useRef(false);
  const newProject = () => {
    if (busy || !connected || useEditor.getState().shortcutsOpen || root.current?.querySelector('.jav-popover[data-state="open"], dialog[open]')) return;
    if (lookup.palette) {
      lookup.setPalette(false);
      showAfterSwitch.current = true;
      return;
    }
    if (view === "systems") {
      void create("blank", "Nuevo sistema de diseño", true);
      return;
    }
    root.current?.querySelector<HTMLButtonElement>("[data-jav-new-document]")?.click();
  };
  const showSelector = useEffectEvent(newProject);
  useEffect(() => {
    const show = () => showSelector();
    window.addEventListener("jav:new-document", show);
    return () => window.removeEventListener("jav:new-document", show);
  }, []);
  useEffect(() => {
    if (!showAfterSwitch.current || view !== "recent" || lookup.palette) return;
    showAfterSwitch.current = false;
    showSelector();
  }, [view, lookup.palette]);
  const importFiles = () => {
    if (busy || !connected) return;
    if (view === "systems") setSystemImport({});
    else files.current?.click();
  };
  const openHit = (hit: SearchHit) => {
    if (busy || term !== input.trim()) return;
    lookup.remember();
    open(hit.doc.id, false, false, hit.match);
  };
  const applySearch = (value: string) => {
    restoreSearch.current = true;
    setQuery(value);
    lookup.rewind();
    lookup.setPalette(false);
    search.current?.focus({ preventScroll: true });
    if (main.current) main.current.scrollTop = 0;
  };
  const clearSearch = () => {
    if (term) lookup.remember();
    applySearch("");
    lookup.reset();
  };
  const activateSearch = () => {
    if (view !== "recent" || busy || input.trim()) { search.current?.select(); return; }
    lookup.rewind();
    lookup.setPalette(true);
  };
  /** Un popover o un diálogo nativo abiertos dentro de Inicio se quedan sus teclas. */
  const popoverOwns = (target: EventTarget | null) =>
    (target instanceof Element && !!target.closest(".jav-popover")) || !!root.current?.querySelector('.jav-popover[data-state="open"], dialog[open]');
  /** Atajos de Inicio (ámbito `home` del registro), despachados desde `onKeyDown` (`commandKeyHandler`). `false` = la tecla sigue su camino. */
  /** Teclas que no son de Inicio aunque coincidan: IME, un popover o diálogo propio, ⌘I fuera de Sistemas. */
  const notHome = (event: globalThis.KeyboardEvent, id: string) => {
    if (event.isComposing) return true;
    if (id === "home.escape") return false; // su escalonado decide (la preparación va antes que los popovers)
    if (id === "home.importSystems" && view !== "systems") return true;
    return popoverOwns(event.target);
  };
  const homeKeys = commandKeyHandler({
    "home.search": activateSearch,
    "home.newDocument": newProject,
    "home.import": importFiles,
    "home.importSystems": importFiles,
    // Escalonado: la preparación del proyecto nuevo → la búsqueda. Cerrar Inicio es la última capa (`onKeyDown`).
    "home.escape": (event) => {
      if (preparing) { setCreatedId(null); search.current?.focus(); return; }
      if (popoverOwns(event.target) || !timeline || busy || !(input || lookup.palette)) return false;
      clearSearch();
    },
  }, HOME_PLATFORM, { guard: notHome });
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (homeKeys(event.nativeEvent) && event.nativeEvent.defaultPrevented) return;
    const target = event.target as HTMLElement;
    if (popoverOwns(target)) return;
    // ⌘/Ctrl + tecla es de los atajos de Inicio (o del navegador): nunca abre, mueve ni busca aquí.
    if ((event.metaKey || event.ctrlKey) && !event.altKey) return;
    if (timeline && target === search.current && term && !busy && term === input.trim()) {
      const count = lookup.empty ? lookup.alternatives.length : lookup.hits.length;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        lookup.move(count, event.key === "ArrowDown" ? 1 : -1);
        return;
      }
      if (event.key === "Enter" && !event.repeat && !lookup.loading) {
        event.preventDefault();
        const alt = lookup.alternatives[lookup.position];
        const hit = lookup.hits[lookup.position];
        if (alt) applySearch(alt.term);
        else if (hit) openHit(hit);
        return;
      }
    }
    if (timeline && !lookup.palette && !welcome && !input && !busy && data.visible.length) {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        select(Math.min(data.visible.length - 1, Math.max(0, selected + (event.key === "ArrowLeft" ? 1 : -1))));
        search.current?.focus({ preventScroll: true });
        return;
      }
      if (event.key === "Enter" && !target.closest("button") && connected) {
        event.preventDefault();
        open(data.visible[selected]!.id);
        return;
      }
    }
    if (event.key === "Tab") setSearchFocus(true);
    if (event.key === "Escape") {
      event.preventDefault(); event.stopPropagation();
      if (!creating && !projectCreating && !duplicating && !systemBusy) goBack();
    } else if (event.key === "Tab" && root.current) {
      const options = focusables(root.current);
      if (!options.length) return;
      const current = options.indexOf(document.activeElement as HTMLElement);
      event.preventDefault();
      options[event.shiftKey ? (current <= 0 ? options.length - 1 : current - 1) : (current + 1) % options.length]?.focus();
    }
  };
  const changeView = (next: HomeView) => {
    if (main.current) main.current.scrollTop = 0;
    if (window.innerWidth <= 780) setCollapsed(true);
    lookup.reset();
    if (view !== next) { setSystemImport(null); setSystemSubtitle(""); }
    setView(next);
    setQuery("");
  };
  const latest = items[0];
  const count = documents.length + (documents.length === 1 ? " proyecto" : " proyectos");
  const loading = !hasDocument && !serverError;
  const empty = hasDocument && (!documents.length || welcome);
  const libraryLoading = loading || (connected && hasDocument && !!documents.length && !summary.summary && !summary.error);
  const librarySubtitle = libraryLoading ? "Leyendo proyectos…" : count + " en " + (summary.summary?.folder ?? "este equipo")
    + (documents.length ? " · ordenados por " + SORTS[order][1] : "");
  const matching = lookup.hits.length;
  const subtitle = term ? lookup.loading ? "Buscando en los proyectos…" : matching
    ? `${matching} de ${count} coinciden con «${term}» · ordenados por fecha`
    : `Ningún proyecto coincide con «${term}»`
    : preparing ? "Abriendo el nuevo proyecto…" : loading ? "Leyendo los proyectos guardados en este equipo…" : welcome ? "Crea tu primer proyecto · Jav Starter está en Todos los proyectos" : empty ? "Aún no hay proyectos en este equipo · crea uno o importa un archivo .jav"
    : count + " en este equipo" + (latest ? " · el último lo guardaste " + savedLabel(latest.updatedAt, today).replace(", ", " a las ").toLowerCase() : "");
  return <div ref={root} role="dialog" aria-modal="true" aria-labelledby="jav-home-title" data-jav-home="" onKeyDown={onKeyDown} data-sidebar={!collapsed} className={`${styles.root} ${workspace.theme}`}
    onDragOver={event => { event.preventDefault(); event.stopPropagation(); }}
    onDrop={event => {
      event.preventDefault(); event.stopPropagation();
      if (!root.current?.querySelector("dialog[open]") && connected && !busy && event.dataTransfer.files.length) {
        if (view === "systems") setSystemImport({ files: [...event.dataTransfer.files] });
        else void importDocumentFiles([...event.dataTransfer.files], "drop");
      }
    }}>
    {!collapsed && <HomeSidebar view={view} loading={loading} projects={pinned} count={documents.length} today={today} change={changeView} open={open}
      shortcuts={() => useEditor.setState({ shortcutsOpen: true })} settings={from => openGeneralSettings(from)}
      connected={connected} busy={busy && !uncertain} folder={summary.summary?.folder} importFiles={importFiles} />}
    <div className={styles.workspace} data-empty-search={lookup.empty}>
      <header className={`jav-home-titlebar ${styles.titlebar}`} data-collapsed={collapsed}>
        <button aria-label={collapsed ? "Mostrar barra lateral" : "Ocultar barra lateral"} aria-expanded={!collapsed} onClick={() => setCollapsed(value => !value)}><PanelLeft size={16} /></button>
        <span>Mi espacio de diseño</span><span>/</span><span>{COPY[view].title}</span>
        {/* #48: el tema cambia sin salir de Inicio; es la misma preferencia que la cabecera y Ajustes. */}
        <ThemeToggle className={styles.themeToggle} />
        {hasDocument && <button disabled={!!creating || projectCreating || preparing || duplicating || systemBusy} onClick={goBack}><ArrowLeft size={16} />Volver al editor<kbd>Esc</kbd></button>}
      </header>
      <main ref={main} className={styles.main} inert={lookup.palette}>
        <div className={styles.content} data-view={view}>
          <div className={styles.heading}>
            <div><h1 id="jav-home-title">{COPY[view].title}</h1><p aria-live={timeline && !term ? "polite" : "off"}>{timeline ? subtitle : view === "projects" ? librarySubtitle : systemSubtitle || "Leyendo sistemas y kits…"}</p></div>
            <div className={styles.primaryActions}>
              <div className={styles.search} data-filtering={!!term} data-focus={searchFocus} onPointerDown={() => setSearchFocus(true)}><Search size={16} />
                <input ref={search} onClick={() => { if (!input && timeline) activateSearch(); }} maxLength={120} readOnly={preparing || projectCreating} aria-label={view === "systems" ? "Buscar sistemas de diseño" : "Buscar documentos"} value={input} onChange={event => { setQuery(event.target.value); lookup.rewind(); }}
                  placeholder={view === "systems" ? "Buscar sistemas o kits" : loading ? "Buscar proyectos" : !documents.length ? "Nada que buscar todavía" : "Buscar en " + count} />
                {term && <span role="status" className={styles.badge} data-hit={!!matching}>{matching ? <Sparkles size={12} /> : <Ban size={12} />}{lookup.loading ? "Buscando…" : matching ? matching + (matching === 1 ? " resultado" : " resultados") + (!lookup.model.complete ? " · parcial" : "") : "Sin resultados"}</span>}
                {input ? <button type="button" aria-label="Limpiar búsqueda" onClick={clearSearch}><X size={14} /></button> : <kbd>⌘K</kbd>}
              </div>
              <button className={styles.importButton} data-system-import={view === "systems" ? "" : undefined} disabled={!connected || busy} onClick={importFiles}><FileDown size={16} />Importar</button>
              {view === "systems" ? <button className={styles.newButton} disabled={!connected || busy} aria-label="Crear sistema de diseño" onClick={newProject}><Plus size={16} />Nuevo sistema<kbd>⌘N</kbd></button>
                : <NewDocumentButton {...creator} initialName={lookup.empty ? term : undefined} trigger={<button className={styles.newButton} data-jav-new-document="" disabled={creator.disabled}><Plus size={16} />Nuevo proyecto<kbd>⌘N</kbd></button>} />}
            </div>
          </div>
          <input ref={files} type="file" accept=".jav,.fig" multiple hidden aria-label="Importar documentos desde Inicio" onChange={event => { const selected = [...(event.currentTarget.files ?? [])]; event.currentTarget.value = ""; if (connected && !busy && selected.length) void importDocumentFiles(selected, "menu"); }} />
          {!connected && (!loading || connectionDelayed) && <p role="status" className={styles.notice}>Sin conexión. Tus proyectos volverán a estar disponibles al reconectar.</p>}
          {(importing || creating || pending || duplicating) && <p role="status" className={styles.notice}><LoaderCircle size={14} aria-hidden className="animate-spin motion-reduce:animate-none" />{creating ? "Creando proyecto…" : pending ? "Abriendo…" : duplicating ? "Duplicando…" : "Importando documentos…"}</p>}
          {/* #24: avisos de proyecto dañado en el flujo de Inicio (la región viva está en la raíz de la app). */}
          <DamagedProjectNotices />
          {(message || serverError) && <div role="alert" className={`${styles.notice} ${styles.error}`}><p>{message || serverError}</p><Button size="sm" variant="ghost" aria-label="Cerrar aviso de Inicio" onClick={() => { setMessage(null); useEditor.setState({ error: null }); }}><X size={13} aria-hidden /></Button></div>}

          {uncertain && <Button size="sm" variant="secondary" onClick={() => { changeView("projects"); setUncertain(false); }}>Revisar proyectos antes de volver a crear</Button>}

          {timeline ? <>
            <Timeline
              results={term ? { query: term, hits: lookup.hits, cursor: lookup.position, open: openHit } : undefined}
              data={searchWindow} today={today} selected={selected} select={select} range={lookup.activeRange} changeRange={value => { if (term) lookup.filterRange(value); else setRange(value); setSelection(null); }}
              details={summary.summary?.projects} loading={loading} empty={empty && !term} busy={busy || !connected} pinned={pinnedIds} togglePin={togglePin}
              open={(id, present) => open(id, false, present)} duplicate={duplicate} create={newProject} importFiles={importFiles} showProjects={() => changeView("projects")} />
            <HomePanels creator={creator} lastKit={lastKit} systems={summary.summary?.systems} error={summary.error} retry={summary.retry}
              showSystem={name => { if (!busy) { changeView("systems"); setQuery(name); } }} />
          </> : view === "projects" ? <Suspense fallback={<p role="status">Leyendo proyectos…</p>}>
            <ProjectLibrary documents={documents} query={query} today={today} summary={summary.summary} error={summary.error}
              retry={summary.retry} loading={libraryLoading} creator={creator} importFiles={importFiles} order={order} setOrder={setOrder}
              open={(id, pageId) => open(id, false, false, pageId ? { kind: "page", pageId, name: "" } : undefined)}
              duplicate={duplicate} pinned={pinnedIds} togglePin={togglePin} />
          </Suspense>
          : <Suspense fallback={<p role="status">Leyendo sistemas…</p>}>
            <HomeSystems query={query} busy={busy} connected={connected} docId={docId} open={open} create={create}
              setSubtitle={setSystemSubtitle} setBusy={setSystemBusy} source={systemImport} setSource={setSystemImport}
              resetSearch={() => applySearch("")} uncertain={text => { setMessage(text); setUncertain(true); }} />
          </Suspense>}
        </div>
      </main>
      {timeline && <SearchLayers state={lookup} recent={recentRows} today={today} apply={applySearch}
        clear={clearSearch} open={id => open(id)} create={newProject} disabled={busy || !connected} />}
    </div>
  </div>;
}
