import { BookOpen, CheckCircle2, Component, FileDown, Plus, Share2, X } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { HomeSystemReply } from "../../../core/library/homeSystem.ts";
import { listLibraries, onLibraryChanged, requestHomeSystem, UnconfirmedSystemRequest } from "../../services/net.ts";
import type { LibraryEntry } from "../../state/libraries.ts";
import { DocumentPreview } from "./DocumentPreview.tsx";
import { loadHomeKits, type HomeKit } from "./homeCatalog.ts";
import { searchMatches } from "./homeModel.ts";
import { filterCatalog, FILTERS, quantity, SAMPLES, type SystemFilter } from "./systems/catalog.ts";
import { Specimen } from "./systems/Specimens.tsx";
import { SystemModal } from "./systems/SystemModal.tsx";
import css from "./systems/Catalog.module.css";
import modal from "./systems/Modal.module.css";

const SystemDrawer = lazy(() => import("./systems/SystemDrawer.tsx"));
const ImportSystem = lazy(() => import("./systems/ImportSystem.tsx"));
export type SystemImport = { files?: File[]; kit?: HomeKit };
export type Imported = Extract<HomeSystemReply, { kind: "imported" }>;
type Props = {
  query: string; connected: boolean; busy: boolean; docId: string;
  open: (id: string, libraries: boolean) => void;
  create: (template: string, name: string, libraries: boolean) => Promise<void>;
  setSubtitle: (text: string) => void; setBusy: (busy: boolean) => void;
  source: SystemImport | null; setSource: (source: SystemImport | null) => void;
  resetSearch: () => void; uncertain: (text: string) => void;
};
const reason = (error: unknown) => error instanceof Error ? error.message : "No se pudo completar la operación.";

function useCatalog(connected: boolean, docId: string) {
  const [kits, setKits] = useState<HomeKit[]>();
  const kitsReady = useRef(false);
  const [libraries, setLibraries] = useState<LibraryEntry[]>();
  const [reload, setReload] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const unsubscribe = onLibraryChanged(() => {
      clearTimeout(timer);
      timer = setTimeout(() => setReload(value => value + 1), 250);
    });
    return () => { clearTimeout(timer); unsubscribe(); };
  }, []);
  useEffect(() => {
    if (!connected || !docId) return;
    const controller = new AbortController();
    setLoading(true);
    setErrors([]);
    const requests = [listLibraries().then(result => {
      if (!controller.signal.aborted) setLibraries(result.available);
    })];
    if (!kitsReady.current) requests.push(loadHomeKits(controller.signal).then(result => {
      if (!controller.signal.aborted) { kitsReady.current = true; setKits(result); }
    }));
    void Promise.allSettled(requests).then(results => {
      if (controller.signal.aborted) return;
      setErrors(results.flatMap(result => result.status === "rejected" ? [reason(result.reason)] : []));
      setLoading(false);
    });
    return () => controller.abort();
  }, [connected, docId, reload]);
  return { kits, libraries, errors, loading, refresh: () => setReload(value => value + 1) };
}

