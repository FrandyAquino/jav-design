import { JOURNAL_LIMIT, type AgentTimeline, type JournalMessage } from "../../core/agents/activityJournal.ts";
import type { PresenceEntry } from "../../core/editorProtocol.ts";
import { receivePresence, presenceExpiry } from "./agentPresence.ts";
import type { AgentPresence } from "../state/store.ts";

type Timeline = AgentTimeline & { gap?: boolean };
type Projection = { timeline: Timeline; presence: Record<string, AgentPresence> };

/** La proyección de presencia se puede agrupar. La secuencia de actividad se conserva íntegra. */
export function createActivityStream(
  commit: (projection: Projection) => void,
  resync: () => void,
) {
  let pending: Projection | undefined;
  let frame: number | undefined;
  let gap = false;
  function cancel() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    pending = undefined;
    gap = false;
  }
  function flush() {
    frame = undefined;
    const next = pending;
    pending = undefined;
    if (!next) return;
    const now = Date.now();
    next.presence = Object.fromEntries(Object.entries(next.presence).filter(([, p]) => presenceExpiry(p) > now));
    commit(next);
  }
  function schedule(next: Projection) {
    pending = next;
    if (frame !== undefined) return;
    if (typeof requestAnimationFrame === "undefined") flush();
    else frame = requestAnimationFrame(flush);
  }
  return {
    cancel,
    sync(message: Extract<JournalMessage, { type: "timeline:sync" }>, previous: Timeline | null) {
      const { docId, session, events, omitted, active } = message;
      if (events.length > JOURNAL_LIMIT || events.some((e, i) => e.seq !== omitted + i + 1)) return;
      previous = pending?.timeline ?? previous;
      const last = previous?.events.at(-1)?.seq ?? previous?.omitted ?? 0;
      if (previous?.session === session && last > omitted + events.length) return;
      const discontinuity = gap || (previous?.docId === docId && (previous.session !== session || last < omitted));
      cancel();
      const now = Date.now();
      let presence: Projection["presence"] = {};
      for (const p of active) if (p.docId === docId && p.scan?.phase === "start" && (p.expiresAt ?? 0) > now)
        presence = receivePresence(presence, p, now);
      commit({ presence, timeline: { docId, session, events, omitted, gap: discontinuity } });
    },
    append(msg: Extract<JournalMessage, { type: "timeline:event" }>, current: Projection) {
      const { session, docId, event } = msg;
      const view = pending ?? current;
      const timeline = view.timeline;
      if (gap || docId !== timeline.docId || session !== timeline.session) return;
      const last = timeline.events.at(-1)?.seq ?? timeline.omitted;
      if (event.seq <= last) return;
      if (event.seq !== last + 1) {
        gap = true;
        schedule({ ...view, timeline: { ...timeline, gap: true } });
        resync();
        return;
      }
      const events = [...timeline.events, event].slice(-JOURNAL_LIMIT);
      schedule({ ...view, timeline: { ...timeline, events, omitted: event.seq - events.length } });
    },
    presence(entry: PresenceEntry, current: Projection) {
      const view = pending ?? current;
      if (view.timeline.docId !== entry.docId) return;
      schedule({ timeline: view.timeline, presence: receivePresence(view.presence, entry, Date.now()) });
    },
  };
}
