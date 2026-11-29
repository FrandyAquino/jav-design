import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TeamState,TeamPresence } from '../../src/core/agents/team.ts';
import { visiblePresence,teamProgress } from '../../src/editor/features/teams/teamModel.ts';
import { clipPolygon } from '../../src/editor/features/teams/presenceGeometry.ts';
import { receiveTeam,useTeams } from '../../src/editor/state/teams.ts';
const target={docId:'doc',pageId:'page',frameId:'frame'};
const state={id:'team',phase:'working',generation:2,updatedAt:'2026-11-19T10:00:00Z',target,tasks:[{state:'completed'},{state:'reviewing'},{state:'running'}]} as TeamState;
const presence={teamId:'team',participantId:'p',name:'Luna',color:0,target,activity:'editing',expiresAt:100} as TeamPresence;
test('active server task remains visible until terminal or disconnected; unknown presence expires',()=>{
  assert.equal(visiblePresence([presence],{team:state},'doc','page',200).length,1);
  assert.equal(visiblePresence([presence],{},'doc','page',200).length,0);
  assert.equal(visiblePresence([presence],{team:{...state,phase:'stopped'}},'doc','page',0).length,0);
  assert.equal(visiblePresence([presence],{team:state},'other','page',0).length,0);
  assert.equal(visiblePresence([],{team:state},'doc','page',0).length,0);
});
test('progress counts only explicitly completed tasks',()=>assert.deepEqual(teamProgress(state),{done:1,total:3}));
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
