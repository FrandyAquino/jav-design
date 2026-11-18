import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DocStore } from '../../../src/server/storage/documents.ts';
import { AttachmentStore } from '../../../src/server/storage/attachments.ts';
import { createRpc } from '../../../src/server/api/rpc.ts';
import { CODE_ABORT } from '../../../src/server/api/codeRpc.ts';
import type { CodeRuntime, CodeExecution } from '../../../src/server/code/types.ts';
import type { CommentThread } from '../../../src/core/model/comments.ts';
import { createRevertRecord, recordCommit, planRevert } from '../../../src/core/operations/revert.ts';
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
async function fixture(runtime:CodeRuntime){
 const dir=await mkdtemp(join(tmpdir(),'jav-code-rpc-')),store=new DocStore(dir);await store.init();await store.activate(await store.create('Code','blank'));
 const attachments=new AttachmentStore(dir);
 const rpc=createRpc(store,{connected:()=>false,request:async()=>{throw Error('no editor')}},attachments,{codeRuntime:runtime,readOnlyOf:a=>a==='Critic',groupDocOf:a=>a==='Group'?store.active:null,zoneOf:a=>a==='Zone'?{zoneId:'root',name:'Root'}:null});
 await rpc.batch({docId:store.active,ops:[{op:'insert',node:{id:'root',type:'frame',width:100,height:80,code:{kind:'generator',source:'export default ()=>[]'},children:[{id:'old',type:'rect',width:20,height:20}]}}]});
 return {store,rpc,attachments,close:async()=>{await runtime.dispose();await store.flush();await rm(dir,{recursive:true,force:true});}};
}
function fake(){let calls=0,stops=0;let produce:()=>Promise<CodeExecution>=async()=>({kind:'generator',nodes:[{type:'rect',width:50,height:30}],input:async()=>({width:100,height:80,src:png}),capture:async()=>({width:100,height:80,src:png}),stop:async()=>{stops++}});const runtime:CodeRuntime={start:async()=>{calls++;return produce()},dispose:async()=>{}};return {runtime,get calls(){return calls},get stops(){return stops},set produce(fn:()=>Promise<CodeExecution>){produce=fn}};}
test('code RPC guards precede execution; generator replacement preserves identity and single undo',async()=>{
 const stub=fake(),f=await fixture(stub.runtime);try{
  for(const agent of ['Critic','Group','Zone'])await assert.rejects(f.rpc.runCode({docId:f.store.active,id:'root',agent}));assert.equal(stub.calls,0);
  await assert.rejects(f.rpc.runCode({docId:f.store.active,id:'root',keepAlive:'yes'}));assert.equal(stub.calls,0);
  const before=f.store.activity.length;const result=await f.rpc.runCode({docId:f.store.active,id:'root',agent:'Nova',variables:{injected:{type:'color',value:'#ff0000'}}}) as {saved:boolean};assert.equal(result.saved,true);assert.equal(f.store.activity.length,before+1);assert.equal(f.store.activity.at(-1)!.agent,'Nova');assert.equal(stub.stops,1);
  assert.equal((await f.store.get()).variables.injected,undefined);const root=(await f.store.get()).pages[0]!.children[0]!;assert.equal(root.id,'root');assert.equal(root.children?.[0]?.children?.[0]?.width,50,JSON.stringify((await f.store.get()).pages));
  assert.ok(f.store.undo(f.store.active,'Nova'));assert.equal((await f.store.get()).pages[0]!.children[0]!.children![0]!.id,'old');
 }finally{await f.close()}
});
test('pending source/revision change and invalid output preserve old result',async()=>{
 const stub=fake(),f=await fixture(stub.runtime);try{
  let resolve!:(v:CodeExecution)=>void;let started!:()=>void;const ready=new Promise<void>(r=>{started=r});stub.produce=()=>{started();return new Promise(r=>{resolve=r})};
  const pending=f.rpc.runCode({docId:f.store.active,id:'root'});await ready;
  await f.rpc.batch({ops:[{op:'update',id:'old',props:{width:21}}]});
  resolve({kind:'generator',nodes:[{type:'rect',width:50}],input:async()=>{throw Error()},capture:async()=>{throw Error()},stop:async()=>{}});
  await assert.rejects(pending);assert.equal((await f.store.get()).pages[0]!.children[0]!.children![0]!.id,'old');
  stub.produce=async()=>({kind:'generator',nodes:[{type:'rect',width:'invalid'}],input:async()=>{throw Error()},capture:async()=>{throw Error()},stop:async()=>{}});
  await assert.rejects(f.rpc.runCode({docId:f.store.active,id:'root'}));assert.equal((await f.store.get()).pages[0]!.children[0]!.children![0]!.id,'old');
 }finally{await f.close()}
});
test('live React binds caller/doc/frame, inputs ephemeral, save atomic, socket abort stops',async()=>{
 const stub=fake(),f=await fixture(stub.runtime);try{
  await f.rpc.batch({ops:[{op:'update',id:'root',props:{code:{kind:'react',source:'export default ()=>null'}}}]});
  let stopped=0;stub.produce=async()=>({kind:'react',snapshot:{width:100,height:80,src:png},input:async()=>({width:100,height:80,src:png}),capture:async()=>({width:100,height:80,src:png}),stop:async()=>{stopped++}});
  const beforePreview=f.store.activity.length,revision=f.store.headRevision(f.store.active);
  const controller=new AbortController(),result=await f.rpc.runCode({docId:f.store.active,id:'root',agent:'Nova',keepAlive:true,[CODE_ABORT]:controller.signal}) as {sessionId:string;saved:boolean};
  assert.equal(result.saved,false);
  assert.equal(f.store.activity.length,beforePreview);
  assert.equal(f.store.headRevision(f.store.active),revision);
  assert.equal((await f.store.get()).pages[0]!.children[0]!.children![0]!.id,'old');
  const params={docId:f.store.active,id:'root',agent:'Nova',sessionId:result.sessionId};
  await assert.rejects(f.rpc.codeSession({...params,agent:'Other',action:'input',input:{type:'click',x:0,y:0}}));
  const count=f.store.activity.length;await f.rpc.codeSession({...params,action:'input',input:{type:'click',x:1,y:1}});assert.equal(f.store.activity.length,count);
  await f.rpc.codeSession({...params,action:'save'});assert.equal(f.store.activity.length,count+1);
  controller.abort();await new Promise(resolve=>setImmediate(resolve));assert.equal(stopped,1);
  await assert.rejects(f.rpc.codeSession({...params,action:'save'}));
 }finally{await f.close()}
});
test('permission revoked during a live session denies save without mutation and releases execution',async()=>{
 const stub=fake(),f=await fixture(stub.runtime);let denied=false,stopped=0;
 try{
  await f.rpc.batch({ops:[{op:'update',id:'root',props:{code:{kind:'react',source:'export default ()=>null'}}}]});
  stub.produce=async()=>({kind:'react',snapshot:{width:100,height:80,src:png},input:async()=>({width:100,height:80,src:png}),capture:async()=>({width:100,height:80,src:png}),stop:async()=>{stopped++}});
  const rpc=createRpc(f.store,{connected:()=>false,request:async()=>({})},f.attachments,{codeRuntime:stub.runtime,readOnlyOf:a=>denied&&a==='Nova'});
  const result=await rpc.runCode({docId:f.store.active,id:'root',agent:'Nova',keepAlive:true}) as {sessionId:string};
  const before=JSON.stringify(await f.store.get()),activity=f.store.activity.length;
  denied=true;
  await assert.rejects(rpc.codeSession({docId:f.store.active,id:'root',agent:'Nova',sessionId:result.sessionId,action:'save'}),/solo puede mirar/);
  assert.equal(JSON.stringify(await f.store.get()),before);assert.equal(f.store.activity.length,activity);assert.equal(stopped,1);
 }finally{await f.close()}
});

