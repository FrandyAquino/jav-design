import type { ChatThread } from '../../../core/agents/chat.ts';
import type { AgentPresence } from '../../state/store.ts';
import { isTeamPresence } from '../../lib/teamPresenceIdentity.ts';
import { agentColor, groupColorVar } from '../canvas/agentColors.ts';
import type { Conflict } from '../../../core/operations/revert.ts';
import type { TeamPresence, TeamState } from '../../../core/agents/team.ts';
export const phaseLabel = { planning:'Preparando plan', working:'Trabajando', reviewing:'Revisando', completed:'Completado', blocked:'Bloqueado', stopped:'Detenido', interrupted:'Interrumpido', failed:'Fallido' };
export const taskLabel = { pending:'Pendiente', running:'En curso', waiting:'Esperando dependencia', blocked:'Bloqueada', reviewing:'En revisión', completed:'Completada', failed:'Fallida' };
export const activityLabel = { reading:'Leyendo / revisando', editing:'Editando', waiting:'Esperando', idle:'Sin actividad' };
export const activeTeam = (team: TeamState) => ['planning','working','reviewing'].includes(team.phase);
export function visiblePresence(presence: readonly TeamPresence[], teams: Record<string,TeamState>, docId: string, pageId: string, now: number) {
  return presence.filter(p => p.target.docId === docId && p.target.pageId === pageId && (teams[p.teamId] ? activeTeam(teams[p.teamId]) : p.expiresAt > now));
}
export function teamProgress(team: TeamState) { return { done:team.tasks.filter(t => t.state === 'completed').length, total:team.tasks.length }; }

const conflictReason = {changed:'tiene cambios posteriores',foreign:'contiene trabajo de otra persona o agente','missing-parent':'su contenedor ya no existe','in-use':'sigue en uso'};
export const teamConflictText = (conflict:Conflict) => `${conflict.name || conflict.id}: ${conflictReason[conflict.reason]}`;

export function framePresenceModel(presence: readonly TeamPresence[], teams: Record<string,TeamState>, ordinary: Record<string,AgentPresence>, threads: Record<string,ChatThread>, docId:string, pageId:string, now:number) {
  const teamMembers=new Set(Object.values(teams).flatMap(t=>t.participants.map(p=>p.id)));
  const coordinated=visiblePresence(presence,teams,docId,pageId,now).map(p=>({frameId:p.target.frameId,name:p.name,activity:activityLabel[p.activity],color:groupColorVar(p.color),expiresAt:teams[p.teamId]?undefined:p.expiresAt}));
  const external=Object.values(ordinary).filter(p=>p.frameId && p.docId===docId && p.pageId===pageId && (p.expiresAt ?? p.at+9000)>now && !isTeamPresence(p.agent,threads) && !teamMembers.has(p.agent.split(' · ')[0])).map(p=>({frameId:p.frameId!,name:p.agent,activity:p.action,color:agentColor(p.agent,threads),expiresAt:p.expiresAt ?? p.at+9000}));
  return [...coordinated,...external];
}

export type FramePresence = ReturnType<typeof framePresenceModel>;

/** El texto de un chat no cambia una marca: solo estos datos visibles y su caducidad la invalidan. */
export function sameFramePresence(a: FramePresence, b: FramePresence): boolean {
  return a.length === b.length && a.every((p, i) => {
    const other = b[i];
    return p.frameId === other.frameId && p.name === other.name && p.activity === other.activity && p.color === other.color && p.expiresAt === other.expiresAt;
  });
}
