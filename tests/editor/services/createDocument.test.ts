import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDocumentConfirmed, DocumentCreationError } from '../../../src/editor/services/createDocument.ts';

test('creation returns confirmed identity and sends exactly one signed request', async t => {
  const calls:RequestInit[]=[];
  t.mock.method(globalThis,'fetch',async (_url:unknown, init:RequestInit)=>{calls.push(init);return Response.json({ok:true,result:{id:'project-a',active:'project-a'}});});
  assert.deepEqual(await createDocumentConfirmed('Proyecto A','blank'),{id:'project-a'});
  assert.equal(calls.length,1);
  assert.deepEqual(JSON.parse(String(calls[0]?.body)),{method:'createDocument',params:{name:'Proyecto A',template:'blank',agent:'Tú'}});
});
test('server rejection is definite and preserves its message', async t => {
  t.mock.method(globalThis,'fetch',async ()=>Response.json({ok:false,error:'Nombre inválido'},{status:400}));
  await assert.rejects(createDocumentConfirmed('A','blank'),e=>e instanceof DocumentCreationError&&!e.uncertain&&e.message==='Nombre inválido');
});
test('lost or malformed creation result is unknown and never replayed', async t => {
  let calls=0;
  t.mock.method(globalThis,'fetch',async ()=>{calls++;throw new TypeError('connection lost');});
  await assert.rejects(createDocumentConfirmed('A','blank'),e=>e instanceof DocumentCreationError&&e.uncertain);
  assert.equal(calls,1);
  t.mock.restoreAll();
  t.mock.method(globalThis,'fetch',async ()=>{calls++;return Response.json({ok:true,result:{id:'../invalid'}});});
  await assert.rejects(createDocumentConfirmed('B','blank'),e=>e instanceof DocumentCreationError&&e.uncertain);
  assert.equal(calls,2);
});
