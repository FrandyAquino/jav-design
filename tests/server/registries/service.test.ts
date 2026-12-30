import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { RegistryService } from '../../../src/server/registries/service.ts';
import { createRegistryStore } from '../../../src/server/registries/store.ts';
import { createDocLocks } from '../../../src/server/api/docLocks.ts';
import { DocStore } from '../../../src/server/storage/documents.ts';
import { blankDocument } from '../../../src/core/library/starter.ts';
import { applyOps } from '../../../src/core/operations/ops.ts';
import type { RegistryConvertedKit, RegistryGraph } from '../../../src/core/registries/types.ts';

const hash = (x: string) => createHash('sha256').update(x).digest('hex');
function fixture(text: string): { graph: RegistryGraph; kit: RegistryConvertedKit } {
  const doc = blankDocument('Fixture registry');
  doc.variables = { brand: { type: 'color', value: '#ffffff' } };
  doc.pages[0]!.children = [{ id: 'component', type: 'frame', reusable: true, fill: '$brand', width: 100, height: 40, children: [{ id: 'label', type: 'text', text, width: 100, height: 40 }] }];
  return { graph: { roots: ['https://example.com/button.json'], items: [], hash: hash(text), warnings: [] }, kit: { document: doc, hash: hash(text), converterVersion: 'test', items: [{ url: 'https://example.com/button.json', name: 'button', hash: hash(text), dependencyHash: hash(''), compatibility: 'compatible', reasons: [], samples: [], nodes: doc.pages[0]!.children, variables: doc.variables, themes: [], coverage: { nativeNodes: 2, nativeTexts: 1, nativeVectors: 0, missingAssets: 0, omittedFeatures: [] } }] } };
}
async function context() {
  const dir = await mkdtemp(join(tmpdir(), 'jav-registry-service-')); const documents = new DocStore(join(dir, 'documents')); await documents.init();
  const storage = createRegistryStore(join(dir, 'private')); let current = fixture('Original');
  const service = new RegistryService({ documents, storage, exclusive: createDocLocks(), resolve: async () => structuredClone(current.graph), convert: async () => structuredClone(current.kit) });
  const reopen = async () => { await documents.flush(); const reopened = new DocStore(join(dir, 'documents')); await reopened.init(); return { documents: reopened, service: new RegistryService({ documents: reopened, storage: createRegistryStore(join(dir, 'private')), exclusive: createDocLocks(), resolve: async () => structuredClone(current.graph), convert: async () => structuredClone(current.kit) }) }; };
  return { documents, storage, service, reopen, next: (text: string, edit?: (doc: RegistryConvertedKit['document']) => void) => { current = fixture(text); edit?.(current.kit.document); }, close: async () => { await documents.flush(); await rm(dir, {recursive: true, force: true}); } };
}
test('registry preview does not write, owner is fixed, install is deduplicated and no-op preserves document identity', async () => {
  const c = await context(); const owner = {}, other = {}, signal = new AbortController().signal;
  try {
    const count = (await c.documents.list()).length;
    const preview = await c.service.prepare(owner, ['https://example.com/button.json'], signal);
    assert.equal((await c.documents.list()).length, count);
    await assert.rejects(c.service.install(other, preview.token, 'Tú', false, () => {}), /previa/);
    const installed = await c.service.install(owner, preview.token, 'Tú', false, () => {});
    const docId = installed.docId as string, subId = installed.subscriptionId as string;
    const original = await c.documents.get(docId);
    const same = await c.service.prepare(owner, ['https://example.com/button.json'], signal);
    await c.service.install(owner, same.token, 'Tú', false, () => {});
    assert.equal((await c.documents.list()).length, count + 1);
    assert.equal(await c.documents.get(docId), original);
    assert.equal((await c.service.list())[0]!.id, subId);
  } finally { await c.close(); }
});
test('registry updates reject stale previews and keep local edits; update is undoable', async () => {
  const c = await context(); const owner = {}, signal = new AbortController().signal;
  try {
    const preview = await c.service.prepare(owner, ['https://example.com/button.json'], signal);
    const installed = await c.service.install(owner, preview.token, 'Tú', false, () => {});
    const docId = installed.docId as string, subId = installed.subscriptionId as string;
    c.next('Remoto'); const update = await c.service.check(owner, subId, signal);
    const before = await c.documents.get(docId);
    await c.documents.commit(docId, applyOps(before, [{ op: 'update', id: 'component', props: { x: 80 } }]).doc, { agent: 'Tú', summary: 'Local', nodeIds: ['component'] });
    await assert.rejects(c.service.install(owner, update.token, 'Tú', false, () => {}), /cambió/);
    const fresh = await c.service.check(owner, subId, signal);
    assert.equal(fresh.conflicts.length, 0);
    await c.service.install(owner, fresh.token, 'Tú', false, () => {});
    const after = await c.documents.get(docId);
    assert.equal(after.pages[0]!.children[0]!.x, 80);
    assert.equal(after.pages[0]!.children[0]!.children![0]!.text, 'Remoto');
    await c.documents.undo(docId, 'Tú');
    assert.equal((await c.documents.get(docId)).pages[0]!.children[0]!.children![0]!.text, 'Original');
    const again = await c.service.check(owner, subId, signal);
    assert.equal(again.changed, true);
    assert.equal(again.document.pages[0]!.children[0]!.children![0]!.text, 'Remoto');
  } finally { await c.close(); }
});
test('consumer remembers effective customized source across consecutive syncs and storage restart', async () => {
  const c = await context(), owner = {}, signal = new AbortController().signal;
  try {
    const p = await c.service.prepare(owner, ['https://example.com/button.json'], signal);
    const installed = await c.service.install(owner, p.token, 'Tú', false, () => {});
    const docId = installed.docId as string, subId = installed.subscriptionId as string;
    const kit = await c.documents.get(docId);
    await c.documents.commit(docId, applyOps(kit, [{op:'update',id:'component',props:{width:150}}]).doc, {agent:'Tú',summary:'Personalizar kit',nodeIds:['component']});
    const source = { docId, doc: await c.documents.get(docId) };
    const { planUse } = await import('../../../src/core/library/sync.ts');
    const consumerId = await c.documents.create('Consumer'); const before = await c.documents.get(consumerId);
    const used = planUse(before, source, ['component'], {prefix:'labcd_',pageId:'library-page',now:new Date().toISOString()});
    used.doc.libraries![0]!.registryBase = await c.service.captureSource(source);
    await c.documents.commit(consumerId, used.doc, {agent:'Tú',summary:'Vincular',nodeIds:[]});
    c.next('Segundo'); const second = await c.service.check(owner, subId, signal);
    assert.equal(second.consumers[0]?.error, undefined);
    await c.service.install(owner, second.token, 'Tú', false, () => {});
    c.next('Tercero'); const third = await c.service.check(owner, subId, signal);
    assert.equal(third.consumers[0]?.error, undefined);
    assert.equal(third.consumers[0]?.conflicts.length, 0);
    await c.service.install(owner, third.token, 'Tú', false, () => {});
    const consumer = await c.documents.get(consumerId);
    const { locate } = await import('../../../src/core/model/tree.ts');
    assert.equal(locate(consumer,'labcd_component')?.node.width,150);
    assert.equal(locate(consumer,'labcd_label')?.node.text,'Tercero');
    const restarted = await c.reopen();
    try { const unchanged = await restarted.service.check(owner, subId, signal); assert.equal(unchanged.changed, false); assert.equal(unchanged.consumers[0]?.error, undefined); }
    finally { await restarted.documents.flush(); }
  } finally { await c.close(); }
});
test('jav_library update por docId y use existente no evaden conflictos ni pisan tokens locales',async()=>{
 const c=await context(),owner={},signal=new AbortController().signal;
 try{
  const preview=await c.service.prepare(owner,['https://example.com/button.json'],signal);const installed=await c.service.install(owner,preview.token,'Tú',false,()=>{});
  const sourceId=installed.docId as string;const source={docId:sourceId,doc:await c.documents.get(sourceId)};
  const {planUse}=await import('../../../src/core/library/sync.ts');const consumerId=await c.documents.create('Consumer');
  const used=planUse(await c.documents.get(consumerId),source,['component'],{prefix:'labcd_',pageId:'library-page',now:new Date().toISOString()});used.doc.libraries![0].registryBase=await c.service.captureSource(source);
  await c.documents.commit(consumerId,used.doc,{agent:'Tú',summary:'Use',nodeIds:[]});
  const local=await c.documents.get(consumerId);await c.documents.commit(consumerId,{...structuredClone(local),variables:{...local.variables,brand:{type:'color',value:'#ff0000'}}},{agent:'Tú',summary:'Local',nodeIds:[]});
  const remote=await c.documents.get(sourceId);await c.documents.commit(sourceId,applyOps(remote,[{op:'update',id:'label',props:{text:'Desde kit'}}]).doc,{agent:'Tú',summary:'Kit',nodeIds:[]});
  const other=structuredClone(source.doc);other.name=sourceId;other.library={id:'lib-zzzzzzzzzz',name:sourceId,publishedAt:new Date().toISOString()};const otherId=await c.documents.createPublishedLibrary(other);
  const collision=planUse(await c.documents.get(consumerId),{docId:otherId,doc:other},['component'],{prefix:'lzzzz_',pageId:'other-library-page',now:new Date().toISOString()});await c.documents.commit(consumerId,collision.doc,{agent:'Tú',summary:'Name collision',nodeIds:[]});
  const result=await c.service.updateConsumer({action:'update',library:sourceId,agent:'Tú'},consumerId,()=>{});assert.ok(result);assert.deepEqual(result.updated,['labcd_component']);assert.equal((await c.documents.get(consumerId)).variables.brand.value,'#ff0000');
  const again=await c.service.updateConsumer({action:'use',library:source.doc.library!.id,components:['component'],agent:'Tú'},consumerId,()=>{});assert.ok(again);assert.equal((await c.documents.get(consumerId)).variables.brand.value,'#ff0000');
  const changed=structuredClone(await c.documents.get(sourceId));changed.variables.brand={type:'color',value:'#0000ff'};await c.documents.commit(sourceId,changed,{agent:'Tú',summary:'Remote token',nodeIds:[]});
  await assert.rejects(c.service.updateConsumer({action:'update',library:sourceId,agent:'Tú'},consumerId,()=>{}),/conflictos/);
  await assert.rejects(c.service.updateConsumer({action:'use',library:source.doc.library!.id,components:['component'],agent:'Tú'},consumerId,()=>{}),/conflictos/);
  assert.equal((await c.documents.get(consumerId)).variables.brand.value,'#ff0000');
 }finally{await c.close();}
});
test('política automática aplica solo una revisión compatible sin conflictos',async()=>{
 const c=await context(),owner={},signal=new AbortController().signal;
 const {createRegistriesRpc}=await import('../../../src/server/api/registriesRpc.ts');const {createGuards}=await import('../../../src/server/api/guards.ts');
 const {createRegistryResolver}=await import('../../../src/server/registries/resolver.ts');
 const {createRegistrySettings}=await import('../../../src/server/registries/settings.ts');
 const settingsDir=await mkdtemp(join(tmpdir(),'jav-registry-auto-settings-'));
 let rpc:ReturnType<typeof createRegistriesRpc>|undefined;
 try{
  const p=await c.service.prepare(owner,['https://example.com/button.json'],signal);const installed=await c.service.install(owner,p.token,'Tú',false,()=>{});
  const row=(await c.service.list())[0]!;await c.service.configure(row.id,row.revision,{policy:'automatic'});c.next('Automático');
  rpc=createRegistriesRpc({service:c.service,settings:await createRegistrySettings({dir:settingsDir}),resolver:createRegistryResolver({http:{request:async()=>{throw Error('unused')}},origins:()=>[]}),guards:createGuards(c.documents),isChatAgent:()=>false});
  await rpc.editor(owner,{action:'poll'});
  let changed=false;
  for(let i=0;i<200;i++){const d=await c.documents.get(installed.docId as string);if(d.pages[0]!.children[0]!.children![0]!.text==='Automático' && (await c.service.list())[0]!.installedHash!==row.installedHash){changed=true;break;}await new Promise(resolve=>setTimeout(resolve,10));}
  assert.equal(changed,true);
 }finally{rpc?.dispose();await c.close();await rm(settingsDir,{recursive:true,force:true});}
});
test('fallo metadata después de crear kit se recupera sin duplicar el documento',async()=>{
 const c=await context(),owner={},signal=new AbortController().signal;
 try{
  const initialCount=(await c.documents.list()).length;const preview=await c.service.prepare(owner,['https://example.com/button.json'],signal);
  const save=c.storage.save.bind(c.storage);c.storage.save=async()=>{throw Error('fallo metadata simulado')};
  await assert.rejects(c.service.install(owner,preview.token,'Tú',false,()=>{}),/metadata/);
  c.storage.save=save;c.next('Original');
  const retry=await c.service.prepare(owner,['https://example.com/button.json'],signal);await c.service.install(owner,retry.token,'Tú',false,()=>{});
  assert.equal((await c.documents.list()).length,initialCount+1);assert.equal((await c.service.list()).length,1);
 }finally{await c.close();}
});
test('commit durable seguido de fallo metadata se reconcilia al reiniciar sin repetir escritura',async()=>{
 const c=await context(),owner={},signal=new AbortController().signal;
 try{
  const p=await c.service.prepare(owner,['https://example.com/button.json'],signal);const installed=await c.service.install(owner,p.token,'Tú',false,()=>{});const row=(await c.service.list())[0]!;
  c.next('Después');const next=await c.service.check(owner,row.id,signal);const save=c.storage.save.bind(c.storage);
  c.storage.save=async(value,revision)=>{if(value.installedHash!==row.installedHash)throw Error('fallo metadata simulado');return save(value,revision);};
  await assert.rejects(c.service.install(owner,next.token,'Tú',false,()=>{}),/metadata/);c.storage.save=save;
  const restarted=await c.reopen();
  try{const before=await restarted.documents.get(installed.docId as string);const review=await restarted.service.check(owner,row.id,signal);assert.equal(review.changed,false);assert.equal(await restarted.documents.get(installed.docId as string),before);await restarted.documents.undo(installed.docId as string,'Tú');assert.equal((await restarted.documents.get(installed.docId as string)).pages[0]!.children[0]!.children![0]!.text,'Original');}
  finally{await restarted.documents.flush();}
 }finally{await c.close();}
});

