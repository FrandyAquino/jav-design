import type { ChatThread } from '../../core/agents/chat.ts';
import type { TeamParticipant } from '../../core/agents/team.ts';

/** La presencia dura 15 s; renovar como máximo una vez por segundo durante texto sin cambios de equipo. */
export const TEAM_THREAD_HEARTBEAT_MS = 1000;
interface Hooks {
  updateUsage(): boolean;
  emit(): void;
  check(): void;
  stop(id: string): void;
  now?: () => number;
}

/** Los límites se comprueban por evento, aunque no haga falta serializar otra vez todo el equipo. */
export function createTeamThreadObserver(teamId: string, participant: Pick<TeamParticipant, 'id' | 'threadId'>, threadIds: string[], hooks: Hooks) {
  let lastEmit = -Infinity;
  let lastStatus: ChatThread['status'] | undefined;
  return (thread: ChatThread) => {
    if (thread.team?.id !== teamId || thread.team.participantId !== participant.id) return;
    const changedThread = participant.threadId !== thread.id || !threadIds.includes(thread.id);
    if (!threadIds.includes(thread.id)) threadIds.push(thread.id);
    participant.threadId = thread.id;
    const changedUsage = hooks.updateUsage();
    const now = (hooks.now ?? Date.now)();
    if (changedThread || changedUsage || thread.status !== lastStatus || now - lastEmit >= TEAM_THREAD_HEARTBEAT_MS) {
      lastEmit = now;
      lastStatus = thread.status;
      hooks.emit();
    }
    try { hooks.check(); }
    catch { hooks.stop(thread.id); }
  };
}