test('code replacement preserves root comments, orphans removed children and retains human replies on checkpoint revert',async()=>{
 const stub=fake(),f=await fixture(stub.runtime);
 try {
  const root=(await f.rpc.createComment({anchor:{kind:'node',nodeId:'root'},body:'Root',agent:'Tú'})) as {comment:CommentThread};
  const child=(await f.rpc.createComment({anchor:{kind:'node',nodeId:'old'},body:'Child',agent:'Tú'})) as {comment:CommentThread};
  const before=await f.store.get();
  await f.rpc.runCode({docId:f.store.active,id:'root',agent:'Nova'});
  const after=await f.store.get();
  assert.equal(after.comments!.find(c=>c.id===root.comment.id)!.anchor.orphaned,undefined);
  assert.equal(after.comments!.find(c=>c.id===child.comment.id)!.anchor.orphaned,true);
  await f.store.undo(f.store.active,'Tú');
  assert.equal((await f.store.get()).comments!.find(c=>c.id===child.comment.id)!.anchor.orphaned,undefined);
  await f.store.redo(f.store.active,'Tú');
  const record=createRevertRecord();recordCommit(record,before,after);
  const reply=await f.rpc.replyComment({id:child.comment.id,body:'Human reply',expectedRevision:child.comment.revision,expectedVersion:child.comment.version,agent:'Tú'}) as {comment:CommentThread};
  const human=await f.store.get();
  await f.rpc.setCommentResolved({id:child.comment.id,resolved:true,expectedRevision:reply.comment.revision,expectedVersion:reply.comment.version,agent:'Nova'});
  recordCommit(record,human,await f.store.get());
  const reverted=planRevert(record,await f.store.get());
  assert.ok(reverted.doc.comments!.find(c=>c.id===child.comment.id)!.messages.some(m=>m.body==='Human reply'));
  assert.ok(reverted.conflicts.some(c=>c.kind==='comment'&&c.id===child.comment.id));
 } finally {await f.close()}
});

test('a comment commit invalidates a live code session without changing its saved result',async()=>{
 const stub=fake(),f=await fixture(stub.runtime);let stopped=0;
 try {
  await f.rpc.batch({ops:[{op:'update',id:'root',props:{code:{kind:'react',source:'export default ()=>null'}}}]});
  stub.produce=async()=>({kind:'react',snapshot:{width:100,height:80,src:png},input:async()=>({width:100,height:80,src:png}),capture:async()=>({width:100,height:80,src:png}),stop:async()=>{stopped++}});
  const result=await f.rpc.runCode({docId:f.store.active,id:'root',agent:'Nova',keepAlive:true}) as {sessionId:string};
  await f.rpc.createComment({anchor:{kind:'node',nodeId:'root'},body:'Review during preview',agent:'Tú'});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(stopped,1);
  await assert.rejects(f.rpc.codeSession({docId:f.store.active,id:'root',agent:'Nova',sessionId:result.sessionId,action:'save'}));
  assert.equal((await f.store.get()).pages[0]!.children[0]!.children![0]!.id,'old');
 } finally {await f.close()}
});
