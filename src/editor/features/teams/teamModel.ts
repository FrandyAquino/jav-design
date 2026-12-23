import type { ChatThread } from '../../../core/agents/chat.ts';
import type { JavDocument } from '../../../core/model/types.ts';
import { PAGE_OWNER, treeIndex } from '../../../core/model/treeIndex.ts';
import type { AgentPresence, EditorState } from '../../state/store.ts';
import { isTeamPresence, presenceLabel } from '../../lib/teamPresenceIdentity.ts';
import { agentColor, groupColorVar } from '../canvas/agentColors.ts';
import type { Conflict } from '../../../core/operations/revert.ts';
import type { TeamPhase, TeamPresence, TeamState, TeamTaskState } from '../../../core/agents/team.ts';
export const phaseLabel = { planning:'Preparando plan', working:'Trabajando', reviewing:'Revisando', completed:'Completado', blocked:'Bloqueado', stopped:'Detenido', interrupted:'Interrumpido', failed:'Fallido' };
export const taskLabel = { pending:'Pendiente', running:'En curso', waiting:'Esperando dependencia', blocked:'Bloqueada', reviewing:'Entregada para revisión', completed:'Aprobada', failed:'Fallida', paused:'En pausa' };
export const activityLabel = { working:'Trabajando', reading:'Leyendo', editing:'Editando', waiting:'Esperando', idle:'Sin actividad' };
export const activeTeam = (team: TeamState) => ['planning','working','reviewing'].includes(team.phase);
export function visiblePresence(presence: readonly TeamPresence[], teams: Record<string,TeamState>, docId: string, pageId: string, now: number) {
  return presence.filter(p => p.target.docId === docId && p.target.pageId === pageId && (teams[p.teamId] ? activeTeam(teams[p.teamId]) : p.expiresAt > now));
}
export function taskProgressState(phase: TeamPhase, state: TeamTaskState) {
  // Una parada puede llegar antes de que el trabajador actualice su última tarea.
  return state === 'running' && phase !== 'working' ? 'paused' : state;
}

export function planLabel(team: TeamState) {
  if (team.phase === 'working' || team.phase === 'reviewing' || team.phase === 'completed') return null;
  return team.planRound ? `Último plan · ronda ${team.planRound}` : 'Último plan';
}

export function teamProgress(team: TeamState) {
  const counts = { total: team.tasks.length, reviewing: 0, completed: 0, running: 0, blocked: 0, pending: 0, waiting: 0, failed: 0, paused: 0 };
  for (const task of team.tasks) counts[taskProgressState(team.phase, task.state)]++;
  return counts;
}

const conflictReason = {changed:'tiene cambios posteriores',foreign:'contiene trabajo de otra persona o agente','missing-parent':'su contenedor ya no existe','in-use':'sigue en uso'};
export const teamConflictText = (conflict:Conflict) => `${conflict.name || conflict.id}: ${conflictReason[conflict.reason]}`;

/** Tope en el cliente también: un mensaje de presencia no debe montar decenas de raíces. */
const MAX_FRAMES_PER_AGENT = 12;

const readLabel = { getNodes: 'Leyendo', searchNodes: 'Buscando', screenshot: 'Capturando' };
export function teamLocation(p: TeamPresence, doc: JavDocument | null | undefined, pageId: string, follow = false) {
  const index = doc && treeIndex(doc);
  function visible(id: string, page: string, ancestor?: string) {
    if (!index) return doc === undefined && page === p.target.pageId;
    let inside = !ancestor;
    for (let at: string | undefined = id; at; at = index.owner(at)) {
      if (at.startsWith(PAGE_OWNER)) return inside && at === PAGE_OWNER + page;
      if (at === ancestor) inside = true;
      const node = index.node(at);
      if (!node || node.visible === false || node.note) return false;
    }
    return false;
  }
  if (!visible(p.target.frameId, p.target.pageId)) return;
  // Una lectura fuera del ámbito puede ser legítima. No trasladar la cámara ni el escaneo al padre.
  const read = !follow && p.activity !== 'waiting' ? p.read : undefined;
  const actual = (p.commit ?? read)?.nodeIds.flatMap(id => {
    // Los hijos expandidos no tienen identidad propia en el índice del documento.
    const root = id.split('/')[0];
    if (root !== id && index?.node(root)?.type !== 'instance') return [];
    return visible(root, pageId) ? [root] : [];
  });
  if (actual?.length) {
    const activity = p.commit ? 'Cambio confirmado' : read?.active ? readLabel[read.method] : 'Última lectura';
    return { ids: actual, activity, reading: !p.commit && !!read?.active };
  }
  if (pageId !== p.target.pageId) return;
  const assigned = p.scopeRoots?.filter(id => visible(id, pageId, p.target.frameId));
  const location = assigned?.length ? 'Ámbito asignado' : 'Destino del equipo';
  const label = p.commit ? 'Cambio confirmado' : p.activity === 'reading' ? 'Trabajando' : activityLabel[p.activity];
  return { ids: assigned?.length ? assigned : [p.target.frameId], activity: label + ' · ' + location, reading: false };
}

