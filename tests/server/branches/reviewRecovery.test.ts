import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DocStore } from '../../../src/server/storage/documents.ts';
import { BranchStore } from '../../../src/server/branches/store.ts';
import { createBranchesRpc } from '../../../src/server/api/branchesRpc.ts';
import { createDocLocks } from '../../../src/server/api/docLocks.ts';
import { cloneDocumentData } from '../../../src/core/model/clone.ts';
async function fixture(count: number, run: (s: {store:DocStore; branches:BranchStore; rpc:ReturnType<typeof createBranchesRpc>;id:string;branchId:string;documentId:string})=>Promise<void>) {
 const dir=await mkdtemp(join(tmpdir(),'jav-branch-review-')); const store=new DocStore(dir);await store.init();
 const branches=new BranchStore({dir:join(dir,'.branches')});await branches.init();
 const rpc=createBranchesRpc({store,branches,exclusive:createDocLocks()});
 try { const id=await store.create('Original'); const doc=cloneDocumentData(await store.get(id));doc.pages[0].children=Array.from({length:count},(_,i)=>({id:`n${i}`,type:'rect' as const,x:0,width:10,height:10}));await store.commit(id,doc,{agent:'Tú',summary:'base',nodeIds:[]});
 const {branch}=await rpc.create({id,name:'Rama'});const changed=cloneDocumentData(await store.get(branch.branchId));for(const node of changed.pages[0].children)node.x=10;await store.commit(branch.branchId,changed,{agent:'Tú',summary:'cambio',nodeIds:[]});await run({store,branches,rpc,id,branchId:branch.id,documentId:branch.branchId});
 } finally {await store.flush();await rm(dir,{recursive:true,force:true});}
}
test('1001 cambios requieren todas las páginas; repetir un cursor es idempotente',async()=>fixture(1001,async({rpc,id,branchId})=>{
 const first=(await rpc.review({id,branchId})).review;assert.equal(first.token,null);assert.equal(first.totalChanges,1001);assert.equal(first.details.length,1000);assert.ok(first.nextCursor);
 const second=(await rpc.review({id,branchId,cursor:first.nextCursor})).review;assert.equal(second.offset,1000);assert.equal(second.details.length,1);assert.ok(second.token);
 const retry=(await rpc.review({id,branchId,cursor:first.nextCursor})).review;assert.deepEqual(retry,second);
 await rpc.merge({id,branchId,reviewToken:second.token});
}));
test('una página pendiente queda obsoleta al cambiar cualquier cabeza',async()=>fixture(1001,async({rpc,store,id,branchId,documentId})=>{
 const first=(await rpc.review({id,branchId})).review;const doc=cloneDocumentData(await store.get(documentId));doc.pages[0].children[0].y=25;await store.commit(documentId,doc,{agent:'Tú',summary:'nuevo',nodeIds:[]});
 await assert.rejects(rpc.review({id,branchId,cursor:first.nextCursor}),/cambió|caducó/);
}));
test('fallo después del commit confirma aplicación y reconcilia al reabrir sin otro commit',async()=>fixture(1,async({rpc,store,branches,id,branchId})=>{
 const review=(await rpc.review({id,branchId})).review;const original=branches.markMerged.bind(branches);branches.markMerged=async()=>{throw new Error('disco');};
 const result=await rpc.merge({id,branchId,reviewToken:review.token});assert.match(result.warning??'',/aplicó/);assert.equal((await store.get(id)).pages[0].children[0].x,10);
 assert.ok((await branches.get(branchId))?.pendingMerge);
 const before=(await store.historyView(id)).undo.length;branches.markMerged=original;
 const reopened=new BranchStore({dir:branches.dir});const restarted=createBranchesRpc({store,branches:reopened,exclusive:createDocLocks()});
 assert.equal((await restarted.list({id})).branches[0].merged,true);assert.equal((await store.historyView(id)).undo.length,before);
 await assert.rejects(restarted.merge({id,branchId,reviewToken:review.token}),/cambió|caducó/);
}));
test('fallo al registrar la intención no modifica el original',async()=>fixture(1,async({rpc,store,branches,id,branchId})=>{
 const review=(await rpc.review({id,branchId})).review;branches.beginMerge=async()=>{throw new Error('disco');};
 await assert.rejects(rpc.merge({id,branchId,reviewToken:review.token}));assert.equal((await store.get(id)).pages[0].children[0].x,0);
}));
test('no se puede usar el id de revisión para saltar las páginas no mostradas',async()=>fixture(2001,async({rpc,id,branchId})=>{
 const first=(await rpc.review({id,branchId})).review;const session=first.nextCursor!.split(':')[0];
 await assert.rejects(rpc.merge({id,branchId,reviewToken:session}),/cambió|caducó/);
 await assert.rejects(rpc.review({id,branchId,cursor:`${session}:2000`}),/cambió|caducó/);
 const second=(await rpc.review({id,branchId,cursor:first.nextCursor})).review;assert.equal(second.token,null);
 const last=(await rpc.review({id,branchId,cursor:second.nextCursor})).review;assert.ok(last.token);assert.equal(last.details.length,1);
}));
test('reiniciar DocStore recupera el resultado duradero y no repite la fusión',async()=>fixture(1,async({rpc,store,branches,id,branchId})=>{
 const review=(await rpc.review({id,branchId})).review;branches.markMerged=async()=>{throw new Error('disco');};
 await rpc.merge({id,branchId,reviewToken:review.token});await store.flush();
 const cold=new DocStore(store.dir);await cold.init();
 try {
  const restarted=createBranchesRpc({store:cold,branches:new BranchStore({dir:branches.dir}),exclusive:createDocLocks()});
  assert.equal((await restarted.list({id})).branches[0].merged,true);
  assert.equal((await cold.get(id)).pages[0].children[0].x,10);
  cold.undo(id,'Tú');assert.equal((await cold.get(id)).pages[0].children[0].x,0);
 } finally {await cold.flush();}
}));
test('un estado intercalado desconocido conserva el journal y bloquea otra escritura',async()=>fixture(1,async({rpc,store,branches,id,branchId})=>{
 const review=(await rpc.review({id,branchId})).review;const mark=branches.markMerged.bind(branches);branches.markMerged=async()=>{throw new Error('disco');};
 await rpc.merge({id,branchId,reviewToken:review.token});branches.markMerged=mark;
 const later=cloneDocumentData(await store.get(id));later.pages[0].children[0].y=99;await store.commit(id,later,{agent:'Tú',summary:'después',nodeIds:[]});
 const restarted=createBranchesRpc({store,branches,exclusive:createDocLocks()});
 assert.equal((await restarted.list({id})).branches[0].pending,true);
 await assert.rejects(restarted.review({id,branchId}),/fusión pendiente/);
 assert.equal((await store.get(id)).pages[0].children[0].y,99);
}));
test('intención sin commit se limpia tras reinicio sin aplicar automáticamente',async()=>fixture(1,async({rpc,store,branches,id,branchId})=>{
 const review=(await rpc.review({id,branchId})).review;const commit=store.commitIf.bind(store);store.commitIf=async()=>false;
 await assert.rejects(rpc.merge({id,branchId,reviewToken:review.token}),/cambió|caducó/);store.commitIf=commit;
 assert.ok((await branches.get(branchId))?.pendingMerge);
 const restarted=createBranchesRpc({store,branches:new BranchStore({dir:branches.dir}),exclusive:createDocLocks()});
 assert.equal((await restarted.list({id})).branches[0].pending,undefined);
 assert.equal((await store.get(id)).pages[0].children[0].x,0);
 assert.ok((await restarted.review({id,branchId})).review.token);
}));
