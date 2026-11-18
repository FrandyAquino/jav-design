import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPluginsRpc } from '../../../src/server/api/pluginsRpc.ts';
import { createDocLocks } from '../../../src/server/api/docLocks.ts';
import { createRpc } from '../../../src/server/api/rpc.ts';
import { DocStore } from '../../../src/server/storage/documents.ts';
import { AttachmentStore } from '../../../src/server/storage/attachments.ts';
import type { PluginRuntime } from '../../../src/server/plugins/runtime.ts';
import type { PluginInfo } from '../../../src/core/plugins/plugin.ts';
async function fixture(runtime:PluginRuntime){
 const dir=await mkdtemp(join(tmpdir(),'jav-plugins-rpc-')),store=new DocStore(dir);await store.init();await store.activate(await store.create('Plugins','blank'));
 const exclusive=createDocLocks(),base=createRpc(store,{connected:()=>false,request:async()=>null},new AttachmentStore(dir),{exclusive});
 const rpc=await createPluginsRpc({store,exclusive,batch:base.batch!,directory:join(dir,'plugins'),runtime}); const owner={};
 const result=await rpc.request(owner,{action:'install',plugin:{id:'example',name:'Example',apiVersion:1,permissions:['document:read','design:write'],source:'return {}'}});
 const info=(result.plugins as PluginInfo[])[0]!;
 const params={action:'run',docId:store.active,pluginId:info.id,hash:info.hash,grants:['document:read','design:write']};
 return{rpc,base,store,owner,params,async close(){await rpc.dispose();await store.flush();await rm(dir,{recursive:true,force:true})}};
}
test('plugin permission/hash checks precede runtime; real batch mutation is one undoable commit',async()=>{
 let calls=0,input:unknown;const runtime:PluginRuntime={run:async(_source,value)=>{calls++;input=value;return{ops:[{op:'insert',node:{type:'rect',width:44,height:22}}]}},dispose:async()=>{}};
 const f=await fixture(runtime);try{
 assert.equal((await f.rpc.request(f.owner,{...f.params,hash:'0'.repeat(64)})).ok,false);assert.equal(calls,0);
 assert.equal((await f.rpc.request(f.owner,{...f.params,grants:['filesystem']})).ok,false);assert.equal(calls,0);
 const before=JSON.stringify(await f.store.get()),count=f.store.activity.length;
 assert.equal((await f.rpc.request(f.owner,{...f.params,grants:['document:read']})).ok,false);assert.equal(JSON.stringify(await f.store.get()),before);
 const result=await f.rpc.request(f.owner,f.params);assert.equal(result.ok,true);assert.equal(result.applied,1);
 assert.equal(f.store.activity.length,count+1);assert.equal((await f.store.get()).pages[0]!.children[0]!.width,44);
 assert.ok((input as {document:unknown}).document);assert.ok(f.store.undo(f.store.active,'Tú'));assert.equal(JSON.stringify(await f.store.get()),before);
 }finally{await f.close()}
});
test('revision changes and owner cancellation reject runtime output without committing',async()=>{
 let release!:(value:unknown)=>void,started!:()=>void;
 let ready=new Promise<void>(r=>{started=r});
 const runtime:PluginRuntime={run:async()=>{started();return new Promise(resolve=>{release=resolve})},dispose:async()=>{}};
 const f=await fixture(runtime);try{
 const pending=f.rpc.request(f.owner,f.params);await ready;
 await f.base.batch!({ops:[{op:'insert',node:{type:'rect',width:7,height:7}}]});
 release({ops:[{op:'insert',node:{type:'rect',width:99,height:99}}]});assert.equal((await pending).ok,false);
 assert.equal((await f.store.get()).pages[0]!.children.length,1);
 ready=new Promise<void>(r=>{started=r});const cancelled=f.rpc.request(f.owner,f.params);await ready;
 const count=f.store.activity.length;f.rpc.disconnect(f.owner);release({ops:[{op:'delete',id:'any'}]});assert.equal((await cancelled).ok,false);assert.equal(f.store.activity.length,count);
 }finally{await f.close()}
});
test('another connection cannot cancel the owner and no-read grant withholds input',async()=>{
 let release!:(value:unknown)=>void,started!:()=>void,input:unknown,signal:AbortSignal|undefined;
 const ready=new Promise<void>(r=>{started=r});
 const runtime:PluginRuntime={run:async(_source,value,s)=>{input=value;signal=s;started();return new Promise(resolve=>{release=resolve})},dispose:async()=>{}};
 const f=await fixture(runtime);try{
 const pending=f.rpc.request(f.owner,{...f.params,grants:[]});await ready;await f.rpc.request({},{action:'cancel'});assert.equal(signal!.aborted,false);assert.equal('document' in (input as object),false);
 release({message:'Done'});assert.equal((await pending).ok,true);
 }finally{await f.close()}
});
