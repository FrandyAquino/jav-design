import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChatThread } from '../../src/core/agents/chat.ts';
import { framePresenceModel, sameFramePresence } from '../../src/editor/features/teams/teamModel.ts';

const thread: ChatThread = { id:'t', agentName:'Nova', provider:'codex', model:'gpt-6.1-sol', title:'Trabajo', status:'running', sessions:{}, items:[], createdAt:'2026-01-01', updatedAt:'2026-01-01' };
const ordinary = { nova: { agent:'Nova · Diseñador', action:'Editando', nodeIds:['child'], docId:'doc', pageId:'page', frameId:'frame', expiresAt:500, at:0 } };

test('streaming y tokens no invalidan la geometría de una presencia idéntica',()=>{
  const before=framePresenceModel([],{},ordinary,{t:thread},'doc','page',10);
  const after=framePresenceModel([],{},ordinary,{t:{...thread,updatedAt:'2026-01-02',items:[{id:1,kind:'assistant',text:'Texto nuevo',at:'2026-01-02'}]}},'doc','page',20);
  assert.equal(sameFramePresence(before,after),true);
  assert.notEqual(before,after);
});

test('marcas cambian ante contenido visible, destino, color, orden, retirada o caducidad',()=>{
  const before=framePresenceModel([],{},ordinary,{t:thread},'doc','page',10);
  const mark=before[0]!;
  for(const patch of [{frameId:'other'}, {name:'Otro'}, {activity:'Leyendo'}, {color:'red'}, {expiresAt:600}]) {
    assert.equal(sameFramePresence(before,[{...mark,...patch}]),false);
  }
  assert.equal(sameFramePresence(before,[]),false);
  assert.equal(sameFramePresence(before,framePresenceModel([],{},ordinary,{t:thread},'doc','page',500)),false);
  const other={...mark,name:'Segundo'};
  assert.equal(sameFramePresence([mark,other],[other,mark]),false);
});
