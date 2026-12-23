import { Square, Users, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { TeamAction, TeamState } from '../../../core/agents/team.ts';
import { locate } from '../../../core/model/tree.ts';
import { requestTeam } from '../../services/net.ts';
import { useEditor } from '../../state/store.ts';
import { useTeams } from '../../state/teams.ts';
import { Button } from '../../ui/arc/button/button.tsx';
import { Disclosure } from '../../ui/Disclosure.tsx';
import { teamReadonly } from '../agent/teamLaunch.ts';
import type { Prefs } from '../agent/prefs.ts';
import { groupColorVar } from '../canvas/agentColors.ts';
import { activeTeam, activityLabel, loadHiddenTeams, phaseLabel, roleLabel, saveHiddenTeams, taskLabel, teamActions, teamConflictText, teamHidden, teamProgress, teamsOfDoc, withHiddenTeam } from './teamModel.ts';

const FIELD = 'w-full rounded-md border border-line bg-panel p-2 text-[12px] text-fg outline-none focus-visible:border-focus disabled:opacity-50';
const LIST = 'm-0 flex list-none flex-col gap-1.5 p-0';

/**
 * Equipo coordinado (spec 062) dentro del chat, como la barra de un grupo: el del documento activo o el más
 * reciente sin archivar. Objetivo, fase, «N/M tareas · ronda R», participantes con su chat y, en «Detalles»,
 * tareas, decisiones, avances, uso y las acciones. Se inicia desde «Ejecución › Mejorar el frame seleccionado»
 * (spec 065 · D7); aquí solo se sigue y se gobierna.
 */
export function TeamStatus({ prefs, onChat }: { prefs: Prefs; onChat: (threadId: string) => void }) {
  const teams = useTeams((s) => s.teams);
  const { pending, correction, error, notice } = useTeams();
  const doc = useEditor((s) => s.doc);
  const docId = useEditor((s) => s.docId);
  const connected = useEditor((s) => s.connected);
  const threads = useEditor((s) => s.threads);
  const [chosen, setChosen] = useState<string | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<TeamState | null>(null);
  // Equipos terminados que la persona quitó del chat (sin archivarlos), por documento.
  const [hidden, setHidden] = useState<string[]>(() => loadHiddenTeams(docId));
  useEffect(() => setHidden(loadHiddenTeams(docId)), [docId]);
  const list = teamsOfDoc(teams, docId);
  const team = list.find((t) => t.id === chosen) ?? list[0];
  if (!team || teamHidden(team, hidden)) return null;

  const settings = prefs.settings[prefs.provider];
  const readonly = teamReadonly(prefs.role, settings) !== null;
  const can = teamActions(team, { pending, connected, readonly, correction });
  const progress = teamProgress(team);
  const frameName = (doc && locate(doc, team.target.frameId)?.node.name) || team.target.frameId;
  const phase = `${phaseLabel[team.phase]} · ${progress.done}/${progress.total} tareas · ronda ${team.round}`;
  const reason = readonly ? 'El modo plan o de solo lectura no permite esta acción' : undefined;

  async function act(action: TeamAction, current: TeamState) {
    if (useTeams.getState().pending) return;
    useTeams.setState({ pending: true, error: '', notice: '' });
    try {
      const result = await requestTeam({ action, teamId: current.id, expectedGeneration: current.generation, ...(action === 'correct' ? { objective: correction } : {}) });
      if ('conflicts' in result) useTeams.setState({ notice: `Revertidos: ${result.reverted.length}. Conflictos conservados: ${result.conflicts.length}. ${result.conflicts.map(teamConflictText).join(' ')}` });
      if (action === 'correct') useTeams.setState({ correction: '' });
      if (action === 'archive') { setArchiveTarget(null); useTeams.setState({ notice: 'Encargo archivado. Su historial y checkpoint se conservan en el archivo privado.' }); }
    } catch (e) {
      useTeams.setState({ error: e instanceof Error ? e.message : String(e) });
    } finally {
      useTeams.setState({ pending: false });
    }
  }

  return (
    <section aria-label="Equipo" data-team-id={team.id} className="flex max-h-[45%] min-h-0 shrink-0 flex-col gap-1.5 overflow-y-auto border-b border-line px-2.5 py-2 text-[12px] animate-fade-in motion-reduce:animate-none">
      <div className="flex min-w-0 items-center gap-2">
        <Users size={13} aria-hidden className="shrink-0 text-accent-soft" />
        <span className="shrink-0 font-medium text-fg">Equipo</span>
        <span data-tip={team.objective} className="min-w-0 flex-1 truncate text-muted">{team.objective}</span>
        {!activeTeam(team) && (
          <Button size="sm" variant="ghost" aria-label="Ocultar equipo terminado" data-tip="Ocultar equipo terminado. Sigue guardado y no se archiva" onClick={() => { const next = withHiddenTeam(hidden, team); setHidden(next); saveHiddenTeams(docId, next); }}>
            <X size={12} aria-hidden />
          </Button>
        )}
        {can.stop && (
          <Button size="sm" variant="ghost" aria-label="Detener equipo" data-tip="Detener equipo" onClick={() => void act('stop', team)}>
            <Square size={11} fill="currentColor" aria-hidden />
          </Button>
        )}
      </div>
      <p role="status" className="m-0 text-[11px] text-muted-hi tabular-nums">{phase}</p>
      {team.error && <p role="alert" className="m-0 text-danger">{team.error}</p>}
      {team.summary && <p className="m-0 text-muted">{team.summary}</p>}

      <ul aria-label="Participantes" className="m-0 flex list-none flex-wrap gap-1 p-0">
        {team.participants.map((p) => {
          const open = !!p.threadId && !!threads[p.threadId];
          return (
            <li key={p.id}>
              <button
                type="button"
                aria-label={`Abrir chat de ${p.name}`}
                aria-disabled={open ? undefined : true}
                data-tip={`${p.name} · ${roleLabel[p.role]} · ${activityLabel[p.activity]}${open ? '' : ' · sin chat todavía'}`}
                onClick={() => open && onChat(p.threadId!)}
                className="flex h-7 max-w-[180px] items-center gap-1.5 rounded-full px-2.5 text-[11px] text-muted-hi hover:bg-field hover:text-fg focus-visible:outline-offset-[-2px] aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
              >
                <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: groupColorVar(p.color) }} />
                <span className="min-w-0 truncate font-medium">{p.name}</span>
                <span className="shrink-0 text-muted">{roleLabel[p.role]}</span>
              </button>
            </li>
          );
        })}
      </ul>

      {pending && <p role="status" className="m-0 text-muted">Esperando confirmación…</p>}
      {error && <p role="alert" className="m-0 text-danger">{error}</p>}
      {notice && <p role="status" className="m-0 break-words text-muted">{notice}</p>}

      <Disclosure label="Detalles" hint={`${progress.total} tareas`}>
        <div className="flex flex-col gap-2.5">
          {list.length > 1 && (
            <label className="flex flex-col gap-1 text-muted">Encargo
              <select aria-label="Encargo del equipo" className={FIELD} value={team.id} onChange={(e) => setChosen(e.target.value)}>
                {list.map((t) => <option key={t.id} value={t.id}>{t.objective.slice(0, 70)}</option>)}
              </select>
            </label>
          )}
          <p className="m-0 text-muted">Destino fijado: {frameName} · {team.target.pageId}</p>
          <ol aria-label="Tareas" className={LIST}>
            {team.tasks.map((t) => (
              <li key={t.id}>
                <span className="font-medium text-fg">{t.title}</span> <span className="text-muted">· {taskLabel[t.state]}</span>
                {t.dependencies.length > 0 && <p className="m-0 text-[11px] text-muted">Depende de: {t.dependencies.map((id) => team.tasks.find((x) => x.id === id)?.title || id).join(', ')}</p>}
                {t.error && <p className="m-0 text-danger">{t.error}</p>}
                <Disclosure label="Criterios y resultado">
                  <p className="m-0 text-muted">{t.brief}</p>
                  <ul className="my-1 list-disc pl-4 text-muted">{t.criteria.map((c, i) => <li key={i}>{c}</li>)}</ul>
                  {t.result && <p className="m-0 text-muted">{t.result}</p>}
                </Disclosure>
              </li>
            ))}
          </ol>
          {team.decisions.length > 0 && (
            <Disclosure label="Decisiones compartidas">
              <ul className="m-0 list-disc pl-4 text-muted">{team.decisions.map((d, i) => <li key={i}>{d}</li>)}</ul>
            </Disclosure>
          )}
          {team.messages.length > 0 && (
            <Disclosure label="Avances y bloqueos" defaultOpen={team.phase === 'blocked'}>
              <ul className="m-0 list-disc pl-4 text-muted">
                {team.messages.slice(-30).map((m) => <li key={m.id}>{team.participants.find((p) => p.id === m.from)?.name || m.from}: {m.text}</li>)}
              </ul>
            </Disclosure>
          )}
          <p className="m-0 text-muted">Tokens: {team.usage.inputTokens + team.usage.outputTokens} · {team.usage.costKnown ? `USD ${team.usage.costUsd.toFixed(2)}` : 'Coste no disponible'}</p>

          <label className="flex flex-col gap-1 text-muted">Corregir objetivo
            <textarea aria-label="Corrección del equipo" className={FIELD} maxLength={4000} rows={2} value={correction} disabled={pending || !connected} onChange={(e) => useTeams.setState({ correction: e.target.value })} />
          </label>
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="secondary" disabled={!can.correct} data-tip={reason} onClick={() => void act('correct', team)}>Enviar corrección</Button>
            <Button size="sm" variant="secondary" disabled={!can.resume} data-tip={reason} onClick={() => void act('resume', team)}>Reanudar equipo</Button>
            <Button size="sm" variant="secondary" disabled={!can.revert} data-tip={reason} onClick={() => void act('revert', team)}>Deshacer encargo</Button>
            <Button size="sm" variant="secondary" disabled={!can.archive} data-tip={reason} onClick={() => setArchiveTarget(team)}>Archivar encargo</Button>
          </div>
          {archiveTarget && (
            <div role="alert" className="flex flex-col gap-2 rounded-lg border border-line p-2" onKeyDown={(e) => { if (e.key === 'Escape' && !pending) { e.preventDefault(); e.stopPropagation(); setArchiveTarget(null); } }}>
              <p className="m-0">Archivar «{archiveTarget.objective}» libera un cupo y conserva el historial en disco. El encargo dejará de estar disponible aquí para reanudar o deshacer. El diseño se conserva.</p>
              <div className="flex gap-1.5">
                <Button size="sm" variant="danger" disabled={pending || !connected} onClick={() => void act('archive', archiveTarget)}>Confirmar archivo</Button>
                <Button size="sm" variant="ghost" disabled={pending} onClick={() => setArchiveTarget(null)}>Cancelar</Button>
              </div>
            </div>
          )}
        </div>
      </Disclosure>
    </section>
  );
}