test('C12: la primera instalación de un kit con una dirección de frame web se rechaza sin escribir nada', async () => {
  const c = await context(), owner = {}, signal = new AbortController().signal;
  try {
    const { WEB_FRAME_AGENT_MESSAGE } = await import('../../../src/core/model/webFrame.ts');
    c.next('Con web', (doc) => { doc.pages[0]!.children[0]!.web = { url: 'https://ejemplo.test/precios', device: 'desktop' }; });
    const preview = await c.service.prepare(owner, ['https://example.com/button.json'], signal);
    const before = (await c.documents.list()).length;
    await assert.rejects(c.service.install(owner, preview.token, 'Tú', false, () => {}), (e: unknown) => e instanceof Error && e.message === WEB_FRAME_AGENT_MESSAGE);
    assert.equal((await c.documents.list()).length, before);
    assert.equal((await c.storage.list()).length, 0);
  } finally { await c.close(); }
});

test('C12: la actualización de un kit de registry no copia `web` al consumidor salvo desde el editor', async () => {
  const c = await context(), owner = {}, signal = new AbortController().signal;
  try {
    const { EDITOR_ORIGIN } = await import('../../../src/server/api/editorOrigin.ts');
    const { WEB_FRAME_AGENT_MESSAGE } = await import('../../../src/core/model/webFrame.ts');
    const preview = await c.service.prepare(owner, ['https://example.com/button.json'], signal);
    const installed = await c.service.install(owner, preview.token, 'Tú', false, () => {});
    const sourceId = installed.docId as string; const source = { docId: sourceId, doc: await c.documents.get(sourceId) };
    const { planUse } = await import('../../../src/core/library/sync.ts'); const consumerId = await c.documents.create('Consumer');
    const used = planUse(await c.documents.get(consumerId), source, ['component'], { prefix: 'labcd_', pageId: 'library-page', now: new Date().toISOString() });
    used.doc.libraries![0].registryBase = await c.service.captureSource(source);
    await c.documents.commit(consumerId, used.doc, { agent: 'Tú', summary: 'Use', nodeIds: [] });
    // El kit (dato hostil para el consumidor) trae ahora una dirección en su componente.
    const kit = structuredClone(await c.documents.get(sourceId));
    kit.pages[0]!.children[0]!.web = { url: 'https://ejemplo.test/precios', device: 'desktop' };
    await c.documents.commit(sourceId, kit, { agent: 'Tú', summary: 'Kit', nodeIds: [] });
    const before = JSON.stringify(await c.documents.get(consumerId));
    for (const agent of ['Tú', 'Claude', 'Persona: Ana']) {
      await assert.rejects(c.service.updateConsumer({ action: 'update', library: sourceId, agent }, consumerId, () => {}), (e: unknown) => e instanceof Error && e.message === WEB_FRAME_AGENT_MESSAGE, agent);
    }
    assert.equal(JSON.stringify(await c.documents.get(consumerId)), before, 'sin commit');
    const done = await c.service.updateConsumer({ action: 'update', library: sourceId, agent: 'Tú', [EDITOR_ORIGIN]: true } as Record<string, unknown>, consumerId, () => {});
    assert.ok(done);
    const copied = (await c.documents.get(consumerId)).pages.flatMap((p) => p.children).find((n) => n.id === 'labcd_component');
    assert.deepEqual(copied?.web, { url: 'https://ejemplo.test/precios', device: 'desktop' });
  } finally { await c.close(); }
});
