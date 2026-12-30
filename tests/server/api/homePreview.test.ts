import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blankDocument } from '../../../src/core/library/starter.ts';
import { createHomePreviewRpc, HOME_PREVIEW_EDITOR, HOME_PREVIEW_ABORT, HOME_PREVIEW_CSP, renderHomePreview } from '../../../src/server/api/homePreview.ts';
import { DocStore } from '../../../src/server/storage/documents.ts';

const doc = () => {
  const d=blankDocument('Real project');
  d.pages[0].children=[{id:'frame',type:'frame',name:'Real screen',width:1200,height:800,fill:'#123456',children:[{id:'title',type:'text',text:'Actual title',fontSize:42}]}];
  return d;
};
test('real preview preserves rendered content and source; strips scripts, links, source and network',async()=>{
  const d=doc();d.pages[0].children[0].href='https://example.com';
  d.pages[0].children[0].children!.push({id:'remote',type:'image',src:'https://example.com/private.png',width:100,height:100});
  const before=JSON.stringify(d),r=await renderHomePreview(d);
  assert.ok(r.html?.includes('Actual title'));assert.ok(r.html?.includes('#123456'));assert.ok(r.limited);
  assert.equal(JSON.stringify(d),before);assert.ok(r.html?.includes(HOME_PREVIEW_CSP));
  assert.ok(!r.html?.includes('<script'));assert.ok(!r.html?.includes('https://example.com'));assert.ok(!r.html?.includes(' href='));
});
test('variable colors inside paints resolve, and large trees are bounded',async()=>{
  const d=doc();d.variables.brand={type:'color',value:'#abcdef'};Object.assign(d.pages[0].children[0],{fill:{type:'solid',color:'$brand'}});
  d.pages[0].children[0].children=Array.from({length:1000},(_,i)=>({id:`t-${i}`,type:'text' as const,text:`Real ${i}`,fontSize:12}));
  const r=await renderHomePreview(d);assert.ok(r.html?.includes('#abcdef'));assert.ok(r.limited);assert.ok(r.html!.length<600000);assert.ok(!r.html!.includes('Real 999'));
});
test('empty and unsupported pages are distinct',async()=>{
  const d=blankDocument('Empty');assert.equal((await renderHomePreview(d)).empty,true);
  d.pages[0].children=[{id:'text',type:'text',text:'Loose text'}];const r=await renderHomePreview(d);assert.equal(r.empty,false);assert.equal(r.limited,true);
});
test('only injected editor identity can preview, preserving read-only guard',async()=>{
  let reads=0;const rpc=createHomePreviewRpc({readRegular:async()=>{reads++;return doc();}}, p=>{if((p as {blocked?:boolean}).blocked)throw Error('read only');});
  await assert.rejects(rpc.getHomePreview({docId:'a',HOME_PREVIEW_EDITOR:true}),/solo/);
  await assert.rejects(rpc.getHomePreview({docId:'a',blocked:true,[HOME_PREVIEW_EDITOR]:true}),/read only/);
  for (const params of [{agent:'Designer',permissions:{export:false}},{agent:42},{agent:null},{chat:true}]) await assert.rejects(rpc.getHomePreview({docId:'a',...params,[HOME_PREVIEW_EDITOR]:true}),/solo/);
  await assert.rejects(rpc.getHomePreview({docId:'../a',[HOME_PREVIEW_EDITOR]:true}),/inválido/);
  assert.equal(reads,0);
  assert.ok((await rpc.getHomePreview({docId:'a',[HOME_PREVIEW_EDITOR]:true})).html?.includes('Actual title'));
});
test('preview reads an inactive document without switching it or changing its file',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'jav-preview-'));const store=new DocStore(dir);
  try{await store.init();const first=await store.create('First','blank');await store.activate(first);const second=await store.importDocument(JSON.stringify(doc()),'Second');await store.flush();
    const before=await readFile(join(dir,second.id+'.jav'),'utf8');const rpc=createHomePreviewRpc(store,()=>{});const result=await rpc.getHomePreview({docId:second.id,[HOME_PREVIEW_EDITOR]:true});
    assert.ok(result.html?.includes('Actual title'));assert.equal(store.active,first);await store.flush();assert.equal(await readFile(join(dir,second.id+'.jav'),'utf8'),before);
  }finally{await store.flush();await rm(dir,{recursive:true,force:true});}
});
test('kit preview uses actual existing demo without creating a project',async()=>{
  let reads=0;const rpc=createHomePreviewRpc({readRegular:async()=>{reads++;return null;}},()=>{});const r=await rpc.getHomePreview({kitId:'jav',[HOME_PREVIEW_EDITOR]:true});assert.ok(r.html);assert.equal(r.name,'Jav Kit');assert.equal(reads,0);
});

