import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createRpc } from '../../../src/server/api/rpc.ts';
import { DocStore } from '../../../src/server/storage/documents.ts';
import { AttachmentStore } from '../../../src/server/storage/attachments.ts';
import { responsiveEdit } from '../../../src/core/model/responsive.ts';
import { responsiveFixture } from '../../../scripts/shots/sprint10ResponsiveFixture.ts';
test('responsive RPC batch/import: strict validation, conflict, permissions, zones and persisted undo/redo',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'jav-responsive-'));const store=new DocStore(dir);await store.init();
 try{
  const rpc=createRpc(store,{connected:()=>true,request:async()=>({ok:true})},new AttachmentStore(dir),{readOnlyOf:a=>a==='Critic',zoneOf:a=>a==='Zone'?{zoneId:'r-row',name:'Row'}:null,groupDocOf:a=>a==='Other'?'other-doc':null});
  const {id}=await rpc.importDocument!({content:JSON.stringify(responsiveFixture()),name:'Responsive',strict:true,open:true}) as {id:string};
  const before=await store.get(id),op=responsiveEdit(before,'r-title','tablet',{fontSize:36});
  for(const agent of ['Critic','Zone','Other'])await assert.rejects(rpc.batch!({docId:id,agent,ops:[op]}));
  await rpc.batch!({docId:id,agent:'Designer',ops:[op]});assert.equal((await store.get(id)).pages[0]!.children[0]!.children![0]!.breakpoints!.tablet!.fontSize,36);
  const activity=store.activity.length;await assert.rejects(rpc.batch!({docId:id,ops:[{op:'update',id:'r-web',props:{padding:0}},op]}),/cambi/);assert.equal(store.activity.length,activity);assert.equal((await store.get(id)).pages[0]!.children[0]!.padding,48);
  assert.ok(store.undo(id,'Tú'));assert.equal((await store.get(id)).pages[0]!.children[0]!.children![0]!.breakpoints!.tablet!.fontSize,40);assert.ok(store.redo(id,'Tú'));
  await assert.rejects(rpc.batch!({docId:id,ops:[{op:'update',id:'r-web',props:{breakpoints:{mobile:{ref:'x'}}}}]}));
  const bad=responsiveFixture();bad.pages[0]!.children[0]!.breakpoints={mobile:{width:Infinity}};await assert.rejects(rpc.importDocument!({content:JSON.stringify(bad),strict:true,open:false,name:'Invalid'}));
  await store.flush();const reopened=new DocStore(dir);await reopened.init();assert.deepEqual((await reopened.get(id)).pages,(await store.get(id)).pages);await reopened.flush();
 }finally{await store.flush();await rm(dir,{recursive:true,force:true});}
});
