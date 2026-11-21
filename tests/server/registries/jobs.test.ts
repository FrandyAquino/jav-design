import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RegistryJobs } from '../../../src/server/registries/jobs.ts';

test('registry jobs bind ownership, cancel work and never expose another owner result', async () => {
  const jobs = new RegistryJobs(); const a = {}, b = {};
  const id = jobs.start(a, async signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('cancelado')))));
  assert.throws(() => jobs.read(b, id), /trabajo/);
  jobs.cancel(b); assert.equal(jobs.read(a, id).state, 'running');
  jobs.cancel(a); await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(jobs.read(a, id).state, 'cancelled');
  jobs.dispose();
});
test('registry job capacity is acquired synchronously and successful work is not replayed', async () => {
  const jobs = new RegistryJobs(); const owner = {}; let runs = 0;
  const id = jobs.start(owner, async () => { runs++; return { ok: true }; });
  assert.throws(() => jobs.start(owner, async () => ({})), /activo/);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(jobs.read(owner, id).result, { ok: true });
  assert.deepEqual(jobs.read(owner, id).result, { ok: true });
  assert.equal(runs, 1); jobs.dispose();
});
test('validación sincrónica fallida libera la reserva del trabajo',async()=>{
 const jobs=new RegistryJobs(),owner={};
 const id=jobs.start(owner,()=>{throw new Error('Entrada inválida');});
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(jobs.read(owner,id).state,'error');
 const next=jobs.start(owner,async()=>({ok:true}));
 await new Promise(resolve=>setTimeout(resolve,0));assert.equal(jobs.read(owner,next).state,'done');jobs.dispose();
});
