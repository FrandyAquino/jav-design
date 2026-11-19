import type { ChatThread } from '../../core/agents/chat.ts';
/** Team MCP signs with its immutable participant id, not its display name. */
export function isTeamPresence(agent: string, threads: Record<string, ChatThread>): boolean {
  const memberId = agent.split(' · ')[0];
  return Object.values(threads).some(thread => thread.team?.participantId === memberId);
}
