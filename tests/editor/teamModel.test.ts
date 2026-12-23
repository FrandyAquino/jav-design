import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TeamState, TeamPresence, TeamTask, TeamTaskState } from '../../src/core/agents/team.ts';
import { blankDocument } from '../../src/core/library/starter.ts';
import { latestFollowAction,visiblePresence,teamProgress } from '../../src/editor/features/teams/teamModel.ts';
import { clipPolygon } from '../../src/editor/features/teams/presenceGeometry.ts';
import { receiveTeam,useTeams } from '../../src/editor/state/teams.ts';
const target={docId:'doc',pageId:'page',frameId:'frame'};
const state={id:'team',phase:'working',generation:2,updatedAt:'2026-11-19T10:00:00Z',target,tasks:[{state:'completed'},{state:'reviewing'},{state:'running'}]} as TeamState;
const presence={teamId:'team',participantId:'p',name:'Luna',color:0,target,activity:'editing',expiresAt:100} as TeamPresence;
function teamDoc() {
  const doc = blankDocument('Prueba');
  doc.pages = [
    { id: 'page', name: 'Principal', children: [{ id: 'frame', type: 'frame', children: [
      ...[...'abcde'].map(id => ({ id, type: 'frame' as const, children: [] })),
      { id: 'copy', type: 'instance', ref: 'component' },
      { id: 'hidden', type: 'frame', visible: false, children: [{ id: 'invisible', type: 'rect' }] },
    ] }] },
    { id: 'other', name: 'Segunda', children: [{ id: 'outside', type: 'frame', children: [] }] },
  ];
  return doc;
}

test('el equipo marca una sección por trabajador y solo escanea objetos reales visibles en su página', async () => {
  const { framePresenceModel } = await import('../../src/editor/features/teams/teamModel.ts');
  const doc = teamDoc();
  const members: TeamPresence[] = [...'abcde'].map((id, color) => ({
    ...presence, participantId: 'p' + color, name: id, color, activity: 'working', taskId: id, scopeRoots: [id],
  }));
  const marks = (entries: TeamPresence[], pageId = 'page', snapshot = doc) =>
    framePresenceModel(entries, { team: state }, {}, {}, 'doc', pageId, 1000, snapshot);
  assert.deepEqual(marks(members).map(p => [p.frameId, p.reading]), [...'abcde'].map(id => [id, false]));
  assert.equal(new Set(marks(members).map(mark => mark.id)).size, 5);
  const reading: TeamPresence = { ...members[0], activity: 'reading',
    read: { method: 'getNodes', nodeIds: ['b', 'outside', 'invisible', 'b'], active: true } };
  assert.deepEqual(marks([reading]).map(m => [m.frameId, m.reading]), [['b', true]]);
  assert.deepEqual(marks([reading], 'other').map(m => [m.frameId, m.reading]), [['outside', true]]);
  assert.deepEqual(marks([{ ...reading, read: { ...reading.read!, nodeIds: ['copy/label', 'b/invalid'] } }])
    .map(m => [m.frameId, m.reading]), [['copy', true]]);
  assert.deepEqual(marks([{ ...reading, activity: 'waiting' }]).map(m => [m.frameId, m.reading]), [['a', false]]);
  const done = marks([{ ...reading, read: { ...reading.read!, active: false } }])[0];
  assert.deepEqual([done.frameId, done.reading, done.activity], ['b', false, 'Última lectura']);
  const commit = marks([{ ...members[0], activity: 'editing', commit: { nodeIds: ['c'], revision: 'r1' } }])[0];
  assert.deepEqual([commit.frameId, commit.reading, commit.activity], ['c', false, 'Cambio confirmado']);
  const fallback = marks([{ ...reading, scopeRoots: ['gone'], read: { ...reading.read!, nodeIds: ['gone'] } }])[0];
  assert.equal(fallback.frameId, 'frame');
  assert.match(fallback.activity, /Destino del equipo/);
  assert.equal(fallback.reading, false);
  const removed = teamDoc();
  removed.pages[0].children = [];
  assert.deepEqual(marks(members, 'page', removed), []);
});

test('la página de cada coincidencia prevalece y un escaneo concluido nunca se anima', async () => {
  const { framePresenceModel } = await import('../../src/editor/features/teams/teamModel.ts');
  const ordinary = { agent: 'Sol', action: 'Buscando', at: 10, docId: 'doc', pageId: 'page', frameId: 'viejo',
    frameTargets: [{ pageId: 'other', frameId: 'actual' }], nodeIds: ['actual'], reading: true,
    scan: { id: 'scan', method: 'searchNodes' as const, phase: 'done' as const } };
  const marks = (page: string) => framePresenceModel([], {}, { session: ordinary }, {}, 'doc', page, 50);
  assert.deepEqual(marks('page'), []);
  assert.deepEqual(marks('other').map(m => [m.id, m.frameId, m.reading]), [['session', 'actual', false]]);
});

