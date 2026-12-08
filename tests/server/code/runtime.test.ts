import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { decodePng } from '../../../scripts/web-capture/png.ts';
import { createCodeRuntime, validateGeneratedNodes } from '../../../src/server/code/runtime.ts';
import { realChrome } from '../../helpers/realChrome.ts';
const { path: chromePath, skip: noChrome } = realChrome();
test('Chrome: una capa de un píxel pinta su contenido en un PNG de un píxel', { skip: noChrome }, async () => {
  const runtime = createCodeRuntime({ chromePath: chromePath! });
  try {
    const session = await runtime.start({
      kind: 'react', source: 'export default () => <div style={{width:"100vw", height:"100vh", background:"#ff0000"}} />',
    }, { width: 1, height: 1 }, new AbortController().signal);
    const png = decodePng(Buffer.from(session.snapshot!.src.split(',')[1]!, 'base64'));
    assert.deepEqual([png.width, png.height], [1, 1]);
    assert.deepEqual(Array.from(png.data), [255, 0, 0, 255]);
  } finally { await runtime.dispose(); }
});
test('Chrome: React hooks/click produce new PNG; generator native output; cleanup', { skip: noChrome }, async () => {
  const tmpRoot = await mkdtemp(join(tmpdir(), 'jav-code-test-'));
  const runtime = createCodeRuntime({ chromePath: chromePath!, tmpRoot });
  try {
    const session = await runtime.start({kind:'react', source:'import React,{useState} from "react";export default function App(){const [n,set]=useState(0);return <button style={{width:160,height:100}} onClick={()=>set(n+1)}>{n}</button>}'}, {width:200,height:150}, new AbortController().signal);
    assert.match(session.snapshot!.src, /^data:image\/png;base64,/);
    assert.notEqual((await session.input({type:'click',x:50,y:50})).src, session.snapshot!.src);
    await session.stop();
    const generated = await runtime.start({kind:'generator',source:'export default ({width})=>[{type:"rect",width,height:20,fill:"#f00"}]'}, {width:200,height:150}, new AbortController().signal);
    assert.deepEqual(generated.nodes,[{type:'rect',width:200,height:20,fill:'#f00'}]);
    await generated.stop();
    assert.deepEqual(await readdir(tmpRoot), []);
  } finally { await runtime.dispose(); await rm(tmpRoot,{recursive:true,force:true}); }
});
test('Chrome: network, file, parent/top access blocked; infinite loop terminates and slot recovers', { skip: noChrome, timeout: 30000 }, async () => {
  let hits=0;
  const server=createServer((_req,res)=>{hits++;res.end('SECRET')});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=(server.address() as {port:number}).port;
  const dir=await mkdtemp(join(tmpdir(),'jav-code-secret-'));
  const file=join(dir,'secret.txt');await writeFile(file,'SECRET');
  const runtime=createCodeRuntime({chromePath:chromePath!});
  try {
    const source=`export default async()=>{const results=[];for(const url of ['http://127.0.0.1:${port}/secret','http://localhost:${port}/secret','file://${file}']){try{await fetch(url);results.push('BAD')}catch{results.push('blocked')}}try{results.push(parent.document.body.textContent)}catch{results.push('parent blocked')}try{top.document.body.textContent;results.push('BAD')}catch{results.push('top blocked')}return [{type:'text',content:results.join(',')}];}`;
    const session=await runtime.start({kind:'generator',source},{width:200,height:150},new AbortController().signal);
    assert.equal(session.nodes![0]!.content,'blocked,blocked,blocked,parent blocked,top blocked');
    assert.equal(hits,0);await session.stop();
    await assert.rejects(runtime.start({kind:'generator',source:'export default ()=>{while(true){}}'},{width:200,height:150},new AbortController().signal));
    const next=await runtime.start({kind:'generator',source:'export default ()=>[]'},{width:200,height:150},new AbortController().signal);
    assert.deepEqual(next.nodes,[]);await next.stop();
  } finally {await runtime.dispose();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));await rm(dir,{recursive:true,force:true});}
});
test('generator rejects IDs, external references, nested executable properties, URLs and excess nodes',()=>{
  for(const bad of [[{type:'rect',id:'foreign'}],[{type:'instance',ref:'foreign'}],[{type:'frame',children:[{type:'rect',code:{}}]}],[{type:'image',src:'file:///tmp/foo'}],Array.from({length:501},()=>({type:'rect'}))])assert.throws(()=>validateGeneratedNodes(bad));
});
test('generator accepts 32 node levels and literal text beginning with a currency symbol',()=>{
 let node: Record<string,unknown>={type:'text',text:'$100',name:'$ presupuesto'};
 for(let i=1;i<32;i++)node={type:'frame',children:[node]};
 assert.doesNotThrow(()=>validateGeneratedNodes([node]));
});
test('Chrome: abort pending launch/input releases process and slot; navigation aborts', { skip: noChrome, timeout: 25000 }, async()=>{
 const tmpRoot=await mkdtemp(join(tmpdir(),'jav-code-cancel-'));
 const runtime=createCodeRuntime({chromePath:chromePath!,tmpRoot});
 try{
  const launching=new AbortController();
  const pendingLaunch=runtime.start({kind:'generator',source:'export default ()=>[]'},{width:120,height:120},launching.signal);
  launching.abort();await assert.rejects(pendingLaunch);assert.deepEqual(await readdir(tmpRoot),[]);
  const controller=new AbortController();
  const session=await runtime.start({kind:'react',source:'export default ()=> <button style={{width:100,height:100}} onClick={()=>{while(true){}}}>Loop</button>'},{width:120,height:120},controller.signal);
  const pending=session.input({type:'click',x:20,y:20});controller.abort();await assert.rejects(pending);await session.stop();assert.deepEqual(await readdir(tmpRoot),[]);
  await assert.rejects(runtime.start({kind:'generator',source:'export default async()=>{location.href="https://example.com/";await new Promise(r=>setTimeout(r,200));return []}'},{width:120,height:120},new AbortController().signal));
  await runtime.dispose();assert.deepEqual(await readdir(tmpRoot),[]);
 }finally{await runtime.dispose();await rm(tmpRoot,{recursive:true,force:true});}
});