export function ordinaryTeamMember(p: AgentPresence, threads: Record<string, ChatThread>, teams: Record<string, TeamState>) {
  if (p.sessionId) return false;
  const member = p.agent.split(' · ')[0];
  return isTeamPresence(p.agent, threads) || Object.values(teams).some(t => t.participants.some(person => person.id === member));
}

const FOLLOW_ACTIONS = new Set(["Diseñando", "Importando kit", "Deshaciendo"]);

/** Un cuadro puede agrupar lecturas y ediciones de varios agentes. Solo una edición nueva mueve la cámara. */
export function latestFollowAction(
  state: Pick<EditorState, "presence" | "threads" | "docId">,
  previous: EditorState["presence"],
  teams: Record<string, TeamState>,
  lastIds: ReadonlyMap<string, string>,
) {
  let latest: { id: string; entry: AgentPresence; key: string } | undefined;
  for (const [id, entry] of Object.entries(state.presence)) {
    if (previous[id] === entry || entry.scan || !entry.nodeIds.length || !FOLLOW_ACTIONS.has(entry.action)) continue;
    if (entry.docId && entry.docId !== state.docId) continue;
    if (latest && latest.entry.at > entry.at) continue;
    if (ordinaryTeamMember(entry, state.threads, teams)) continue;
    const key = entry.nodeIds.join(",");
    if (lastIds.get(id) !== key) latest = { id, entry, key };
  }
  return latest;
}

export function framePresenceModel(presence: readonly TeamPresence[], teams: Record<string,TeamState>, ordinary: Record<string,AgentPresence>, threads: Record<string,ChatThread>, docId:string, pageId:string, now:number, doc?: JavDocument | null) {
  const coordinated = presence.flatMap(p => {
    const team = teams[p.teamId];
    if (p.target.docId !== docId || (team ? !activeTeam(team) : p.expiresAt <= now)) return [];
    const location = teamLocation(p, doc, pageId);
    if (!location) return [];
    return [...new Set(location.ids)].slice(0, MAX_FRAMES_PER_AGENT).map(frameId => ({
      id: `team:${p.teamId}:${p.participantId}`, frameId, name: p.name, activity: location.activity,
      color: groupColorVar(p.color), reading: location.reading, expiresAt: team ? undefined : p.expiresAt,
    }));
  });
  // Un agente que mira varios frames aparece en cada uno (máx. lo que acote el servidor).
  const external = Object.entries(ordinary).flatMap(([id, p]) => {
    const expiresAt = p.expiresAt ?? p.at + 9000;
    if (p.docId !== docId || expiresAt <= now || ordinaryTeamMember(p, threads, teams)) return [];
    const frames = p.frameTargets !== undefined ? p.frameTargets.filter(t => t.pageId === pageId).map(t => t.frameId)
      : p.pageId !== pageId || !p.frameId ? []
      : Array.isArray(p.frameIds) && p.frameIds.length ? p.frameIds.filter(f => typeof f === 'string') : [p.frameId];
    return [...new Set(frames)].slice(0, MAX_FRAMES_PER_AGENT).map(frameId => ({
      id, frameId, name: presenceLabel(p), activity: p.action, color: agentColor(p.agent, threads),
      reading: p.reading === true && (!p.scan || p.scan.phase === 'start'), expiresAt,
    }));
  });
  return [...coordinated,...external];
}

export type FramePresence = ReturnType<typeof framePresenceModel>;

export function scanColor(participants: FramePresence) {
  return participants.find(p => p.reading)?.color;
}

/** El texto de un chat no cambia una marca: solo estos datos visibles y su caducidad la invalidan. */
export function sameFramePresence(a: FramePresence, b: FramePresence): boolean {
  return a.length === b.length && a.every((p, i) => {
    const other = b[i];
    return p.id === other.id && p.frameId === other.frameId && p.name === other.name && p.activity === other.activity && p.color === other.color && p.reading === other.reading && p.expiresAt === other.expiresAt;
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