test('seguimiento por identidad durante la reasignación, sin rebote de una animación interrumpida', async () => {
  const { useEditor } = await import('../../src/editor/state/store.ts');
  const { trackTeamFollow } = await import('../../src/editor/features/teams/teamFollow.ts');
  const before = useEditor.getState(), original = useTeams.getState();
  const team = { ...state, participants: [{ id: 'p', name: 'Luna', color: 0, role: 'worker' as const, provider: 'codex' as const, activity: 'working' as const }] };
  const member: TeamPresence = { ...presence, activity: 'working', taskId: 'a', scopeRoots: ['a'] };
  useEditor.setState({ doc: teamDoc(), docId: 'doc', pageId: 'page', connected: true, setCamera: camera => useEditor.setState({ camera }) });
  useTeams.setState({ teams: { team }, presence: [member], following: null });
  const follow = () => useTeams.setState({ following: { teamId: 'team', participantId: 'p', generation: 2 } });
  const moves: string[][] = [];
  let delayed!: () => void;
  let cancellations = 0;
  const { mountRequest } = await import('../../src/editor/lib/canvasMount.ts');
  const cleanup = trackTeamFollow(() => { cancellations++; }, (ids, write, measured) => {
    assert.ok(mountRequest().ids.has(ids[0]));
    measured(true);
    moves.push(ids);
    delayed = () => write({ x: 100, y: 0, zoom: 1 });
  });
  try {
    follow();
    await Promise.resolve();
    assert.equal(mountRequest().ids.size, 0);
    delayed();
    assert.equal(useTeams.getState().following?.participantId, 'p');
    receiveTeam(team, [{ ...member, read: { method: 'screenshot', nodeIds: ['e'], active: true } }]);
    receiveTeam(team, [{ ...member, taskId: 'b', scopeRoots: ['b'] }]);
    await Promise.resolve();
    receiveTeam(team, [{ ...member, taskId: 'b', scopeRoots: ['b'], commit: { revision: 'r1', nodeIds: ['c'] } }]);
    await Promise.resolve();
    assert.deepEqual(moves, [['a'], ['b'], ['c']]);
    const previous = cancellations;
    useEditor.getState().setCamera({ x: 55, y: 1, zoom: 2 });
    assert.ok(cancellations > previous);
    delayed();
    assert.equal(useEditor.getState().camera.x, 55);
    receiveTeam(team, [member]);
    assert.equal(moves.length, 3);
    assert.equal(useTeams.getState().following, null);
    follow();
    useEditor.setState({ pageId: 'other' });
    assert.equal(mountRequest().ids.size, 0);
    assert.equal(useTeams.getState().following, null);
    useEditor.setState({ pageId: 'page' });
    follow();
    receiveTeam({ ...team, generation: 3 }, [member]);
    assert.equal(useTeams.getState().following, null);
  } finally {
    cleanup();
    useTeams.setState(original, true);
    useEditor.setState(before, true);
  }
});
test('active server task remains visible until terminal or disconnected; unknown presence expires',()=>{
  assert.equal(visiblePresence([presence],{team:state},'doc','page',200).length,1);
  assert.equal(visiblePresence([presence],{},'doc','page',200).length,0);
  assert.equal(visiblePresence([presence],{team:{...state,phase:'stopped'}},'doc','page',0).length,0);
  assert.equal(visiblePresence([presence],{team:state},'other','page',0).length,0);
  assert.equal(visiblePresence([],{team:state},'doc','page',0).length,0);
});
function task(id: string, state: TeamTaskState, dependencies: string[] = []): TeamTask {
  return {
    id, state, dependencies, title: id, brief: 'Revisar el texto', criteria: ['Texto legible'],
    scope: { roots: ['frame'], components: [], variables: [], themes: false }, attempts: 1,
  };
}
const emptyProgress = { total: 0, reviewing: 0, completed: 0, running: 0, blocked: 0, pending: 0, waiting: 0, failed: 0, paused: 0 };