test('cancelled queued and active requests release slots without stale rendering',async()=>{
  const releases:(()=>void)[]=[];let reads=0;
  const rpc=createHomePreviewRpc({readRegular:async()=>{reads++;await new Promise<void>(r=>releases.push(r));return doc();}},()=>{});
  const a=new AbortController(),b=new AbortController(),c=new AbortController();
  const first=rpc.getHomePreview({docId:'a',[HOME_PREVIEW_EDITOR]:true,[HOME_PREVIEW_ABORT]:a.signal});
  const second=rpc.getHomePreview({docId:'b',[HOME_PREVIEW_EDITOR]:true,[HOME_PREVIEW_ABORT]:b.signal});
  const queued=rpc.getHomePreview({docId:'c',[HOME_PREVIEW_EDITOR]:true,[HOME_PREVIEW_ABORT]:c.signal});
  await new Promise(r=>setTimeout(r,0));assert.equal(reads,2);
  c.abort();await assert.rejects(queued);assert.equal(reads,2);
  a.abort();releases[0]();await assert.rejects(first);
  const next=rpc.getHomePreview({docId:'d',[HOME_PREVIEW_EDITOR]:true});await new Promise(r=>setTimeout(r,0));assert.equal(reads,3);
  releases[1]();releases[2]();await second;await next;
});

test('generated table/chart/vector output is bounded before rendering',async()=>{
  const d=doc(), source=JSON.stringify(d);
  const table={columns:Array.from({length:30},()=>1),rows:Array.from({length:100},()=>Array.from({length:30},()=>'')),header:true};
  d.pages[0].children[0].children!.push(...Array.from({length:699},(_,i)=>({id:`table-${i}`,type:'table' as const,table,width:100,height:100})));
  const before=JSON.stringify(d),r=await renderHomePreview(d);assert.ok(r.html?.includes('Actual title'));assert.ok(r.limited);assert.ok(r.html!.length<20000);assert.equal(JSON.stringify(d),before);
  assert.notEqual(before,source);
  const charts=doc();charts.pages[0].children[0].children!.push(...Array.from({length:50},(_,i)=>({id:`chart-${i}`,type:'frame' as const,width:200,height:100,chart:{format:'json' as const,source:JSON.stringify(Array.from({length:500},(_,n)=>({label:`L${n}`,value:n}))),label:'label',values:['value'],kind:'bar' as const}})));
  const chartPreview=await renderHomePreview(charts);assert.ok(chartPreview.limited);assert.ok(chartPreview.html?.includes('Actual title'));
  const vectors=doc();vectors.pages[0].children[0].children!.push({id:'path',type:'path',paths:[{closed:false,points:Array.from({length:10000},(_,i)=>({x:i,y:i}))}]});
  const vectorPreview=await renderHomePreview(vectors);assert.ok(vectorPreview.limited);assert.ok(vectorPreview.html?.includes('Actual title'));
});
test('small real table data renders with the constrained table validation option',async()=>{
  const d=doc();d.pages[0].children[0].children!.push({id:'table',type:'table',table:{columns:[1,1],rows:[['Name','Count'],['Real row','3']],header:true},width:300,height:100});
  const r=await renderHomePreview(d);assert.ok(r.html?.includes('<table'));assert.ok(r.html?.includes('Real row'));assert.equal(r.limited,false);
});
test('preview prefers a composed screen over a leading text-only label',async()=>{
  const d=doc();d.pages[0].children[0].name='Instruction label';
  d.pages[0].children.push({id:'screen',type:'frame',name:'Composed screen',width:800,height:600,children:[{id:'panel',type:'frame',width:300,height:200,fill:'#abcdef',children:[{id:'copy',type:'text',text:'Real interface'}]}]});
  const before=JSON.stringify(d),preview=await renderHomePreview(d);
  assert.equal(preview.frameName,'Composed screen');assert.ok(preview.html?.includes('Real interface'));
  assert.equal(JSON.stringify(d),before);
  assert.equal((await renderHomePreview(d,'frame')).frameName,'Instruction label');
});

test("el inspector reutiliza la proyección y limita el listado de páginas sin exponer su contenido", async () => {
  const d = doc();
  d.pages[0]!.children[0]!.reusable = true;
  for (let i = 1; i <= 80; i++) d.pages.push({id: "page-" + (i + 1), name: "Lienzo " + i, children: []});
  const preview = await renderHomePreview(d);
  assert.equal(preview.pageCount, 81);
  assert.equal(preview.pages.length, 64);
  assert.deepEqual(preview.pages[1], {id: "page-2", name: "Lienzo 1"});
  assert.equal(preview.layers, 2);
  assert.equal(preview.componentCount, 1);
  assert.equal(JSON.stringify(preview.pages).includes("Actual title"), false);
});

test('los sombreadores ocultos no gastan la portada y los que no caben no se llevan el texto posterior',async()=>{
  const waves=(visible?:boolean)=>({type:'shader',shader:'waves',...(visible===undefined?{}:{visible})});
  const build=(fill:unknown,n:number)=>{const d=doc();d.pages[0].children[0].children=[...Array.from({length:n},(_,i)=>({id:`w-${i}`,type:'rect',width:10,height:10,fill})),{id:'fin',type:'text',text:'Texto final',fontSize:12}] as never;return d;};
  const hidden=await renderHomePreview(build([waves(false),{type:'solid',color:'#abcdef'}],30));
  assert.equal(hidden.limited,false);assert.ok(hidden.html?.includes('Texto final'));
  const many=await renderHomePreview(build(waves(),120));
  assert.equal(many.limited,true);assert.ok(many.html?.includes('Texto final'));
});
