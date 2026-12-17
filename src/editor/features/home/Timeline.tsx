import { ArrowLeft, ArrowRight, ArrowUpRight, Copy, Ellipsis, FilePlus2, HardDrive, LayoutTemplate, Pencil, Pin, PinOff, Play, Plus, Upload } from "lucide-react";
import { memo, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Popover } from "../../ui/Popover.tsx";
import { DocumentPreview } from "./DocumentPreview.tsx";
import { dayLabel, placeGroups, savedLabel, timelineGroups, type Range, type timelineWindow } from "./timelineModel.ts";
import type { ProjectSummary } from "./useHomeSummary.ts";
import { matchGroups, type SearchHit } from "./search/searchModel.ts";
import { TimelineMatch } from "./search/TimelineMatch.tsx";
import css from "./Timeline.module.css";

type WindowData = ReturnType<typeof timelineWindow>;
interface TimelineProps {
  creation?: ReactNode;
  results?: { query: string; hits: SearchHit[]; cursor: number; open: (hit: SearchHit) => void };
  data: WindowData; today: number; selected: number; select: (index: number) => void;
  range: Range; changeRange: (range: Range) => void; details?: ProjectSummary[];
  loading: boolean; empty: boolean; busy: boolean; pinned: readonly string[];
  open: (id: string, present?: boolean) => void; togglePin: (id: string) => void;
  duplicate: (id: string) => void; create: () => void; importFiles: () => void; showProjects: () => void;
}

const Ruler = memo(function Ruler({ data, today }: { data: WindowData; today: number }) {
  const todayX = (today - data.start) / data.days * 100;
  return <div className={css.ruler} aria-hidden data-short={data.days === 28}>
      {data.ticks.map((tick, i) => <span key={i} style={{ left: i * 100 / data.ticks.length + "%" }}>{tick}</span>)}
      <div className={css.today} style={{ left: todayX + "%" }}><strong>Hoy · {dayLabel(today)}</strong></div>
  </div>;
});

function Empty({ create, importFiles, busy }: Pick<TimelineProps, "create" | "importFiles" | "busy">) {
  return <div className={css.empty}>
    <div><h3>Aún no has guardado ningún proyecto</h3>
      <p>Cada proyecto que crees o importes cuelga de esta línea, en el día en que lo guardas.<br />El primero aparecerá a la derecha, en Hoy.</p>
      <ol>{([
        [LayoutTemplate, "Elige cómo empezar", "En blanco, Arc UI o shadcn/ui"],
        [Pencil, "Ponle nombre", "Cámbialo cuando quieras"],
        [HardDrive, "Se guarda solo", "Autoguardado local"],
      ] as const).map(([Icon, title, copy], i) => <li key={title}><div><Icon size={14} />Paso {i + 1}</div><strong>{title}</strong>{copy}</li>)}</ol>
    </div>
    <div className={css.first}><span className={css.frameName}>Sin título — 1440 × 900</span><FilePlus2 size={18} /><h4>Tu primer proyecto</h4>
      <span>Suelta un archivo .jav o .fig o empieza desde cero</span>
      <div><button disabled={busy} onClick={create}><Plus size={14} />Crear proyecto</button><button disabled={busy} onClick={importFiles}><Upload size={14} />Importar</button></div>
      <div className={css.caption}><strong>Se clavará en Hoy</strong>En cuanto lo guardes por primera vez</div>
    </div>
  </div>;
}