test('cinco entregas sin escritura esperan la revisión y solo pasan a aprobadas al confirmarse', () => {
  const tasks = Array.from({ length: 5 }, (_, i) => ({
    ...task(String(i), 'reviewing'), result: 'Cumple el criterio sin cambios.',
  }));
  const review: TeamState = { ...state, round: 1, phase: 'reviewing', tasks, checkpoint: { changed: 0, reverted: false } };
  const delivered = { ...emptyProgress, total: 5, reviewing: 5 };
  assert.deepEqual(teamProgress(review), delivered);
  assert.deepEqual(teamProgress({ ...review, phase: 'blocked', error: 'El revisor pide correcciones.' }), delivered);
  assert.deepEqual(teamProgress({ ...review, phase: 'stopped' }), delivered);
  assert.deepEqual(teamProgress({ ...review, round: 2, phase: 'planning' }), delivered);
  assert.deepEqual(teamProgress({ ...review, round: 2, phase: 'working', tasks: [task('0', 'pending')] }),
    { ...emptyProgress, total: 1, pending: 1 });
  assert.deepEqual(teamProgress({ ...review, phase: 'completed', tasks: tasks.map(t => ({ ...t, state: 'completed' })) }),
    { ...emptyProgress, total: 5, completed: 5 });
});

test('un plan vacío y las dependencias pendientes, bloqueadas o fallidas conservan su estado', () => {
  assert.deepEqual(teamProgress({ ...state, phase: 'planning', tasks: [] }), emptyProgress);
  const tasks = [
    task('a', 'running'), task('b', 'waiting', ['a']), task('c', 'failed'),
    task('d', 'blocked', ['c']), task('e', 'reviewing'), task('f', 'pending'),
  ];
  const progress = { ...emptyProgress, total: 6, running: 1, waiting: 1, failed: 1, blocked: 1, reviewing: 1, pending: 1 };
  assert.deepEqual(teamProgress({ ...state, tasks }), progress);
  // Al detener, el servidor puede publicar la fase antes de actualizar la tarea que se ejecutaba.
  assert.deepEqual(teamProgress({ ...state, phase: 'stopped', tasks }), { ...progress, running: 0, paused: 1 });
});
test('late responses cannot overwrite newer generation or newer event',()=>{
  useTeams.setState({teams:{},presence:[],objective:'Keep draft'});
  receiveTeam(state,[presence]);
  receiveTeam({...state,generation:1,phase:'completed'},[]);
  receiveTeam({...state,updatedAt:'2026-11-19T09:00:00Z',phase:'stopped'},[]);
  assert.equal(useTeams.getState().teams.team.phase,'working');assert.equal(useTeams.getState().presence.length,1);
  assert.equal(useTeams.getState().objective,'Keep draft');
  receiveTeam({...state,phase:'stopped',updatedAt:'2026-11-19T11:00:00Z'},[]);
  assert.equal(useTeams.getState().presence.length,0);
});
test('rotated polygon clipping stays within clipping frame for either winding',()=>{
  const diamond=[{x:0,y:-10},{x:20,y:10},{x:0,y:30},{x:-20,y:10}];
  const rect=[{x:0,y:0},{x:10,y:0},{x:10,y:20},{x:0,y:20}];
  for(const clip of [rect,[...rect].reverse()]) {
    const result=clipPolygon(diamond,clip);assert.ok(result.length>=4);
    assert.ok(result.every(p=>p.x>=0&&p.x<=10&&p.y>=0&&p.y<=20));
  }
  assert.deepEqual(clipPolygon(diamond,rect.map(p=>({x:p.x+100,y:p.y}))),[]);
});

test("el seguimiento elige la edición más reciente aunque lleguen lecturas en el mismo cuadro", () => {
  const edit = { agent: "Nova", action: "Diseñando", docId: "doc", nodeIds: ["frame"], at: 12 };
  const read = { ...edit, agent: "Leo", action: "Mirando", at: 14, scan: { id: "s", method: "getNodes", phase: "start" } as const };
  const earlier = { ...edit, agent: "Sol", nodeIds: ["otro"], at: 10 };
  const newer = { ...edit, agent: "Luna", nodeIds: ["igual"], at: 20 };
  const lastIds = new Map([["newer", "igual"]]);
  const previous = { untouched: { ...edit, at: 22 } };
  for (const changes of [{ read, edit, earlier }, { earlier, edit, read }]) {
    const presence = { ...previous, newer, foreign: { ...edit, docId: "otro", at: 15 }, ...changes };
    assert.deepEqual(latestFollowAction({ docId: "doc", threads: {}, presence }, previous, {}, lastIds),
      { id: "edit", entry: edit, key: "frame" });
  }
  assert.equal(latestFollowAction({ docId: "doc", threads: {}, presence: { read, ...previous } }, previous, {}, lastIds), undefined);
});

