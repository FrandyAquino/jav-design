import {
  Boxes, ClipboardPaste, Crosshair, Move, Package, PaintBucket, PencilLine, Redo2, Scaling, SquareDashed, SquarePlus, Trash2, Type, Undo2, type LucideIcon,
} from "lucide-react";
import { memo, useCallback, useMemo, useState } from "react";
import { pageById } from "../../../core/model/pages.ts";
import { findResolved } from "../../../core/render/resolve.ts";
import { undo } from "../../services/net.ts";
import { useEditor, type ActivityEntry } from "../../state/store.ts";
import { AgentTimeline } from "./AgentTimeline.tsx";
import { Chips } from "./ExecutionChips.tsx";
import {
  activityCounts, activityKind, authorLabel, clockTime, descriptionParts, filterActivity, groupByDay, sessionSummary, summaryLine,
  type ActivityCategory, type ActivityFilter, type ActivityIcon,
} from "./activityModel.ts";

const PAGE_CHIP_MAX = 24;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const ICONS: Record<ActivityIcon, LucideIcon> = {
  border: SquareDashed, fill: PaintBucket, text: Type, size: Scaling, move: Move, create: SquarePlus, paste: ClipboardPaste,
  delete: Trash2, rename: PencilLine, undo: Undo2, redo: Redo2, kit: Package, edit: Boxes,
};

/** Va a la página de la entrada (si es otra) y selecciona sus nodos que sigan existiendo. */
function locateEntry(a: ActivityEntry) {
  const state = useEditor.getState();
  const target = a.pageId && state.doc && pageById(state.doc, a.pageId) ? a.pageId : null;
  if (target && target !== state.pageId) state.setPage(target);
  const doc = useEditor.getState().doc;
  const ids = doc ? a.nodeIds.filter((id) => !!findResolved(doc, id)).slice(0, 20) : [];
  if (ids.length) useEditor.getState().setSelection(ids);
}

/**
 * Pestaña «Actividad» (Pen ha4WG · Estado 11): filtro por autor, línea de tiempo por día con horas monoespaciadas,
 * chip del tipo de cambio, autor y frase; la entrada abierta ofrece Localizar.
 * Abajo, el resumen de la sesión por familias. Todo sale del feed existente.
 * «Deshacer» es del documento, no de una tarjeta: el servidor deshace su último cambio (el mismo ⌘Z), que puede no ser
 * ninguna entrada concreta si otro agente confirmó algo después o la ventana cambió de documento.
 * `memo` sin props: el streaming del chat re-renderiza AgentChat sin tocar la actividad.
 */
export const ActivityList = memo(function ActivityList() {
  const history = useEditor((s) => s.activity);
  const docId = useEditor(s => s.docId);
  const activity = useMemo(() => history.filter(entry => entry.docId === docId), [history, docId]);
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const hasDoc = useEditor((s) => !!s.doc);
  const connected = useEditor((s) => s.connected);
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const [openId, setOpenId] = useState<number | null>(null);

  const counts = useMemo(() => activityCounts(activity), [activity]);
  const entries = useMemo(() => filterActivity(activity, filter).reverse(), [activity, filter]);
  const days = useMemo(() => groupByDay(entries), [entries]);
  const summary = useMemo(() => sessionSummary(activity), [activity]);
  const newest = entries[0];
  const expanded = openId ?? newest?.id ?? null;
  // Estable: abrir una tarjeta no invalida el memo de las demás.
  const openEntry = useCallback((id: number) => setOpenId(id), []);

  const options = [
    { value: "all" as const, label: `Todo · ${counts.all}` },
    { value: "people" as const, label: `Personas · ${counts.people}` },
    { value: "agents" as const, label: `Agentes · ${counts.agents}` },
  ];

  return (
    <div className="jav-activity">
      <div className="jav-activity-bar">
        <Chips<ActivityFilter> label="Filtrar actividad por autor" value={filter} options={options} onChange={setFilter} />
        <button
          type="button"
          className="jav-activity-undo"
          aria-label="Deshacer el último cambio del documento"
          aria-keyshortcuts="Meta+Z"
          disabled={!hasDoc || !connected}
          data-tip={!hasDoc ? "No hay ningún documento abierto" : !connected ? "Sin conexión con el servidor Jav" : "Deshacer el último cambio del documento"}
          data-tip-key={hasDoc && connected ? "⌘Z" : undefined}
          onClick={() => undo()}
        >
          <Undo2 size={14} aria-hidden />
        </button>
      </div>
      {filter !== "people" && <AgentTimeline />}
      {activity.length === 0 ? (
        <p className="jav-activity-empty">Todavía no hay cambios en esta sesión.</p>
      ) : entries.length === 0 ? (
        <p className="jav-activity-empty">{filter === "agents" ? "Ningún agente ha cambiado nada en esta sesión." : "No has cambiado nada en esta sesión."}</p>
      ) : (
        <div className="jav-activity-scroll">
          {days.map((day) => (
            <section key={day.key} aria-label={day.label} className="jav-activity-day">
              <header className="jav-activity-head">
                <h3>{day.label}</h3>
                <span>{day.range}</span>
              </header>
              <ol className="jav-timeline">
                {day.entries.map((a) => {
                  const page = a.pageId && a.pageId !== pageId && doc ? pageById(doc, a.pageId) : undefined;
                  return (
                    <ActivityEvent
                      key={a.id}
                      entry={a}
                      latest={a.id === newest?.id}
                      open={a.id === expanded}
                      pageName={page ? clip(page.name, PAGE_CHIP_MAX) : null}
                      onOpen={openEntry}
                    />
                  );
                })}
              </ol>
            </section>
          ))}
        </div>
      )}
      {summary.total > 0 && <SessionSummary summary={summary} />}
    </div>
  );
});

