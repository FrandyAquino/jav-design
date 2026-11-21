import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runRegistryJob } from '../../../src/editor/services/registryClient.ts';
import { registrySelection, registryEstimate } from '../../../src/editor/features/registries/model.ts';

test('registry jobs start once, poll receipt and return the final result', async () => {
  const actions: string[] = []; let polls = 0;
  const result = await runRegistryJob(async action => { actions.push(action); return action === 'prepare' ? {jobId:'j'} : ++polls === 1 ? {state:'running'} : {state:'done', result:{token:'p'}}; }, 'prepare', {}, new AbortController().signal, {interval:1});
  assert.deepEqual(result, {token:'p'}); assert.deepEqual(actions, ['prepare','job','job']);
});
test('registry cancellation discards late replies and never installs', async () => {
  const controller = new AbortController(); const actions:string[]=[];
  await assert.rejects(runRegistryJob(async action => { actions.push(action); if(action === 'prepare'){controller.abort();return {jobId:'j'};}return {}; },'prepare',{},controller.signal,{interval:1}), /cancel|abort/i);
  assert.equal(actions.includes('install'),false);
});
test('registry selection reports limits and estimates files separately from packages', () => {
  assert.throws(()=>registrySelection(Array.from({length:65},(_,i)=>String(i))),/64/);
  assert.deepEqual(registrySelection(['a','a','b']),['a','b']);
  assert.deepEqual(registryEstimate([{name:'a',type:'registry:ui',files:[{path:'a.tsx',type:'registry:ui'}],registryDependencies:['badge'],dependencies:['react']}]),{items:1,files:1,registryDependencies:1,packages:1});
});
test('registry deadline returns uncertainty without retrying its initiating request', async () => {
  const actions: string[] = [];
  await assert.rejects(runRegistryJob(async action => { actions.push(action); return action === 'cancel' ? {} : new Promise<Record<string,unknown>>(()=>{}); }, 'prepare', {}, new AbortController().signal, {timeout:2}), /cancelado/);
  assert.deepEqual(actions, ['prepare','cancel']);
});
test('registry failed job exposes its safe message and does not restart', async () => {
  const actions:string[]=[];
  await assert.rejects(runRegistryJob(async action => {actions.push(action);return action==='prepare'?{jobId:'j'}:{state:'error',error:'Importación no compatible'};},'prepare',{},new AbortController().signal),/no compatible/);
  assert.deepEqual(actions,['prepare','job']);
});
