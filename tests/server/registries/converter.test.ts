import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { convertRegistryGraph } from '../../../src/server/registries/converter.ts';
import { renderRegistry } from '../../../src/server/registries/runtime.ts';
import { trustedReactBundle } from '../../../src/server/code/compiler.ts';
import { compileRegistry, registryVirtualFiles } from '../../../src/server/registries/compiler.ts';
import type { RegistryGraph } from '../../../src/core/registries/types.ts';
import { realChrome } from '../../helpers/realChrome.ts';
import { walk } from '../../../src/core/model/tree.ts';
const graph=(content:string):RegistryGraph=>({roots:['https://example.com/card.json'],hash:'123',warnings:[],items:[{url:'https://example.com/card.json',hash:'123',dependencyHash:'456',dependencyUrls:[],item:{name:'card',type:'registry:ui',files:[{path:'ui/card.tsx',type:'registry:ui',content}]}}]});
const { path: chromePath, skip: noChrome }=realChrome();
test('la primera muestra de recursos espera al arranque del compilador', async t => {
 const interval = globalThis.setInterval;
 let sampled = false;
 t.mock.method(globalThis, 'setInterval', (sample: () => void, ms: number) => {
  const timer = interval(sample, ms);
  // Simula un primer periodo vencido antes de que Node pueda entregar otro evento del worker.
  if (ms === 100) queueMicrotask(() => { sampled = true; sample(); });
  return timer;
 });
 const built = await compileRegistry(graph('export default function Card(){return null}'), 'ui/card.tsx', new AbortController().signal);
 assert.ok(sampled);
 assert.match(built.js, /Card/);
});
test('compilador virtual genera Tailwind y rechaza módulos/rutas ajenos',async()=>{
 const built=await compileRegistry(graph('export function Card(){return <div className="p-4 bg-red-500">Hola</div>}'),'ui/card.tsx',new AbortController().signal);
 assert.match(built.css,/padding/);assert.match(built.js,/Card/);
 await assert.rejects(compileRegistry(graph('import fs from "node:fs";export default fs'),'ui/card.tsx',new AbortController().signal));
 const bad=graph('');bad.items[0].item.files![0].path='../secret.tsx';assert.throws(()=>registryVirtualFiles(bad));
});
test('Chrome convierte React a texto y frames editables, repite IDs y limpia perfiles',{skip:noChrome,timeout:60000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'jav-registry-convert-test-'));
 try{
  const source=graph('export function Card({label="Hola editable"}) {return <section style={{width:240,height:120,background:"#ff0000",padding:16}}><h2 style={{fontSize:20,color:"#ffffff"}}>{label}</h2></section>}');
  const a=await convertRegistryGraph(source,{signal:new AbortController().signal,chromePath:chromePath!,tmpRoot:dir});
  assert.notEqual(a.items[0].compatibility,'unsupported',a.items[0].reasons.join(';'));
  const texts:string[]=[];walk(a.document.pages[0].children,n=>{if(n.type==='text')texts.push(n.text??'');assert.notEqual(n.type,'image');});
  assert.ok(texts.includes('Hola editable'));assert.ok(a.document.pages[0].children[0].reusable);assert.equal(a.document.pages[0].children[0].width,240);
  assert.match(a.items[0].samples[0].originalPreview,/^data:image\/png/);
  const b=await convertRegistryGraph(source,{signal:new AbortController().signal,chromePath:chromePath!,tmpRoot:dir});
  assert.deepEqual(a.document.pages,b.document.pages);assert.deepEqual(await readdir(dir),[]);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('imports incompatibles quedan identificados sin nodos inventados',async()=>{
 const result=await convertRegistryGraph(graph('import X from "unknown-package";export default X'),{signal:new AbortController().signal});
 assert.equal(result.items[0].compatibility,'unsupported');assert.equal(result.document.pages[0].children.length,0);assert.ok(result.items[0].reasons.length);
});
test('children passthrough se convierte en slot y muestra nativa con contenido',{skip:noChrome,timeout:30000},async()=>{
 const result=await convertRegistryGraph(graph('export function Card({children}){return <section style={{width:220,height:100,padding:12}}>{children}</section>}'),{signal:new AbortController().signal,chromePath:chromePath!});
 assert.notEqual(result.items[0].compatibility,'unsupported',result.items[0].reasons.join(';'));
 let slots=0,instances=0;walk(result.document.pages[0].children,n=>{if(n.slot){slots++;assert.deepEqual(n.children,[]);}if(n.type==='instance'){instances++;assert.ok(n.children?.[0].slotOf);}});
 assert.equal(slots,1);assert.equal(instances,1);
});
test('mundo de extracción conserva DOM real aunque el componente altere sus prototipos',{skip:noChrome,timeout:30000},async()=>{
 const result=await convertRegistryGraph(graph('Element.prototype.getBoundingClientRect=function(){return {x:999,y:999,width:999,height:999}};JSON.stringify=()=>"poisoned";export function Card(){return <div style={{width:123,height:45,background:"#ff0000"}}>Real</div>}'),{signal:new AbortController().signal,chromePath:chromePath!});
 assert.notEqual(result.items[0].compatibility,'unsupported',result.items[0].reasons.join(';'));
 const widths:number[]=[];walk(result.document.pages[0].children,n=>{if(typeof n.width==='number')widths.push(n.width)});assert.ok(widths.includes(123));assert.ok(!widths.includes(999));
});
test('cancelar conversión durante arranque limpia el perfil antes de resolver',{skip:noChrome,timeout:30000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'jav-registry-abort-test-'));const controller=new AbortController();
 try{const compiled=await compileRegistry(graph('export function Card(){return <p>Hola</p>}'),'ui/card.tsx',controller.signal);const trusted=await trustedReactBundle();const result=renderRegistry(compiled,trusted,{signal:controller.signal,chromePath:chromePath!,tmpRoot:dir,exportName:'Card',props:{}});setTimeout(()=>controller.abort(),200);await assert.rejects(result);assert.deepEqual(await readdir(dir),[]);}finally{await rm(dir,{recursive:true,force:true});}
});
test('alias de dependencia no selecciona index.tsx de la entrada por coincidencia de sufijo',async()=>{
 const g=graph('import {Badge} from "@/components/ui/badge";export function Card(){return <Badge/>}');g.items[0].item.files![0].path='index.tsx';g.items.push({url:'https://example.com/badge.json',hash:'b',dependencyHash:'',dependencyUrls:[],item:{name:'badge',type:'registry:ui',files:[{path:'registry/new-york-v4/ui/badge.tsx',type:'registry:ui',content:'export function Badge(){return <p>Dependencia correcta</p>}'}]}});
 const output=await compileRegistry(g,'index.tsx',new AbortController().signal);assert.match(output.js,/Dependencia correcta/);
});
test('referencias CSS explícitas producen variables claro/oscuro y no comparan colores por azar',{skip:noChrome,timeout:30000},async()=>{
 const g=graph('export function Card(){return <div className="bg-brand text-ink" style={{width:200,height:80}}>Tokens</div>}');g.items[0].item.cssVars={light:{brand:'#ff0000',ink:'#000000'},dark:{brand:'#0000ff',ink:'#ffffff'}};
 const result=await convertRegistryGraph(g,{signal:new AbortController().signal,chromePath:chromePath!});assert.notEqual(result.items[0].compatibility,'unsupported',result.items[0].reasons.join(';'));
 const brand=Object.entries(result.document.variables).find(([key])=>key.endsWith('.brand'));assert.ok(brand);assert.equal(brand[1].value,'#ff0000');assert.equal(brand[1].values?.dark,'#0000ff');
 const fills:string[]=[];walk(result.document.pages[0].children,n=>{if(typeof n.fill==='string')fills.push(n.fill)});assert.ok(fills.includes('$'+brand[0]));
});
test('muestra no alcanza localhost, archivo ni documentos del padre',{skip:noChrome,timeout:30000},async()=>{
 let hits=0;const server=createServer((_req,res)=>{hits++;res.end('secret')});await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const port=(server.address() as {port:number}).port;
 try{
  const result=await convertRegistryGraph(graph(`for(const url of ['http://127.0.0.1:${port}/secret','file:///etc/passwd'])fetch(url).catch(()=>{});let status='aislado';try{parent.document.body.innerHTML;status='escape'}catch{};export function Card(){return <div>{status}</div>}`),{signal:new AbortController().signal,chromePath:chromePath!});
  assert.notEqual(result.items[0].compatibility,'unsupported',result.items[0].reasons.join(';'));const texts:string[]=[];walk(result.document.pages[0].children,n=>{if(n.type==='text')texts.push(n.text??'')});assert.ok(texts.includes('aislado'));assert.equal(hits,0);
 }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
test('asset descargado por callback seguro queda incorporado sin depender del proveedor',{skip:noChrome,timeout:30000},async()=>{
 const seen:string[]=[];const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
 const result=await convertRegistryGraph(graph('export function Card(){return <img src="https://example.com/asset.png" style={{width:64,height:64}}/>}'),{signal:new AbortController().signal,chromePath:chromePath!,loadAsset:async url=>{seen.push(url);return png}});
 assert.notEqual(result.items[0].compatibility,'unsupported',result.items[0].reasons.join(';'));assert.deepEqual(seen,['https://example.com/asset.png']);let image=false;walk(result.document.pages[0].children,n=>{if(n.type==='image'){image=true;assert.equal(n.src,png)}});assert.ok(image);assert.equal(result.items[0].coverage.missingAssets,0);
});
