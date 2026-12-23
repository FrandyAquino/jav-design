import { useMemo, useState } from "react";
import type { AgentEvent } from "../../../core/agents/activityJournal.ts";
import { locateInEditor } from "../../lib/documentLookup.ts";
import { useEditor } from "../../state/store.ts";
import { clockTime } from "./activityModel.ts";

const labels = {
  read: "Lectura", search: "Búsqueda", capture: "Captura", commit: "Cambio confirmado",
  team: "Trabajo en equipo", work: "Acción", review: "Revisión", wait: "Espera",
};

function description(event: AgentEvent) {
  const name = labels[event.kind];
  if (event.phase === "error") return name + " · error";
  if (event.phase === "cancelled") return name + " · cancelación";
  if (event.phase === "start") return "Inicio · " + name;
  return event.kind === "commit" ? name : "Fin · " + name;
}

/** Solo un clic explícito puede cambiar la página o la selección. Nunca reutilizar ids de otra apertura. */
export function locateAgentEvent(session: string, event: AgentEvent) {
  const s = useEditor.getState();
  if (!s.connected || !s.doc || s.timeline?.session !== session || s.timeline.docId !== s.docId) return;
  const targets = event.targets.flatMap(id => {
    const location = locateInEditor(s.doc!, id);
    return location ? [{ id, page: location.page.id }] : [];
  });
  const page = event.pageId ?? targets[0]?.page;
  const ids = targets.filter(t => t.page === page).map(t => t.id);
  if (!page || !ids.length) return;
  if (page !== s.pageId) s.setPage(page);
  const current = useEditor.getState();
  if (current.timeline?.session === session && current.pageId === page && current.doc === s.doc) current.setSelection(ids);
}

export function AgentTimeline() {
  const timeline = useEditor(s => s.timeline);
  const connected = useEditor(s => s.connected);
  const doc = useEditor(s => s.doc);
  const [limit, setLimit] = useState(12);
  const [expanded, setExpanded] = useState<string>();
  const rows = useMemo(() => {
    const seen = new Set<string>();
    return (timeline?.events ?? []).toReversed().filter(event => {
      if (!event.callId) return true;
      if (seen.has(event.callId)) return false;
      seen.add(event.callId);
      return true;
    });
  }, [timeline]);
  const names = useMemo(() => {
    const byAgent = new Map<string, Set<string>>();
    for (const row of rows) {
      const ids = byAgent.get(row.agent) ?? new Set<string>();
      ids.add(row.participant);
      byAgent.set(row.agent, ids);
    }
    return byAgent;
  }, [rows]);
  if (!timeline || (!rows.length && !timeline.gap)) return null;
  return (
    <details onToggle={e => setExpanded(e.currentTarget.open ? timeline.session : undefined)} className="mx-1 min-h-0 shrink-0 text-[12px] text-fg" key={timeline.session}>
      <summary className="cursor-pointer rounded px-1 py-1 hover:bg-field focus-visible:outline-focus">
        Actividad de agentes · <span className="tabular-nums">{rows.length}</span>
      </summary>
      {expanded === timeline.session && <div className="max-h-48 overflow-y-auto overscroll-contain">
        {(timeline.gap || timeline.omitted > 0) && <p className="m-0 p-1 text-muted-hi">
          {timeline.gap ? "Hubo una interrupción. Se muestra la actividad recuperada." : `Se omitieron ${timeline.omitted} eventos anteriores.`}
        </p>}
        <ol className="m-0 list-none p-0">
          {rows.slice(0, limit).map(event => {
            const agent = names.get(event.agent)!.size > 1 ? `${event.agent} · ${event.participant.slice(-4)}` : event.agent;
            const available = connected && doc && event.targets.some(id => {
              const target = locateInEditor(doc, id);
              return target && (!event.pageId || target.page.id === event.pageId);
            });
            const when = new Date(event.at).toISOString();
            return <li key={event.seq} className="flex items-center gap-2 px-1 py-1">
              <time className="w-[5ch] shrink-0 text-muted tabular-nums" dateTime={when}>{clockTime(when)}</time>
              <span className="min-w-0 flex-1 truncate">{agent} · {description(event)}</span>
              <button type="button" className="jav-event-action" disabled={!available}
                aria-label={`Localizar · ${agent} · ${description(event)} · evento ${event.seq}`}
                onClick={() => locateAgentEvent(timeline.session, event)}>Localizar</button>
            </li>;
          })}
        </ol>
        {rows.length > limit && <button className="jav-event-action" type="button" onClick={() => setLimit(n => n + 24)}>Ver anteriores</button>}
      </div>}
    </details>
  );
}
