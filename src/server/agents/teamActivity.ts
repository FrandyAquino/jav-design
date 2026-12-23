import type { TeamParticipant, TeamPresence, TeamState } from "../../core/agents/team.ts";
import { isNodeIdParam } from "../../core/model/safe.ts";

type Read = NonNullable<TeamPresence["read"]>;
type Commit = NonNullable<TeamPresence["commit"]>;

function ids(raw: readonly unknown[]) {
  const valid = (id: unknown): id is string =>
    typeof id === "string" && id.length <= 1024 && id.split("/").every(isNodeIdParam);
  return [...new Set(raw.slice(0, 40).filter(valid))];
}

/** Solo vive durante el turno. Los cierres tardíos nunca escriben en el turno siguiente. */
export class TeamActivity {
  private calls = new Set<Read>();
  private lastRead?: Read;
  private commit?: Commit;
  private waiting = 0;

  beginRead(method: Read["method"], nodeIds: readonly string[], publish: () => void) {
    const call = { method, nodeIds: ids(nodeIds), active: true };
    // El límite afecta solo al indicador visual, nunca a la ejecución del RPC.
    if (this.calls.size >= 12) this.calls.delete(this.calls.values().next().value!);
    this.calls.add(call);
    publish();
    return (result?: readonly string[]) => {
      if (!this.calls.delete(call)) return;
      if (result) this.lastRead = { method, nodeIds: ids(result), active: false };
      publish();
    };
  }

  beginWait() {
    this.waiting++;
    return () => --this.waiting;
  }

  confirmed(revision: string, batch: unknown) {
    const result = batch as { effectiveChanged?: unknown; changed?: unknown } | undefined;
    const changed = result?.effectiveChanged ?? result?.changed;
    this.commit = { revision, nodeIds: Array.isArray(changed) ? ids(changed) : [] };
  }

  detail() {
    if (this.commit) return { commit: structuredClone(this.commit) };
    const read = [...this.calls].at(-1) ?? this.lastRead;
    return read ? { read: structuredClone(read) } : {};
  }
}

export function participantPresence(state: TeamState, p: TeamParticipant, activity?: TeamActivity): TeamPresence {
  const task = state.tasks.find(t => t.id === p.taskId && t.participantId === p.id);
  const detail = activity?.detail();
  return {
    teamId: state.id,
    participantId: p.id,
    name: p.name,
    color: p.color,
    target: { ...state.target },
    ...(task && { taskId: task.id, scopeRoots: [...task.scope.roots] }),
    ...detail,
    activity: p.activity === "working" && detail?.read?.active ? "reading" : p.activity,
    expiresAt: Date.now() + 15000,
  };
}
