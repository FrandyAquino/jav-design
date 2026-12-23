import { createHash, randomUUID } from "node:crypto";
import { JOURNAL_BYTES, JOURNAL_LIMIT, type AgentEvent, type JournalMessage } from "../../core/agents/activityJournal.ts";
import type { TeamPresence, TeamState } from "../../core/agents/team.ts";
import { MAX_PRESENCE_ENTRIES, presenceKey, presenceSessionId, type PresenceEntry } from "../../core/editorProtocol.ts";
import { isNodeIdParam } from "../../core/model/safe.ts";

const readKind = { getNodes: "read", searchNodes: "search", screenshot: "capture" } as const;
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const targetIds = (ids: readonly string[]) => ids.slice(0, 12).filter(isNodeIdParam);
const label = (name: string) => /^[\p{L}\p{M}\p{N} ._·'’-]{1,60}$/u.test(name) ? name : "Agente";

/** Una sesión por apertura del documento activo. La cola no conserva el snapshot ni el cuerpo del RPC. */
export class ActivityJournal {
  readonly session = randomUUID();
  private seq = 0;
  private recent = new Map<number, { event: AgentEvent; bytes: number }>();
  private size = 0;
  private active = new Map<string, PresenceEntry>();
  private participants = new Map<string, string>();
  constructor(readonly docId: string, private publish: (message: JournalMessage) => void) {}

  private append(input: Omit<AgentEvent, "seq" | "at">) {
    const event = { ...input, seq: ++this.seq, at: Date.now() };
    const cost = bytes(event) + 1;
    this.recent.set(event.seq, { event, bytes: cost });
    this.size += cost;
    // Reservar margen para el sobre y las lecturas activas, también al reconectar.
    while (this.recent.size > JOURNAL_LIMIT || this.size > JOURNAL_BYTES / 2) {
      const first = this.recent.values().next().value!;
      this.size -= first.bytes;
      this.recent.delete(first.event.seq);
    }
    this.publish({ type: "timeline:event", docId: this.docId, session: this.session, event });
  }

  private alias(signature: string) {
    return createHash("sha256").update(this.session).update(signature).digest("hex").slice(0, 12);
  }

  private expire() {
    const now = Date.now();
    for (const [id, entry] of this.active) if ((entry.expiresAt ?? 0) <= now) this.active.delete(id);
  }

  presence(entry: PresenceEntry) {
    if (entry.docId !== this.docId) return;
    const { scan } = entry;
    // Las ediciones se registran por commit real. No duplicarlas con el aviso posterior del RPC.
    if (!scan && ["Diseñando","Importando kit","Ajustando variables","Deshaciendo","Rehaciendo"].includes(entry.action)) return;
    const agent = label(entry.agent);
    const pageId = isNodeIdParam(entry.pageId) ? entry.pageId : undefined;
    const targets = targetIds(entry.frameIds?.length ? entry.frameIds : entry.nodeIds);
    const callId = presenceSessionId(scan?.id);
    if (scan) {
      if (!callId) return;
      this.expire();
      if (scan.phase === "start") {
        if (this.active.has(callId)) return;
        const frameTargets = entry.frameTargets?.slice(0, 12).filter(t => isNodeIdParam(t.frameId) && isNodeIdParam(t.pageId))
          .map(({ frameId, pageId }) => ({ frameId, pageId }));
        const frameIds = targetIds(entry.frameIds ?? []);
        const live: PresenceEntry = {
          agent, docId: this.docId, sessionId: presenceSessionId(entry.sessionId), pageId,
          action: entry.action.slice(0, 32), nodeIds: targetIds(entry.nodeIds), reading: true, expiresAt: entry.expiresAt,
          frameId: frameIds[0], frameIds, frameTargets, scan: { id: callId, phase: "start", method: scan.method },
        };
        if (this.active.size >= MAX_PRESENCE_ENTRIES) this.active.delete(this.active.keys().next().value!);
        this.active.set(callId, live);
      } else if (!this.active.delete(callId)) return;
    }
    this.append({ agent, participant: this.alias(presenceKey(entry)), kind: scan ? readKind[scan.method] : "work",
      phase: scan?.phase ?? "done", callId, pageId, targets });
  }

  commit(agent: string, revision: string, ids: string[], pageId?: string, sessionId?: string) {
    this.append({ agent: label(agent), participant: this.alias(presenceKey({agent, sessionId})), kind: "commit", phase: "done",
      revision, pageId: isNodeIdParam(pageId) ? pageId : undefined, targets: targetIds(ids) });
  }

  team(state: TeamState, presence: readonly TeamPresence[]) {
    if (state.target.docId !== this.docId) return;
    const active = new Set<string>();
    for (const p of presence) {
      const key = p.participantId;
      active.add(key);
      const read = p.activity !== "waiting" ? p.read : undefined;
      const phase = read && !read.active ? "done" : "start";
      const kind = p.activity === "waiting" ? "wait" : read ? readKind[read.method] : state.phase === "reviewing" ? "review" : "team";
      const targets = targetIds(read?.nodeIds ?? p.scopeRoots ?? [state.target.frameId]);
      const stamp = JSON.stringify([state.generation, p.taskId, kind, phase, targets, p.commit?.revision]);
      if (this.participants.get(key) === stamp) continue;
      this.participants.set(key, stamp);
      if (p.commit) continue;
      this.append({ participant: key, agent: label(p.name), kind, phase, targets, pageId: state.target.pageId });
    }
    for (const p of state.participants) {
      if (active.has(p.id) || !this.participants.delete(p.id)) continue;
      const phase = state.phase === "stopped" || state.phase === "interrupted" ? "cancelled"
        : state.phase === "blocked" || state.phase === "failed" ? "error" : "done";
      this.append({ participant: p.id, agent: label(p.name), kind: "team", phase, targets: [] });
    }
  }

  snapshot(): JournalMessage {
    this.expire();
    const events = Array.from(this.recent.values(), r => r.event);
    const message = { type: "timeline:sync" as const, docId: this.docId, session: this.session,
      events, omitted: this.seq - events.length, active: [] as PresenceEntry[] };
    let available = JOURNAL_BYTES - bytes(message);
    for (const live of this.active.values()) {
      const cost = bytes(live) + 1;
      if (cost <= available) { message.active.push(live); available -= cost; }
    }
    return message;
  }
}
