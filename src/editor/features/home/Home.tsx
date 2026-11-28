import { ArrowLeft, ArrowRight, ArrowUpRight, Clock3, Component, FilePlus2, FileUp, FolderOpen, Keyboard, Layers, LoaderCircle, RefreshCw, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { createDocumentConfirmed, DocumentCreationError } from "../../services/createDocument.ts";
import { listLibraries, openDocument } from "../../services/net.ts";
import { importDocumentFiles, isImportingDocuments, onImportingDocuments } from "../../state/importDocuments.ts";
import { getRecentDocuments, subscribeRecentDocuments } from "../../state/recentDocuments.ts";
import { useEditor } from "../../state/store.ts";
import type { LibraryEntry } from "../../state/libraries.ts";
import { NewDocumentButton } from "../documents/NewDocument.tsx";
import { Button } from "../../ui/arc/button/button.tsx";
import { SearchField } from "../../ui/arc/search-field/search-field.tsx";
import { loadHomeKits, type HomeKit } from "./homeCatalog.ts";
import { documentDate, projectRows, searchMatches, type HomeView } from "./homeModel.ts";
import { DocumentPreview } from "./DocumentPreview.tsx";
import styles from "./Home.module.css";

const VIEWS = [
  { id: "recent", label: "Recientes", icon: Clock3 },
  { id: "projects", label: "Proyectos", icon: FolderOpen },
  { id: "systems", label: "Sistemas de diseño", icon: Component },
] as const;
const COPY: Record<HomeView, { title: string; description: string }> = {
  recent: { title: "Recientes", description: "Tu trabajo, listo para continuar." },
  projects: { title: "Todos los proyectos", description: "Una biblioteca visual de tus documentos de diseño." },
  systems: { title: "Sistemas de diseño", description: "Componentes compartidos y bases para empezar con un lenguaje visual consistente." },
};

function focusables(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], summary, [tabindex="0"]')]
    .filter(element => element.tabIndex >= 0 && !element.matches(":disabled") && !element.closest("[inert]") && element.getClientRects().length > 0);
}