test('ordinary external frame presence uses server activity and TTL, team identities never duplicate', async()=>{
  const {framePresenceModel}=await import('../../src/editor/features/teams/teamModel.ts');
  const external={agent:'External Codex',action:'Mirando',nodeIds:['child'],docId:'doc',pageId:'page',frameId:'frame',expiresAt:500,at:0};
  const threads={t:{team:{id:'team',participantId:'member-1'}}} as unknown as Record<string,import('../../src/core/agents/chat.ts').ChatThread>;
  const ordinary={external,internal:{...external,agent:'member-1 · Diseñador'}};
  const visible=framePresenceModel([],{},ordinary,threads,'doc','page',100);
  assert.equal(visible.length,1);assert.equal(visible[0].name,'External Codex');assert.equal(visible[0].activity,'Mirando');assert.equal(visible[0].frameId,'frame');
  assert.equal(framePresenceModel([],{},ordinary,threads,'doc','page',500).length,0);
  assert.equal(framePresenceModel([],{},ordinary,threads,'doc','other',100).length,0);
  assert.equal(framePresenceModel([],{}, {},threads,'doc','page',100).length,0);
});

test('a reading agent marks every frame it looks at and flags it for the scan effect', async()=>{
  const {framePresenceModel,sameFramePresence}=await import('../../src/editor/features/teams/teamModel.ts');
  const reading={agent:'Codex',action:'Mirando',nodeIds:['a','b'],docId:'doc',pageId:'page',frameId:'f1',frameIds:['f1','f2','f1'],reading:true,expiresAt:500,at:0};
  const visible=framePresenceModel([],{},{reading},{}, 'doc','page',100);
  assert.deepEqual(visible.map(p=>p.frameId),['f1','f2']);
  assert.ok(visible.every(p=>p.reading));
  // Editar no escanea; un cliente sin frameIds sigue marcando solo frameId.
  const editing=framePresenceModel([],{},{e:{...reading,action:'Diseñando',reading:false,frameIds:undefined}},{},'doc','page',100);
  assert.deepEqual(editing.map(p=>[p.frameId,p.reading]),[['f1',false]]);
  assert.equal(sameFramePresence(visible,editing),false);
  // Tope en el cliente: nunca más de 12 frames por agente.
  const many=framePresenceModel([],{},{m:{...reading,frameIds:Array.from({length:30},(_,i)=>`f${i}`)}},{},'doc','page',100);
  assert.equal(many.length,12);
});

test('dos MCP homónimos comparten un frame sin sustituirse ni ocultarse detrás de un equipo', async () => {
  const { framePresenceModel } = await import('../../src/editor/features/teams/teamModel.ts');
  const base = { agent: 'member-1', action: 'Mirando', nodeIds: ['child'], docId: 'doc', pageId: 'page', frameId: 'frame', at: 0 };
  const threads = { t: { team: { id: 'team', participantId: 'member-1' } } } as unknown as Record<string, import('../../src/core/agents/chat.ts').ChatThread>;
  const ordinary = {
    first: { ...base, slot: 1, sessionId: '00000000-0000-4000-8000-000000000001', expiresAt: 200 },
    second: { ...base, slot: 2, sessionId: '00000000-0000-4000-8000-000000000002', expiresAt: 300 },
    internal: base,
  };
  const marks = (now: number) => framePresenceModel([], {}, ordinary, threads, 'doc', 'page', now).map(p => [p.id, p.name]);
  assert.deepEqual(marks(100), [['first', 'member-1'], ['second', 'member-1 · 2']]);
  assert.deepEqual(marks(200), [['second', 'member-1 · 2']]);
});

test('la planificación interrumpida conserva la ronda del último plan válido', async () => {
  const { planLabel } = await import('../../src/editor/features/teams/teamModel.ts');
  for (const phase of ['planning', 'stopped', 'interrupted', 'blocked', 'failed'] as const) {
    assert.equal(planLabel({ ...state, phase, round: 3, planRound: 1 }), 'Último plan · ronda 1');
    assert.equal(planLabel({ ...state, phase, round: 3 }), 'Último plan');
  }
});

test('si comparten destino la onda es del lector, independientemente del orden', async () => {
  const { framePresenceModel, scanColor } = await import('../../src/editor/features/teams/teamModel.ts');
  const reader: TeamPresence = { ...presence, participantId: 'b', activity: 'reading', color: 4,
    read: { method: 'screenshot', active: true, nodeIds: ['frame'] } };
  const markers = (items: TeamPresence[]) => framePresenceModel(items, {team:state}, {}, {}, 'doc', 'page', 0, teamDoc());
  assert.equal(scanColor(markers([presence])), undefined);
  for (const order of [[presence, reader], [reader, presence]]) {
    assert.equal(scanColor(markers(order)), markers([reader])[0].color);
  }
});
