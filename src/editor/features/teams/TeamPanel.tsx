import { useState } from 'react';
import type { AgentProvider } from '../../../core/agents/chat.ts';
import type { TeamAction, TeamState, TeamTarget } from '../../../core/agents/team.ts';
import { inferTeamTarget } from '../../../core/agents/teamTarget.ts';
import { locate } from '../../../core/model/tree.ts';
import { useEditor } from '../../state/store.ts';
import { useTeams } from '../../state/teams.ts';
import { requestTeam } from '../../services/net.ts';
import type { Prefs } from '../agent/prefs.ts';
import { activeTeam, activityLabel, phaseLabel, taskLabel, teamProgress, teamConflictText } from './teamModel.ts';
import { groupColorVar } from '../canvas/agentColors.ts';

const field = 'w-full rounded border border-line bg-panel p-2 text-xs';
const button = 'rounded border border-line px-2 py-1.5 text-xs hover:bg-hover disabled:opacity-40';
export default function TeamPanel({prefs,onChat}:{prefs:Prefs;onChat:(id:string)=>void}) {
  const {teams,pending,objective,correction,error,notice} = useTeams();
  const doc = useEditor(s=>s.doc), docId=useEditor(s=>s.docId), pageId=useEditor(s=>s.pageId), selection=useEditor(s=>s.selection);
  const connected=useEditor(s=>s.connected), providers=useEditor(s=>s.providers), capabilities=useEditor(s=>s.capabilities), threads=useEditor(s=>s.threads);
  const [provider,setProvider]=useState<AgentProvider>(prefs.provider), [model,setModel]=useState(prefs.settings[prefs.provider].model);
  const [workers,setWorkers]=useState(3), [rounds,setRounds]=useState(3), [budget,setBudget]=useState('');
  const [maxTokens,setMaxTokens]=useState(300000), [minutes,setMinutes]=useState(20);
  const [chosen,setChosen]=useState<string|null>(null);
  const [archiveTarget,setArchiveTarget]=useState<TeamState|null>(null);
  const list=Object.values(teams).filter(t=>t.target.docId===docId).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  const team=list.find(t=>t.id===chosen) ?? list[0];
  let target:TeamTarget|undefined, targetError='';
  try { if(doc) target=inferTeamTarget(doc,docId,selection,objective,pageId); } catch(e) { targetError=(e as Error).message; }
  const targetName=target && doc ? locate(doc,target.frameId)?.node.name || target.frameId : '';
  const readonly=prefs.role==='critic' || prefs.settings[provider].plan || prefs.settings[provider].permissions.level==='read';
  const disabled=pending || !connected;
  async function act(action:TeamAction, current?:TeamState) {
    if(useTeams.getState().pending) return;
    useTeams.setState({pending:true,error:'',notice:''});
    try {
      const result=await requestTeam(action==='launch' ? {action,spec:{objective,target,options:{maxWorkers:workers,maxRounds:rounds,maxTokens,timeoutMs:minutes*60000,providers:[provider],...(prefs.settings[provider].effort?{effort:prefs.settings[provider].effort!}:{}),...(model?{model}:{}),...(provider==='claude' && budget?{budgetUsd:Number(budget)}:{})}}} : {action,...(current?{teamId:current.id,expectedGeneration:current.generation}:{}),...(action==='correct'?{objective:correction}:{})});
      if('conflicts' in result) useTeams.setState({notice:`Revertidos: ${result.reverted.length}. Conflictos conservados: ${result.conflicts.length}. ${result.conflicts.map(teamConflictText).join(' ')}`});
      if(action==='launch' && 'id' in result) setChosen(result.id);
      if(action==='correct') useTeams.setState({correction:''});
      if(action==='archive') { setArchiveTarget(null); useTeams.setState({notice:'Encargo archivado. Su historial y checkpoint se conservan en el archivo privado.'}); }
    } catch(e) { useTeams.setState({error:e instanceof Error?e.message:String(e)}); }
    finally { useTeams.setState({pending:false}); }
  }
  return <section aria-label="Equipo coordinado" className="min-h-0 flex-1 overflow-auto p-3 space-y-3 text-xs">
    <div><h2 className="font-semibold">Equipo coordinado</h2><p className="mt-1 text-muted">Un objetivo compartido. El equipo organiza el trabajo sobre el mismo frame.</p></div>
    <label className="block">Objetivo común<textarea aria-label="Objetivo común" maxLength={4000} className={field+' mt-1 min-h-24'} value={objective} disabled={pending} onChange={e=>useTeams.setState({objective:e.target.value})}/></label>
    <p data-team-target="">Destino: {targetName || targetError || 'Selecciona un frame'}</p>
    <details><summary className="cursor-pointer">Opciones avanzadas</summary><fieldset disabled={pending} className="mt-2 space-y-2">
      <label className="block">Proveedor<select aria-label="Proveedor del equipo" className={field} value={provider} onChange={e=>{const p=e.target.value as AgentProvider;setProvider(p);setModel(prefs.settings[p].model);}}>{(['codex','claude','api'] as const).map(p=><option key={p} value={p}>{p}{!providers.find(v=>v.id===p)?.available?' · no disponible':''}</option>)}</select></label>
      <label className="block">Modelo<input aria-label="Modelo del equipo" className={field} list="team-models" value={model} onChange={e=>setModel(e.target.value)}/><datalist id="team-models">{capabilities?.[provider].models.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</datalist></label>
      <label className="block">Máximo de trabajadores<input aria-label="Máximo de trabajadores" type="number" min={1} max={5} className={field} value={workers} onChange={e=>setWorkers(Number(e.target.value))}/></label>
      <label className="block">Máximo de rondas<input aria-label="Máximo de rondas" type="number" min={1} max={6} className={field} value={rounds} onChange={e=>setRounds(Number(e.target.value))}/></label>
      <label className="block">Límite de tokens<input aria-label="Límite de tokens del equipo" type="number" min={1000} max={2000000} step={1000} className={field} value={maxTokens} onChange={e=>setMaxTokens(Number(e.target.value))}/></label>
      <label className="block">Tiempo máximo (minutos)<input aria-label="Tiempo máximo del equipo" type="number" min={1} max={20} className={field} value={minutes} onChange={e=>setMinutes(Number(e.target.value))}/></label>
      {provider==='claude' ? <label className="block">Presupuesto USD (opcional)<input aria-label="Presupuesto del equipo" type="number" min={0.05} max={25} step={0.05} className={field} value={budget} onChange={e=>setBudget(e.target.value)}/></label> : <p className="text-muted">Este proveedor no permite verificar un límite en USD. Usa los límites de tokens y tiempo.</p>}
      <p className="text-muted">Solo se utilizará el proveedor elegido. No se permiten alternativas automáticamente.</p>
    </fieldset></details>
    {readonly && <p>El modo plan o de solo lectura no permite iniciar un equipo.</p>}
    <button className={button} disabled={disabled || readonly || !objective.trim() || !target || !providers.find(p=>p.id===provider)?.available} onClick={()=>void act('launch')}>Iniciar equipo</button>
    <button className={button+' ml-2'} disabled={disabled} onClick={()=>void act('status')}>Actualizar estado</button>
    {pending && <p role="status">Esperando confirmación…</p>}{error && <p role="alert" className="text-red-500">{error}</p>}{notice && <p role="status" className="break-words">{notice}</p>}
    {list.length>0 && <label className="block">Encargos<select aria-label="Encargo del equipo" className={field} value={team?.id} onChange={e=>setChosen(e.target.value)}>{list.map(t=><option key={t.id} value={t.id}>{t.objective.slice(0,70)}</option>)}</select></label>}
    {team && <div className="space-y-3 border-t border-line pt-3" data-team-id={team.id}>
      <h3 className="font-semibold">{team.objective}</h3><p>Destino fijado: {doc && locate(doc,team.target.frameId)?.node.name || team.target.frameId} · {team.target.pageId}</p>
      <p role="status">{phaseLabel[team.phase]} · {teamProgress(team).done}/{teamProgress(team).total} tareas · ronda {team.round}</p>
      {team.error && <p role="alert">{team.error}</p>}{team.summary && <p>{team.summary}</p>}
      <ul className="space-y-2">{team.participants.map(p=><li key={p.id}><span style={{color:groupColorVar(p.color)}}>● </span>{p.name} · {p.role==='coordinator'?'Coordinador':p.role==='reviewer'?'Revisor':'Trabajador'} · {activityLabel[p.activity]} {p.threadId && <button className={button} disabled={!threads[p.threadId]} onClick={()=>onChat(p.threadId!)}>Abrir chat de {p.name}</button>}</li>)}</ul>
      <ol className="space-y-2">{team.tasks.map(t=><li key={t.id}><strong>{t.title}</strong> · {taskLabel[t.state]}{t.dependencies.length>0 && <p className="text-muted">Depende de: {t.dependencies.map(id=>team.tasks.find(x=>x.id===id)?.title || id).join(', ')}</p>}{t.error && <p>{t.error}</p>}<details><summary>Criterios y resultado</summary><p>{t.brief}</p><ul>{t.criteria.map((c,i)=><li key={i}>{c}</li>)}</ul>{t.result && <p>{t.result}</p>}</details></li>)}</ol>
      {team.decisions.length>0 && <details><summary>Decisiones compartidas</summary><ul>{team.decisions.map((d,i)=><li key={i}>{d}</li>)}</ul></details>}
      {team.messages.length>0 && <details open={team.phase==='blocked'}><summary>Avances y bloqueos</summary><ul>{team.messages.slice(-30).map(m=><li key={m.id}>{team.participants.find(p=>p.id===m.from)?.name || m.from}: {m.text}</li>)}</ul></details>}
      <p className="text-muted">Tokens: {team.usage.inputTokens+team.usage.outputTokens} · {team.usage.costKnown?`USD ${team.usage.costUsd.toFixed(2)}`:'Coste no disponible'}</p>
      <label className="block">Corregir objetivo<textarea aria-label="Corrección del equipo" className={field} maxLength={4000} value={correction} disabled={disabled} onChange={e=>useTeams.setState({correction:e.target.value})}/></label>
      <div className="flex flex-wrap gap-2"><button className={button} disabled={disabled || readonly || !correction.trim()} onClick={()=>void act('correct',team)}>Enviar corrección</button>
      <button className={button} disabled={disabled || !activeTeam(team)} onClick={()=>void act('stop',team)}>Detener equipo</button>
      <button className={button} disabled={disabled || readonly || !['stopped','interrupted','failed','blocked'].includes(team.phase)} onClick={()=>void act('resume',team)}>Reanudar equipo</button>
      <button className={button} disabled={disabled || readonly || activeTeam(team) || !team.checkpoint.changed || team.checkpoint.reverted} onClick={()=>void act('revert',team)}>Deshacer encargo</button>
      <button className={button} disabled={disabled || readonly || activeTeam(team)} onClick={()=>setArchiveTarget(team)}>Archivar encargo</button></div>
    </div>}
    {archiveTarget && <div role="alert" className="space-y-2 rounded border border-line p-2" onKeyDown={e=>{if(e.key==='Escape'&&!pending)setArchiveTarget(null);}}>
      <p>Archivar «{archiveTarget.objective}» libera un cupo y conserva el historial en disco. El encargo dejará de estar disponible aquí para reanudar o deshacer. El diseño se conserva.</p>
      <button className={button} disabled={disabled} onClick={()=>void act('archive',archiveTarget)}>Confirmar archivo</button>
      <button className={button+' ml-2'} disabled={pending} onClick={()=>setArchiveTarget(null)}>Cancelar</button>
    </div>}
  </section>;
}