export default function HomeSystems({ query, connected, busy, docId, open, create, setSubtitle, setBusy, source, setSource, resetSearch, uncertain }: Props) {
  const { kits, libraries, errors, loading, refresh } = useCatalog(connected, docId);
  const [filter, setFilter] = useState<SystemFilter>("all");
  const [detail, setDetail] = useState<HomeKit>();
  const [help, setHelp] = useState(false);
  const [success, setSuccess] = useState<Imported>();
  const [undoing, setUndoing] = useState(false);
  const [failure, setFailure] = useState("");
  const locked = useRef(false);
  const disabled = busy || !connected;
  const systems = useMemo(() => (libraries ?? []).filter(item => searchMatches(item.name, query))
    .sort((a,b) => Number(b.docId === success?.docId) - Number(a.docId === success?.docId)), [libraries, query, success]);
  const { featured, tiles, counts } = useMemo(() => filterCatalog(kits ?? [], query, filter), [kits, query, filter]);
  const skeleton = loading && !kits;
  const total = libraries?.length;
  useEffect(() => {
    const bases = kits ? quantity(featured.length, "base") + (featured.length === 1 ? " destacada" : " destacadas") + " · " + counts.all + " más para empezar" : "Leyendo sistemas y kits…";
    setSubtitle(query.trim() ? quantity(systems.length + featured.length + tiles.length, "resultado") + " para «" + query.trim() + "»"
      : total ? quantity(total, "sistema") + (total === 1 ? " tuyo" : " tuyos") + " · " + bases : bases + (total === 0 && kits ? " · aún no has compartido ninguno" : ""));
  }, [kits, total, featured.length, counts.all, query, systems.length, tiles.length, setSubtitle]);
  useEffect(() => {
    if (!success) return;
    if (!connected) { setSuccess(undefined); return; }
    const timer = setTimeout(() => setSuccess(undefined), 600_000);
    return () => clearTimeout(timer);
  }, [success, connected]);

  function launch(kit: HomeKit) {
    setDetail(undefined);
    void create(kit.id, "Proyecto · " + kit.name, true);
  }
  async function act(request: { action: "use"; docId: string; name: string } | { action: "undo"; token: string }) {
    if (disabled || locked.current) return;
    locked.current = true;
    setBusy(true);
    setUndoing(request.action === "undo");
    setFailure("");
    try {
      const result = await requestHomeSystem(request);
      if (result.kind === "created") open(result.docId, true);
      if (result.kind === "undone") { setSuccess(undefined); refresh(); }
    } catch (error) {
      if (error instanceof UnconfirmedSystemRequest) { setSuccess(undefined); uncertain(error.message); refresh(); }
      else setFailure(reason(error));
    } finally {
      locked.current = false;
      setBusy(false);
      setUndoing(false);
    }
  }
  const launchLibrary = (item: Pick<LibraryEntry, "name" | "docId">) => void act({ action: "use", docId: item.docId, name: ("Proyecto · " + item.name).slice(0,120) });
  const showImport = () => { setFailure(""); setSource({}); };
  return <>
    {!!errors.length && <p role="alert" className={css.error}>{errors.join(" ")} <button onClick={refresh} disabled={disabled || loading}>Reintentar</button></p>}
    {failure && <p role="alert" className={css.error}>{failure}<button onClick={() => setFailure("")}>Cerrar</button></p>}
    {!systems.length ? <section className={css.strip} aria-busy={skeleton || (!libraries && loading)}>
      <span><Component size={16} /></span>
      {skeleton || (!libraries && loading) ? <div className={css.stub}><i /><i /></div> : <div><h2>Tus sistemas compartidos <b>{libraries ? systems.length : "—"}</b></h2>
        <p>{query.trim() ? "No hay sistemas compartidos que coincidan." : "Publica componentes desde Librerías en cualquier proyecto y aparecerán aquí para usarlos en todos."}</p></div>}
      <button className={css.action} onClick={() => setHelp(true)}><BookOpen size={14} />Cómo publicar</button>
    </section> : <section className={css.shared} data-shared-systems="">
      <div><h2>Tus sistemas <b>{systems.length}</b></h2><p>Importados o publicados</p></div>
      <ul aria-label="Sistemas compartidos">{systems.map(item => {
        const recent = success?.docId === item.docId;
        return <li key={item.docId} data-new={recent}>
          <div className={css.thumb}><DocumentPreview docId={item.docId} updatedAt={item.updatedAt} /></div>
          <button className={css.library} data-home-library={item.docId} aria-label={"Abrir sistema " + item.name} disabled={disabled} onClick={() => open(item.docId,true)}>
            <strong>{item.name}{recent && <b>Nuevo</b>}</strong><span>{quantity(item.units)}{recent && " · " + quantity(success.groups,"grupo")}</span>
            <span>{item.duplicate ? "Revisar origen duplicado" : recent && success.linked ? quantity(success.linked,"dependencia") + " incluida" + (success.linked > 1 ? "s" : "") : "Abrir en Librerías"}</span>
          </button>
          <button className={css.action} disabled={disabled || item.duplicate} onClick={() => launchLibrary(item)}><Plus size={14} />Usar</button>
        </li>;
      })}</ul>
      <button className={css.another} disabled={disabled} onClick={showImport}><FileDown size={16} />Importar otro sistema<kbd>⌘I</kbd></button>
      <button className={css.publish} onClick={() => setHelp(true)}><Share2 size={16} /><span>Publica desde Librerías<small>Comparte tus componentes</small></span></button>
    </section>}
    {(skeleton || !!featured.length) && <>
      <div className={css.heading}><div><h2>Bases para nuevos proyectos</h2><p>Librerías de componentes. Cada una crea un proyecto nuevo con sus componentes editables.</p></div></div>
      <ul className={css.featured} aria-label="Kits de diseño disponibles">
        {skeleton ? <Skeleton count={3} /> : featured.map(kit => {
          const sample = SAMPLES[kit.id]!;
          return <li key={kit.id}>
            <button className={css.preview} data-system-preview={kit.id} aria-label={"Vista previa de " + kit.name} onClick={() => setDetail(kit)}>
              <Specimen id={kit.id} /><span className={css.title}>{kit.name}<b>{quantity(sample.count)}</b></span>
              <span className={css.description}>{sample.description}</span>
            </button>
            <div className={css.use}><span>{sample.caption}</span><button className={css.action} data-home-kit={kit.id} aria-label={"Crear proyecto con " + kit.name} disabled={disabled} onClick={() => launch(kit)}><Plus size={14} />Usar este sistema</button></div>
          </li>;
        })}
      </ul>
    </>}
    {(skeleton || counts.all > 0) && <>
      <div className={css.heading}><div><h2>Más sistemas de base</h2>
        <p>{skeleton ? "Preparando muestras…" : [quantity(counts.all,"librería"), quantity(counts.complete,"completa"), quantity(counts.arc,"módulo") + " de Arc",quantity(counts.guides,"guía") + " de referencia"].join(" · ")}</p></div>
        <div className={css.filters} role="group" aria-label="Filtrar sistemas">{(Object.keys(FILTERS) as SystemFilter[]).map(key =>
          <button key={key} data-system-filter={key} disabled={skeleton} aria-pressed={filter === key} onClick={() => setFilter(key)}>{FILTERS[key]}<span>{skeleton ? "–" : counts[key]}</span></button>)}</div>
      </div>
      <ul className={css.tiles} aria-label="Más sistemas de base">{skeleton ? <Skeleton count={12} /> : tiles.map(kit =>
        <li key={kit.id}><button data-system-tile={kit.id} onClick={() => setDetail(kit)}><Specimen id={kit.id} /><strong>{kit.name}</strong><span>{SAMPLES[kit.id]?.caption ?? kit.description}</span></button></li>)}</ul>
      {!skeleton && !tiles.length && <p role="status">No hay sistemas en esta categoría. <button onClick={() => setFilter("all")}>Mostrar todos</button></p>}
    </>}
    {kits && !counts.all && !featured.length && <p role="status">No hay kits que coincidan con la búsqueda.</p>}
    {success && <aside className={css.toast} data-system-success="">
      <CheckCircle2 size={30} /><div><h2 role="status">{success.name} está en Tus sistemas</h2><p>{quantity(success.units)} {success.units === 1 ? "listo" : "listos"} para insertar</p></div>
      <button onClick={() => setSuccess(undefined)} aria-label="Cerrar confirmación"><X size={15} /></button>
      <footer><button disabled={disabled} onClick={() => launchLibrary(success)}>Nuevo proyecto con {success.name}</button>
        <button disabled={disabled} onClick={() => void act({action:"undo",token:success.undoToken})}>{undoing ? "Comprobando proyectos…" : "Deshacer"}</button></footer>
    </aside>}
    {help && <SystemModal kind="help" close={() => setHelp(false)}>
      <header className={modal.header}><div><h2 id="system-title">Publicar un sistema</h2></div><button aria-label="Cerrar" className={modal.close} onClick={() => setHelp(false)}><X size={16} /></button></header>
      <ol className={modal.guide}><li>Abre un proyecto y convierte sus elementos en componentes reutilizables.</li><li>En Librerías, publica el documento con un nombre.</li><li>Vuelve a Tus sistemas y pulsa Usar para crear un proyecto vinculado.</li></ol>
      <button className={modal.primary} disabled={disabled} onClick={() => open(docId,true)}>Abrir Librerías del proyecto activo</button>
    </SystemModal>}
    <Suspense fallback={<p role="status">Preparando vista…</p>}>
      {detail && <SystemDrawer kit={detail} close={() => setDetail(undefined)} launchKit={() => launch(detail)} disabled={disabled}
        copy={() => { setSource({ kit: detail }); setDetail(undefined); }} />}
      {source && <ImportSystem source={source} close={() => setSource(null)} uncertain={text => { setSource(null); uncertain(text); refresh(); }}
        done={result => { setSource(null); resetSearch(); setFailure(""); setSuccess(result); refresh(); }} />}
    </Suspense>
  </>;
}

function Skeleton({ count }: { count: number }) {
  return Array.from({length:count}, (_, i) => <li key={i} aria-hidden className={css.stub}><i /><i /><i /><i /></li>);
}
