import { ArrowRight, CornerDownLeft, History, Plus, Search } from "lucide-react";
import { useMemo, useRef, type KeyboardEvent } from "react";
import type { HomeDocument } from "../homeModel.ts";
import { DocumentPreview } from "../DocumentPreview.tsx";
import { savedLabel } from "../timelineModel.ts";
import { findProjects, SCOPES } from "./searchModel.ts";
import type { ProjectSearch } from "./useProjectSearch.ts";
import css from "./Search.module.css";

interface Props {
  state: ProjectSearch;
  recent: HomeDocument[];
  today: number;
  apply: (value: string) => void;
  clear: () => void;
  open: (id: string) => void;
  create: () => void;
  disabled: boolean;
}

const countText = (count: number) => count + (count === 1 ? " proyecto" : " proyectos");

function Thumbnail({ doc }: { doc: HomeDocument }) {
  return <span className={css.thumb}><DocumentPreview docId={doc.id} updatedAt={doc.updatedAt} /></span>;
}

function Coverage({ state }: Pick<Props, "state">) {
  if (state.loading) return <span role="status">Buscando…</span>;
  if (!state.failed && state.model.complete) return null;
  return <button type="button" className={css.warning} onClick={state.retry}>
    {state.failed ? "Solo nombres y fechas" : "Índice parcial"} · Reintentar
  </button>;
}

function Palette({ state, recent, today, apply, clear, open, disabled }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const history = useMemo(() => state.history.map(term => ({ term, count: findProjects(state.model, term, state.scope).length })),
    [state.history, state.model, state.scope]);
  const projects = recent.slice(0, 3);
  const total = history.length + projects.length;
  const selected = state.position % (total || 1);
  const choose = (index: number) => {
    const item = history[index];
    const doc = projects[index - history.length];
    if (item) apply(item.term);
    else if (doc && !disabled) open(doc.id);
  };
  function keys(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") clear();
    else if (event.key === "Tab" && !event.altKey) {
      state.cycle(event.shiftKey ? -1 : 1);
      input.current?.focus();
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      state.move(total, event.key === "ArrowUp" ? -1 : 1);
    } else if (event.key === "Enter" && event.target === input.current) choose(selected);
    else return;
    event.stopPropagation();
    event.preventDefault();
  }
  return <div role="dialog" aria-label="Buscar en el espacio de diseño" className={css.palette} data-search-palette="" onKeyDown={keys}>
    <div className={css.input}>
      <Search size={18} aria-hidden />
      <input ref={input} autoFocus maxLength={120} autoComplete="off" aria-label="Buscar proyectos, páginas o componentes"
        placeholder="Busca proyectos, páginas o componentes" onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={event => { composing.current = false; apply(event.currentTarget.value); }}
        onChange={event => { if (!composing.current) apply(event.currentTarget.value); }} />
      <button onClick={clear} aria-label="Cerrar búsqueda"><kbd>Esc</kbd></button>
    </div>
    <div className={css.scopes} role="group" aria-label="Ámbito de búsqueda">
      {SCOPES.map(({ id, name }) => <button key={id} aria-pressed={state.scope === id}
        onClick={() => { state.chooseScope(id); input.current?.focus(); }}>{name}
        <small>{(state.loading || state.failed) && (id === "page" || id === "component") ? "…" : state.model.counts[id]}</small>
      </button>)}
    </div>
    <div className={css.columns}>
      <div><div className={css.head}>Búsquedas recientes
        {!!history.length && <button onClick={() => { state.clearHistory(); state.rewind(); input.current?.focus(); }}>Borrar</button>}
      </div>
        {!history.length && <p className={css.empty}>Aún no hay búsquedas recientes.</p>}
        {history.map(({ term, count }, i) => <button key={term} className={css.row} data-current={selected === i} onClick={() => choose(i)}>
          <History size={16} /><span><strong>{term}</strong>{state.loading ? "Buscando…" : countText(count)}</span>
          {selected === i && <CornerDownLeft size={14} />}
        </button>)}
      </div>
      <div><div className={css.head}>Abrir de nuevo</div>
        {!projects.length && <p className={css.empty}>Aún no hay proyectos.</p>}
        {projects.map((doc, i) => <button key={doc.id} className={css.row} data-current={selected === i + history.length} disabled={disabled} onClick={() => open(doc.id)}>
          <Thumbnail doc={doc} /><span><strong>{doc.name}</strong>{savedLabel(doc.updatedAt, today)}</span>
        </button>)}
      </div>
    </div>
    <div className={css.footer}>
      <span><kbd>↑ ↓</kbd> navegar</span><span><kbd>↵</kbd> abrir</span><span><kbd>Tab</kbd> cambiar ámbito</span>
      <Coverage state={state} />
    </div>
  </div>;
}

function NoResults({ state, apply, clear, create, today, disabled }: Props) {
  const projects = state.model.rows.slice(0, 6).reverse();
  const scope = SCOPES.find(item => item.id === state.scope)!;
  const complete = state.model.complete && !state.failed;
  return <section className={css.noResults} aria-label="Sin resultados" data-search-empty="">
    <div className={css.echo}>
      <div><h2 title={state.query}>«{state.query}»</h2><span>0 coincidencias</span></div>
      <p role="status">{state.outsideRange ? <button className={css.warning} onClick={() => state.filterRange("all")}>Hay coincidencias fuera del intervalo. Ver todo</button> : !complete ? "No hay coincidencias en la parte disponible del índice." :
        scope.id === "all" ? "No aparece en nombres, páginas ni componentes de tus proyectos." : "Sin coincidencias en " + scope.name.toLowerCase() + "."}</p>
    </div>
    <div>
      <div className={css.head}>Dónde busqué<small>{complete ? state.model.rows.length + " de " + countText(state.model.rows.length) : <Coverage state={state} />}</small></div>
      <div className={css.strip}>{projects.map(({ doc }) => <div key={doc.id} title={doc.name}>
        <Thumbnail doc={doc} /><div>{savedLabel(doc.updatedAt, today, false)}<b>0</b></div>
      </div>)}</div>
    </div>
    <div className={css.suggestions}><div className={css.head}>Prueba con</div>
      {state.alternatives.map(({ term, hits }, i) => {
        const first = hits[0]?.doc;
        return <button key={term} className={css.row} data-current={state.position === i} onClick={() => apply(term)}>
          <Search size={14} /><strong>{term}</strong>
          <span>{first && (hits.length === 1 ? first.name : countText(hits.length))} {first && "· " + savedLabel(first.updatedAt, today, false)}</span>
          {i === state.position ? <CornerDownLeft size={14} /> : <ArrowRight size={14} />}
        </button>;
      })}
      {!state.alternatives.length && <p>Prueba con otro ámbito o crea un proyecto.</p>}
    </div>
    <div className={css.actions}><span>Busca también por fecha: «nov»</span>
      <button onClick={clear}>Limpiar<kbd>Esc</kbd></button>
      <button disabled={disabled} onClick={create} title={state.query}><Plus size={14} /><span>Crear proyecto «{state.query}»</span></button>
    </div>
  </section>;
}

export function SearchLayers(props: Props) {
  const { state, clear } = props;
  if (!state.palette && !state.empty) return null;
  return <div className={css.shade} data-empty={state.empty} onClick={event => { if (event.target === event.currentTarget) clear(); }}>
    {state.palette ? <Palette {...props} /> : <NoResults {...props} />}
  </div>;
}
