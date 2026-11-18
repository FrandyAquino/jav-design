import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { WebSocket } from 'ws';
import { createRpc } from '../../../src/server/api/rpc.ts';
import { DocStore } from '../../../src/server/storage/documents.ts';
import { AttachmentStore } from '../../../src/server/storage/attachments.ts';
import { createEditorMessageHandler } from '../../../src/server/editor/messages.ts';

test('entrega dev conserva permisos, commit único, deshacer y persistencia',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'jav-handoff-'));const store=new DocStore(dir);
  try {
    await store.init();await store.activate(await store.create('Handoff','blank'));
    const rpc=createRpc(store,{connected:()=>false,request:async()=>null},new AttachmentStore(dir),{readOnlyOf:a=>a==='Crítico',zoneOf:a=>a==='Zona'?{zoneId:'other',name:'Otra zona'}:null});
    await rpc.batch!({ops:[{op:'insert',node:{id:'frame',type:'frame',children:[]}}]});
    const count=store.activity.length;
    const ops=[{op:'update',id:'frame',props:{devReady:true,devAnnotation:'Revisar teclado'}}];
    for(const agent of ['Crítico','Zona'])await assert.rejects(rpc.batch!({agent,ops}));
    assert.equal(store.activity.length,count);
    await rpc.batch!({agent:'Codex',ops});
    assert.equal(store.activity.length,count+1);
    const data=await rpc.getNodes!({ids:['frame'],depth:0}) as {nodes:{devAnnotation:string}[]};
    assert.equal(data.nodes[0]!.devAnnotation,'Revisar teclado');
    store.undo(store.active,'Tú');assert.equal((await store.get(store.active)).pages[0]!.children[0]!.devReady,undefined);
    store.redo(store.active,'Tú');await store.flush();
    const reloaded=new DocStore(dir);await reloaded.init();
    assert.equal((await reloaded.get(store.active)).pages[0]!.children[0]!.devReady,true);await reloaded.flush();
  } finally {await store.flush();await rm(dir,{recursive:true,force:true});}
});

test('sync tokens compara variables y temas bajo candado y rechaza lote entero obsoleto',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'jav-token-guard-'));const store=new DocStore(dir);
  try {
    await store.init();await store.activate(await store.create('Tokens','blank'));
    const rpc=createRpc(store,{connected:()=>false,request:async()=>null},new AttachmentStore(dir));
    const before=await store.get(store.active);
    const expectedVariables=JSON.stringify(before.variables),expectedThemes=JSON.stringify(before.themes??{});
    await rpc.batch!({ops:[],variables:{space:{type:'number',value:8}},expectedVariables,expectedThemes});
    const count=store.activity.length;
    await assert.rejects(rpc.batch!({ops:[{op:'insert',node:{id:'bad',type:'frame'}}],variables:{space:{type:'number',value:16}},expectedVariables,expectedThemes}),/variables cambiaron/);
    assert.equal(store.activity.length,count);assert.equal((await store.get(store.active)).variables.space!.value,8);
    assert.equal((await store.get(store.active)).pages[0]!.children.length,0);
    await assert.rejects(rpc.batch!({ops:[],expectedThemes:'incorrecto'}),/temas cambiaron/);
  } finally {await store.flush();await rm(dir,{recursive:true,force:true});}
});

test('ops con ref confirma el commit y conserva borrador al rechazar documento o expected',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'jav-handoff-ws-'));const store=new DocStore(dir);
  try {
    await store.init();await store.activate(await store.create('WS','blank'));
    const rpc=createRpc(store,{connected:()=>false,request:async()=>null},new AttachmentStore(dir));
    type Deps=Parameters<typeof createEditorMessageHandler>[0];
    const handle=createEditorMessageHandler({store,rpc,hub:{} as Deps['hub'],agents:{} as Deps['agents'],launcher:{} as Deps['launcher']});
    const replies:Record<string,unknown>[]=[];const ws={send:(text:string)=>replies.push(JSON.parse(text))} as unknown as WebSocket;
    await handle(ws,{type:'ops',ref:'ok',docId:store.active,ops:[{op:'insert',node:{type:'frame',id:'frame',devReady:true}}]});
    assert.deepEqual(replies.pop(),{type:'ops:result',ref:'ok',ok:true});
    await handle(ws,{type:'ops',ref:'stale',docId:store.active,ops:[],expectedVariables:'viejo'});
    assert.equal(replies.at(-1)!.ok,false);
    await handle(ws,{type:'ops',ref:'doc',docId:'otro',ops:[]});assert.equal(replies.at(-1)!.ok,false);
  } finally {await store.flush();await rm(dir,{recursive:true,force:true});}
});