const ActivityEvent = memo(function ActivityEvent({ entry, latest, open, pageName, onOpen }: {
  entry: ActivityEntry;
  latest: boolean;
  open: boolean;
  pageName: string | null;
  onOpen: (id: number) => void;
}) {
  // El análisis de la frase depende solo del texto: no se repite en cada render.
  const kind = useMemo(() => activityKind(entry.summary), [entry.summary]);
  const parts = useMemo(() => descriptionParts(kind.text), [kind.text]);
  const Icon = ICONS[kind.icon];
  return (
    <li className="jav-event" data-latest={latest || undefined} data-open={open || undefined}>
      <time dateTime={entry.at} className="jav-event-time">{clockTime(entry.at)}</time>
      <span aria-hidden className="jav-event-rail"><span /></span>
      <div className="jav-event-card">
        {/* La tarjeta entera abre la entrada; las acciones solo existen en la abierta. */}
        <button type="button" className="jav-event-main" aria-expanded={open} onClick={() => onOpen(entry.id)}>
          <span className="jav-event-top">
            <span className="jav-event-verb" data-category={kind.category}>
              <Icon size={11} aria-hidden />
              {kind.label}
            </span>
            <span className="jav-event-actor">{authorLabel(entry.agent)}</span>
            {pageName && <span className="jav-event-page" data-tip={`Ir a la página «${pageName}»`}>en «{pageName}»</span>}
          </span>
          <span className="jav-event-desc">
            {parts.map((p, i) => (p.strong ? <b key={i}>{p.text}</b> : <span key={i}>{p.text}</span>))}
          </span>
        </button>
        {open && (
          <div className="jav-event-actions">
            <button type="button" className="jav-event-action" disabled={entry.nodeIds.length === 0} data-tip={entry.nodeIds.length ? "Seleccionar en el lienzo" : "Este cambio no tiene capas que localizar"} onClick={() => locateEntry(entry)}>
              <Crosshair size={13} aria-hidden />
              Localizar
            </button>
          </div>
        )}
      </div>
    </li>
  );
});

const SLICE_COLOR: Record<ActivityCategory, string> = {
  style: "var(--shell-accent)",
  move: "var(--shell-amber)",
  create: "var(--shell-violet)",
  delete: "var(--shell-danger)",
  history: "var(--shell-faint)",
  other: "var(--shell-faint2)",
};

function SessionSummary({ summary }: { summary: ReturnType<typeof sessionSummary> }) {
  return (
    <section aria-label="Resumen de la sesión" className="jav-activity-summary">
      <header>
        <h3>Resumen de la sesión</h3>
        <span>{summaryLine(summary.total, summary.minutes)}</span>
      </header>
      <div aria-hidden className="jav-summary-bar">
        {summary.slices.map((s) => <span key={s.key} style={{ flexGrow: s.count, background: SLICE_COLOR[s.category] }} />)}
      </div>
      <ul className="jav-summary-legend">
        {summary.slices.map((s) => (
          <li key={s.key}>
            <span aria-hidden style={{ background: SLICE_COLOR[s.category] }} />
            {s.label} {s.count}
          </li>
        ))}
      </ul>
    </section>
  );
}