function Actions({ id, props }: { id: string; props: TimelineProps }) {
  const { open, duplicate, busy, pinned, togglePin, showProjects } = props;
  const fixed = pinned.includes(id);
  return <div className={css.actions}>
    <button onClick={() => open(id)} disabled={busy}><ArrowUpRight size={14} />Abrir</button>
    <button onClick={() => duplicate(id)} disabled={busy}><Copy size={14} />Duplicar</button>
    <button onClick={() => open(id, true)} disabled={busy}><Play size={14} />Presentar</button>
    <Popover label="Opciones del proyecto" side="top" className="min-w-44" trigger={() => <button aria-label="Más opciones del proyecto" disabled={busy}><Ellipsis size={14} /></button>}>
      {close => <div className="grid gap-1 text-xs">
        <button className="jav-action flex items-center gap-2 rounded-lg p-2" role="menuitem" onClick={() => { close(); togglePin(id); }}>{fixed ? <PinOff size={14} /> : <Pin size={14} />}{fixed ? "Desfijar" : "Fijar proyecto"}</button>
        <button className="jav-action rounded-lg p-2 text-left" role="menuitem" onClick={() => { close(); showProjects(); }}>Ver todos los proyectos</button>
      </div>}
    </Popover>
  </div>;
}

function Skeleton() {
  return <div role="status" aria-label="Leyendo proyectos" className={css.skeleton}>
    <div><i /><i /><i /><i /><span /><span /></div>
    <div><i /><span /><span /></div>
    <div><i /><span /><span /></div>
  </div>;
}