/** Workspace screen; canvas stays mounted behind it and opens only on a confirmed snapshot. */
export default function Home({ onClose, onOpenLibraries }: { onClose: () => void; onOpenLibraries?: () => void }) {
  const documents = useEditor(s => s.documents);
  const docId = useEditor(s => s.docId);
  const hasDocument = useEditor(s => s.doc !== null);
  const connected = useEditor(s => s.connected);
  const serverError = useEditor(s => s.error);
  const recent = useSyncExternalStore(subscribeRecentDocuments, getRecentDocuments);
  const importing = useSyncExternalStore(onImportingDocuments, isImportingDocuments);
  const [view, setView] = useState<HomeView>("recent");
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState<{ id: string; previousError: string | null; libraries: boolean } | null>(null);
  const pendingRef = useRef<typeof pending>(null);
  const [creating, setCreating] = useState<string | null>(null);
  const creation = useRef<AbortController | null>(null);
  const [projectCreating, setProjectCreating] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<{ loading: boolean; libraries: LibraryEntry[] | null; kits: HomeKit[] | null; errors: string[] }>({ loading: false, libraries: null, kits: null, errors: [] });
  const [reload, setReload] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const finish = useRef((libraries: boolean) => { if (libraries && onOpenLibraries) onOpenLibraries(); else onClose(); });
  finish.current = libraries => { if (libraries && onOpenLibraries) onOpenLibraries(); else onClose(); };

  useEffect(() => {
    search.current?.focus();
    return () => {
      creation.current?.abort();
      document.querySelector<HTMLElement>("[data-jav-home-trigger]")?.focus();
    };
  }, []);

  useEffect(() => {
    if (!pending) return;
    if (hasDocument && docId === pending.id) { finish.current(pending.libraries); return; }
    const fail = (text: string) => { pendingRef.current = null; setPending(null); setMessage(text); };
    if (!connected || (serverError && serverError !== pending.previousError)) {
      fail(!connected ? "Se perdió la conexión. Puedes volver al editor o intentar abrir el proyecto cuando se restablezca." : serverError!);
      return;
    }
    const timer = setTimeout(() => fail("No se confirmó la apertura. Comprueba la conexión antes de volver a intentarlo."), 10_000);
    return () => clearTimeout(timer);
  }, [pending, docId, hasDocument, connected, serverError]);

  useEffect(() => {
    if (view !== "systems" || !connected || !docId) return;
    let cancelled = false;
    const controller = new AbortController();
    setCatalog(previous => ({ ...previous, loading: true, errors: [] }));
    void Promise.allSettled([listLibraries(), loadHomeKits(controller.signal)]).then(([libraries, kits]) => {
      if (cancelled) return;
      const errors = [libraries, kits].flatMap(result => result.status === "rejected" ? [result.reason instanceof Error ? result.reason.message : "No se pudo leer el catálogo."] : []);
      setCatalog({ loading: false, libraries: libraries.status === "fulfilled" ? libraries.value.available : null, kits: kits.status === "fulfilled" ? kits.value : null, errors });
    });
    return () => { cancelled = true; controller.abort(); };
  }, [view, connected, docId, reload]);

  const rows = useMemo(() => projectRows(documents, recent, query, view === "projects" ? "projects" : "recent"), [documents, recent, query, view]);
  const shown = view === "recent" && !query.trim() ? rows.slice(0, 6) : rows;
  const continueProject = view === "recent" && !query.trim() ? shown[0] : undefined;
  const galleryProjects = continueProject ? shown.slice(1) : shown;
  const continueDate = continueProject ? documentDate(continueProject, recent) : null;
  const systems = (catalog.libraries ?? []).filter(item => searchMatches(item.name, query));
  const kits = (catalog.kits ?? []).filter(item => searchMatches(item.name + " " + item.description, query));
  const featured = query.trim() ? kits : kits.filter(kit => ["jav", "arc", "shadcn"].includes(kit.id));
  const otherKits = query.trim() ? [] : kits.filter(kit => !["jav", "arc", "shadcn"].includes(kit.id));
  const busy = !!pending || !!creating || projectCreating || uncertain;
  const open = (id: string, libraries = false) => {
    const state = useEditor.getState();
    if (pendingRef.current || (!state.connected && id !== state.docId)) return;
    if (id === state.docId && state.doc) { finish.current(libraries); return; }
    if (!state.connected) return;
    setMessage(null);
    const next = { id, previousError: state.error, libraries };
    pendingRef.current = next;
    setPending(next);
    openDocument(id);
  };
  const create = async (template: string, name: string, libraries: boolean) => {
    if (creation.current || pendingRef.current || uncertain || !useEditor.getState().connected) return;
    const controller = new AbortController();
    creation.current = controller;
    setCreating(template);
    setMessage(null);
    try {
      const { id } = await createDocumentConfirmed(name, template, controller.signal);
      if (!controller.signal.aborted) open(id, libraries);
    } catch (error) {
      if (!controller.signal.aborted) { setMessage(error instanceof Error ? error.message : "No se pudo crear el proyecto."); setUncertain(error instanceof DocumentCreationError && error.uncertain); }
    } finally {
      if (creation.current === controller) { creation.current = null; setCreating(null); }
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    if (event.key === "Escape") {
      event.preventDefault(); event.stopPropagation();
      if (!creating && !projectCreating) onClose();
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
    setView(next);
    setQuery("");
  };
  const kitCard = (kit: HomeKit) => <li key={kit.id} className={styles.kitCard}>
    <div className={styles.kitPreview} aria-hidden><DocumentPreview kitId={kit.id} /></div>
    <div className={styles.kitBody}>
      <div className={styles.kitCopy}><h3>{kit.name}</h3><p title={kit.description}>{kit.description}</p></div>
      <Button size="sm" variant="secondary" data-home-kit={kit.id} aria-label={`Crear proyecto con ${kit.name}`} disabled={!connected || busy} onClick={() => void create(kit.id, `Proyecto · ${kit.name}`, true)}>Usar este sistema<ArrowUpRight size={13} aria-hidden /></Button>
    </div>
  </li>;

  return <div ref={root} role="dialog" aria-modal="true" aria-labelledby="jav-home-title" data-jav-home="" onKeyDown={onKeyDown} className={styles.root}>
    <header className={`jav-home-titlebar ${styles.titlebar}`}>
      <div className={styles.brand}><img src="/brand/jav-design-64.png" alt="" width={28} height={28} draggable={false} /><span>Jav Design</span></div>
      {hasDocument && <Button size="sm" variant="ghost" type="button" disabled={!!creating || projectCreating} onClick={onClose}><ArrowLeft size={14} aria-hidden />Volver al editor<kbd>Esc</kbd></Button>}
    </header>
    <div className={styles.workspace}>
      <aside className={styles.sidebar} aria-label="Espacio de trabajo">
        <div className={styles.workspaceName}><span>ESPACIO DE TRABAJO</span><strong>Mi espacio de diseño</strong></div>
        <nav className={styles.navigation} aria-label="Navegación de Inicio">
          {VIEWS.map(item => <button key={item.id} type="button" aria-label={item.label} aria-current={view === item.id ? "page" : undefined} disabled={!!creating || projectCreating} onClick={() => changeView(item.id)}><item.icon size={16} aria-hidden /><span>{item.label}</span>{item.id === "projects" && <small>{documents.length}</small>}</button>)}
        </nav>
        <div className={styles.sidebarNote}><FolderOpen size={15} aria-hidden /><div><strong>Archivos locales</strong><p>Tus proyectos permanecen en este equipo.</p></div></div>
        <div className={styles.footer}><Button size="sm" variant="ghost" disabled={!!creating || projectCreating} onClick={() => { onClose(); requestAnimationFrame(() => useEditor.setState({ shortcutsOpen: true })); }}><Keyboard size={14} aria-hidden />Atajos de teclado</Button><span>Jav Design · Espacio local</span></div>
      </aside>
      <main ref={main} className={styles.main}>
        <div className={styles.content}>
          <div className={styles.heading}>
            <div><h1 id="jav-home-title">{COPY[view].title}</h1><p>{COPY[view].description}</p></div>
            <div className={styles.primaryActions}>
              {view === "systems" ? <Button size="sm" variant="primary" disabled={!connected || busy} aria-label="Crear sistema de diseño" onClick={() => void create("blank", "Nuevo sistema de diseño", true)}><FilePlus2 size={14} aria-hidden />Nuevo sistema</Button> : <NewDocumentButton label="Nuevo proyecto" disabled={!connected || busy} onCreated={id => open(id)} onPendingChange={setProjectCreating} />}
              <Button size="sm" variant="secondary" disabled={!connected || importing || busy} onClick={() => files.current?.click()}><FileUp size={14} aria-hidden />Importar</Button>
            </div>
          </div>
          <div className={styles.searchRow}><div className={styles.search}><SearchField ref={search} label={view === "systems" ? "Buscar sistemas de diseño" : "Buscar documentos"} aria-label={view === "systems" ? "Buscar sistemas de diseño" : "Buscar documentos"} value={query} onValueChange={setQuery} placeholder={view === "systems" ? "Buscar sistemas o kits…" : "Buscar un proyecto…"} /></div>{view !== "systems" && <span>{rows.length} {rows.length === 1 ? "proyecto" : "proyectos"}</span>}</div>
          <input ref={files} type="file" accept=".jav,.fig" multiple hidden aria-label="Importar documentos desde Inicio" onChange={event => { const selected = [...(event.currentTarget.files ?? [])]; event.currentTarget.value = ""; if (connected && !importing && selected.length) void importDocumentFiles(selected, "menu"); }} />
          {!connected && <p role="status" className={styles.notice}>Sin conexión. Tus proyectos volverán a estar disponibles al reconectar.</p>}
          {(importing || creating || projectCreating || pending) && <p role="status" className={styles.notice}><LoaderCircle size={14} aria-hidden className="animate-spin motion-reduce:animate-none" />{creating || projectCreating ? "Creando proyecto…" : pending ? "Abriendo…" : "Importando documentos…"}</p>}
          {(message || serverError) && <div role="alert" className={`${styles.notice} ${styles.error}`}><p>{message || serverError}</p><Button size="sm" variant="ghost" aria-label="Cerrar aviso de Inicio" onClick={() => { setMessage(null); useEditor.setState({ error: null }); }}><X size={13} aria-hidden /></Button></div>}

          {uncertain && <Button size="sm" variant="secondary" onClick={() => { changeView("projects"); setUncertain(false); }}>Revisar proyectos antes de volver a crear</Button>}

          {view !== "systems" ? <>
            {continueProject && continueDate && <section className={styles.continueProject} aria-label="Continuar proyecto">
              <div className={styles.continuePreview} aria-hidden><DocumentPreview docId={continueProject.id} updatedAt={continueProject.updatedAt} featured /></div>
              <div className={styles.continueContent}>
                <div className={styles.continueEyebrow}><Clock3 size={13} aria-hidden /><span>{recent.some(entry => entry.id === continueProject.id) ? "CONTINUAR PROYECTO" : "PROYECTO MÁS RECIENTE"}</span></div>
                <h2 title={continueProject.name}>{continueProject.name}</h2>
                <p>{continueDate.label} <time dateTime={continueDate.dateTime}>{continueDate.text}</time></p>
                <button type="button" data-home-document={continueProject.id} aria-label={`Abrir ${continueProject.name}`} aria-current={continueProject.id === docId ? "true" : undefined} disabled={busy || (!connected && continueProject.id !== docId)} onClick={() => open(continueProject.id)} className={styles.continueAction}>
                  {pending?.id === continueProject.id ? "Abriendo…" : "Abrir proyecto"}<ArrowUpRight size={15} aria-hidden />
                </button>
              </div>
            </section>}
            <div className={styles.sectionHeading}><h2>{view === "recent" ? "Tu biblioteca reciente" : "Biblioteca de proyectos"}</h2>{view === "recent" && rows.length > 6 && !query.trim() && <button type="button" onClick={() => changeView("projects")}>Ver todos<ArrowRight size={13} aria-hidden /></button>}</div>
            <ul className={styles.projects} aria-label="Documentos disponibles">{galleryProjects.map(item => {
              const date = documentDate(item, recent);
              return <li key={item.id} className={styles.project} data-current={item.id === docId || undefined}>
                <div className={styles.projectPreview} aria-hidden><DocumentPreview docId={item.id} updatedAt={item.updatedAt} /></div>
                <button type="button" data-home-document={item.id} aria-label={`Abrir ${item.name}`} aria-current={item.id === docId ? "true" : undefined} disabled={busy || (!connected && item.id !== docId)} onClick={() => open(item.id)} className={styles.projectLink}>
                  <div className={styles.projectInfo}><h3 title={item.name}>{item.name}</h3><p>{date.label} <time dateTime={date.dateTime}>{date.text}</time></p></div>
                  <ArrowUpRight size={15} aria-hidden />
                </button>
              </li>;
            })}
              {!query.trim() && view === "recent" && <li className={styles.newProjectTile}>
                <div className={styles.newProjectSymbol} aria-hidden><FilePlus2 size={28} strokeWidth={1.2} /></div>
                <div><h3>Un nuevo proyecto</h3><p>Empieza en blanco o elige un kit de diseño.</p></div>
                <NewDocumentButton label="Nuevo proyecto" disabled={!connected || busy} onCreated={id => open(id)} onPendingChange={setProjectCreating} />
              </li>}
            </ul>
            {shown.length === 0 && <div role="status" className={styles.empty}><FolderOpen size={28} strokeWidth={1.25} aria-hidden /><h2>{query.trim() ? "No encontramos ese proyecto" : "Un espacio para tu próxima idea"}</h2><p>{query.trim() ? "Prueba otro nombre o limpia la búsqueda." : "Crea un proyecto o importa un archivo .jav o .fig para empezar."}</p></div>}
            {view === "recent" && !query.trim() && <section className={styles.systemTeaser}><div className={styles.teaserIcon}><Layers size={23} aria-hidden /></div><div><span className={styles.teaserEyebrow}>DISEÑA CON CONSISTENCIA</span><h2>Tus sistemas, cerca de cada proyecto</h2><p>Componentes y estilos compartidos, listos para reutilizar.</p></div><Button size="sm" variant="secondary" onClick={() => changeView("systems")}>Explorar sistemas<ArrowRight size={13} aria-hidden /></Button></section>}
          </> : <>
            {catalog.loading && <p role="status" className={styles.notice}>Cargando sistemas y kits…</p>}
            {catalog.errors.length > 0 && <div role="alert" className={`${styles.notice} ${styles.error}`}><p>{catalog.errors.join(" ")}</p><Button size="sm" variant="ghost" disabled={!connected || catalog.loading} onClick={() => setReload(value => value + 1)}><RefreshCw size={13} aria-hidden />Reintentar</Button></div>}
            <div className={styles.sectionHeading}><h2>Tus sistemas compartidos</h2><span>{catalog.libraries ? systems.length : "—"}</span></div>
            <ul className={styles.systems} aria-label="Sistemas compartidos">{systems.map(item => <li key={`${item.docId}-${item.id}`} className={styles.system}>
              <div className={styles.systemPreview} aria-hidden><DocumentPreview docId={item.docId} updatedAt={item.updatedAt} /></div>
              <button type="button" data-home-library={item.docId} aria-label={`Abrir sistema ${item.name}`} disabled={!connected || busy} onClick={() => open(item.docId, true)} className={styles.systemLink}>
                <div className={styles.systemIcon}><Component size={17} aria-hidden /></div><div><h3>{item.name}</h3><p>{item.units} {item.units === 1 ? "componente compartido" : "componentes compartidos"}{item.duplicate ? " · Revisar origen duplicado" : ""}</p></div><ArrowUpRight size={15} aria-hidden />
              </button>
            </li>)}</ul>
            {catalog.libraries && systems.length === 0 && <div className={styles.systemEmpty}><Component size={24} strokeWidth={1.25} aria-hidden /><div><h3>{query.trim() ? "No hay sistemas que coincidan" : "Tu primer sistema de diseño"}</h3><p>{query.trim() ? "Prueba otra búsqueda o explora los kits de abajo." : "Crea un documento, añade componentes y publícalos desde Librerías para compartirlos entre proyectos."}</p></div></div>}
            <div className={styles.sectionHeading}><div><h2>Bases para nuevos proyectos</h2><p>Kits editables de componentes y estilos. Cada elección crea un proyecto nuevo.</p></div></div>
            <ul className={styles.kits} aria-label="Kits de diseño disponibles">{featured.map(kitCard)}</ul>
            {otherKits.length > 0 && <details className={styles.moreKits}><summary>Más sistemas de base <span>{otherKits.length}</span></summary><ul className={styles.kits}>{otherKits.map(kitCard)}</ul></details>}
            {catalog.kits && kits.length === 0 && <p role="status" className={styles.notice}>No hay kits que coincidan con la búsqueda.</p>}
          </>}
        </div>
      </main>
    </div>
  </div>;
}
