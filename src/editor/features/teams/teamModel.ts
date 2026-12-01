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

/** Tope en el cliente también: un mensaje de presencia no debe montar decenas de raíces. */
const MAX_FRAMES_PER_AGENT = 12;

export function framePresenceModel(presence: readonly TeamPresence[], teams: Record<string,TeamState>, ordinary: Record<string,AgentPresence>, threads: Record<string,ChatThread>, docId:string, pageId:string, now:number) {
  const teamMembers=new Set(Object.values(teams).flatMap(t=>t.participants.map(p=>p.id)));
  const coordinated=visiblePresence(presence,teams,docId,pageId,now).map(p=>({frameId:p.target.frameId,name:p.name,activity:activityLabel[p.activity],color:groupColorVar(p.color),reading:p.activity==='reading',expiresAt:teams[p.teamId]?undefined:p.expiresAt}));
  // Un agente que mira varios frames aparece en cada uno (máx. lo que acote el servidor).
  const external=Object.values(ordinary).filter(p=>p.frameId && p.docId===docId && p.pageId===pageId && (p.expiresAt ?? p.at+9000)>now && !isTeamPresence(p.agent,threads) && !teamMembers.has(p.agent.split(' · ')[0])).flatMap(p=>[...new Set(Array.isArray(p.frameIds)&&p.frameIds.length?p.frameIds.filter(id=>typeof id==='string'):[p.frameId!])].slice(0,MAX_FRAMES_PER_AGENT).map(frameId=>({frameId,name:p.agent,activity:p.action,color:agentColor(p.agent,threads),reading:p.reading===true,expiresAt:p.expiresAt ?? p.at+9000})));
  return [...coordinated,...external];
}

export type FramePresence = ReturnType<typeof framePresenceModel>;

/** El texto de un chat no cambia una marca: solo estos datos visibles y su caducidad la invalidan. */
export function sameFramePresence(a: FramePresence, b: FramePresence): boolean {
  return a.length === b.length && a.every((p, i) => {
    const other = b[i];
    return p.frameId === other.frameId && p.name === other.name && p.activity === other.activity && p.color === other.color && p.reading === other.reading && p.expiresAt === other.expiresAt;
  });
}

export const roleLabel = { coordinator: 'Coordinador', reviewer: 'Revisor', worker: 'Trabajador' } as const;

/** Equipos del documento, el más reciente primero (los archivados ya no están en el store). */
export function teamsOfDoc(teams: Record<string,TeamState>, docId: string): TeamState[] {
  return Object.values(teams).filter(t => t.target.docId === docId).sort((a,b) => b.createdAt.localeCompare(a.createdAt));
}

/** Qué acciones admite un equipo ahora: lo que antes decidían los `disabled` de la pestaña Equipo. */
export function teamActions(team: TeamState, o: { pending: boolean; connected: boolean; readonly: boolean; correction: string }) {
  const idle = !o.pending && o.connected, active = activeTeam(team);
  return {
    correct: idle && !o.readonly && !!o.correction.trim(),
    stop: idle && active,
    resume: idle && !o.readonly && ['stopped','interrupted','failed','blocked'].includes(team.phase),
    revert: idle && !o.readonly && !active && team.checkpoint.changed && !team.checkpoint.reverted,
    archive: idle && !o.readonly && !active,
  };
}

// ── Equipos terminados ocultos (spec 065 · D7) ───────────────────────

export const HIDDEN_TEAMS_MAX = 50;
const HIDDEN_KEY = 'jav.teams.hidden.';
/** Un equipo oculto se identifica por id y generación: reanudarlo sube la generación y vuelve a mostrarse. */
export const hiddenKey = (team: Pick<TeamState,'id'|'generation'>) => `${team.id}@${team.generation}`;
/** ¿Oculta la tarjeta? Solo un equipo no activo y marcado; uno activo se ve siempre. */
export const teamHidden = (team: TeamState, hidden: readonly string[]) => !activeTeam(team) && hidden.includes(hiddenKey(team));
/** Añade un oculto (sin repetirlo) y acota la lista a los últimos `HIDDEN_TEAMS_MAX`. */
export const withHiddenTeam = (hidden: readonly string[], team: Pick<TeamState,'id'|'generation'>) =>
  [...hidden.filter(k => k !== hiddenKey(team)), hiddenKey(team)].slice(-HIDDEN_TEAMS_MAX);

type Store = Pick<Storage,'getItem'|'setItem'>;
const defaultStore = (): Store | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };
/** Ocultos de un documento; cualquier fallo del almacenamiento o dato inválido es «ninguno». */
export function loadHiddenTeams(docId: string, store: Store | null = defaultStore()): string[] {
  try {
    const raw: unknown = JSON.parse(store?.getItem(HIDDEN_KEY + docId) ?? '[]');
    return Array.isArray(raw) ? raw.filter((k): k is string => typeof k === 'string' && k.length <= 200).slice(-HIDDEN_TEAMS_MAX) : [];
  } catch { return []; }
}
export function saveHiddenTeams(docId: string, hidden: readonly string[], store: Store | null = defaultStore()) {
  try { store?.setItem(HIDDEN_KEY + docId, JSON.stringify(hidden.slice(-HIDDEN_TEAMS_MAX))); } catch { /* sin almacenamiento */ }
}