export function Timeline(props: TimelineProps) {
  const { data, today, selected, select, range, changeRange, details, loading, empty, busy, open } = props;
  const stage = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(1144);
  useLayoutEffect(() => {
    const element = stage.current!;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver(([entry]) => { if (entry) setWidth(entry.contentRect.width); });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const { results } = props;
  const groups = results?.hits.length
    ? matchGroups(data.visible, results.hits, results.cursor)
    : timelineGroups(data.visible, selected).map(group => ({ ...group, hit: undefined, matchedCount: 0 }));
  const capacity = width >= 900 ? 3 : width >= 700 ? 2 : 1;
  const current = groups.find(group => group.hit?.rank === (results?.cursor ?? 0) + 1) ?? groups.find(group => group.active);
  const neighbor = groups.find(group => group !== current);
  const placed = placeGroups(groups.filter(group => capacity === 3 || group === current || (capacity === 2 && group === neighbor)), data, width);
  const gap = placed.map((item, i) => {
    const prev = placed[i + 1];
    if (!prev) return null;
    const days = item.oldest.day - prev.newest.day;
    const space = item.x - (prev.x + prev.w);
    return space > 124 && days > 1 ? <span key={i} className={css.gap} style={{ left: prev.x + prev.w, width: space }}>{days} días sin cambios</span> : null;
  });
  return <section ref={stage} className={css.stage} aria-label="Línea de tiempo" aria-busy={loading} data-creating={!!props.creation} inert={!!results && !results.hits.length}>
    <div className={css.legend}><h2>{results ? results.hits.length ? `Resultados para «${results.query}»` : "Sin coincidencias" : "Línea de tiempo"}</h2>
      <p>{results ? results.hits.length ? "Las coincidencias quedan encendidas en la línea · ↑ ↓ para recorrerlas" : `Ningún proyecto de la línea contiene «${results.query}»` : empty ? "Vacía por ahora · el primer proyecto se clavará en Hoy" : "Cada proyecto cuelga del día en que lo guardaste"}</p>
      {!empty && <div className={css.period} role="group" aria-label="Intervalo">
        {([28, 56, "all"] as const).map(value => <button key={value} aria-pressed={range === value} disabled={loading || busy} onClick={() => changeRange(value)}>{value === "all" ? "Todo" : value / 7 + " sem"}</button>)}
      </div>}
    </div>
    <Ruler data={data} today={today} />
    {props.creation}
    {props.creation && !placed.length ? null : loading ? <Skeleton /> : empty ? <Empty {...props} /> : !placed.length ? <div className={css.noMatch} role="status">Sin proyectos con fecha en este intervalo<button onClick={range === "all" ? props.showProjects : () => changeRange("all")}>Ver todos</button></div> : <>
      {capacity === 3 && !results && gap}
      {!results && capacity < 3 && data.visible.length > 1 && <div className={css.arrows}>
        <button aria-label="Proyecto anterior" disabled={busy || selected === data.visible.length - 1} onClick={() => select(selected + 1)}><ArrowLeft size={14} /></button>
        <button aria-label="Proyecto siguiente" disabled={busy || selected === 0} onClick={() => select(selected - 1)}><ArrowRight size={14} /></button>
      </div>}
      {/* El primer destino de teclado es el seleccionado aunque su última edición sea anterior. */}
      {placed.toSorted((a, b) => Number(b.active) - Number(a.active)).map(({ active, index, covers, newest, oldest, count, x: left, w: cardWidth, hit, matchedCount }) => {
        const doc = hit?.doc ?? data.visible[index]!;
        const info = details?.find(item => item.id === doc.id && Date.parse(item.updatedAt) === Date.parse(doc.updatedAt));
        const stacked = count > 1;
        const title = stacked && hit ? `${matchedCount} de ${count} coincide` : stacked ? count + " proyectos" : doc.name;
        const from = dayLabel(oldest.day), to = dayLabel(newest.day);
        const period = newest.day - oldest.day < 31 && from.split(" ")[1] === to.split(" ")[1] ? from.split(" ")[0] : from;
        const caption = stacked && hit ? doc.name + " · " + savedLabel(doc.updatedAt, today, false) : stacked ? (oldest.day === newest.day ? to : period + "–" + to) + " · " + count + " guardados"
          : [savedLabel(doc.updatedAt, today), active && info?.pages != null && info.pages + (info.pages === 1 ? " página" : " páginas"), info?.screens != null && info.screens + (info.screens === 1 ? " pantalla" : " pantallas")].filter(Boolean).join(" · ");

        return <div key={doc.id} className={css.card} data-active={active} data-result={results ? hit ? "hit" : "muted" : undefined} data-pile={!!hit && stacked} data-selected={!!hit && hit.rank === results!.cursor + 1} style={{ width: cardWidth, left, height: Math.round(cardWidth / 1.6) }}>
          {covers.map((cover, i) => {
            const pin = 32 + Math.min(1, (cover.day - data.start) / data.days) * (width - 64);
            const offset = pin - left;
            const anchor = Math.min(cardWidth * (1 - i * .08) - i * 3, Math.max(-i * 3, offset));
            return <div key={cover.id} className={css.layer} style={{ zIndex: 4 - i }}>
              <i className={css.stem} style={{ left: offset, height: 52 + i * 22 }}>
                <b style={{ left: Math.min(0, anchor - offset), width: Math.abs(anchor - offset) }} />
              </i>
              <div className={css.board} style={i ? { width: (100 - i * 8) + "%", left: -i * 3, bottom: i * 22, transform: "rotate(" + [0,-1,1,-2][i] + "deg)" } : undefined}>
                <DocumentPreview docId={cover.id} updatedAt={cover.updatedAt} featured={active} />
              </div>
            </div>;
          })}
          {active && !props.creation && !results && <>
            <span className={css.frameName}>{doc.name}{info?.width && info.height ? " — " + info.width + " × " + info.height : ""}</span>
            <span className={css.handles} aria-hidden><i /><i /><i /><i /></span>
          </>}
          {results && !hit && <div className={css.caption}><strong>{title}</strong>{caption}</div>}
          {(!results || hit) && (!active || !props.creation) && <button className={css.select} type="button" data-home-document={doc.id} aria-label={active || hit ? "Abrir " + doc.name : "Seleccionar " + title} disabled={busy} onClick={() => hit ? results!.open(hit) : active ? open(doc.id) : select(index)}>
            {hit && <TimelineMatch hit={hit} query={results!.query} />}
            <span className={css.caption} title={caption}><strong title={title}>{title}</strong>{caption}</span>
          </button>}
          {active && !props.creation && !results && <Actions id={doc.id} props={props} />}
        </div>;
      })}
    </>}
  </section>;
}
