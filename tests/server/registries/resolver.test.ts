import test from 'node:test';
import assert from 'node:assert/strict';
import { createRegistryResolver } from '../../../src/server/registries/resolver.ts';
import type { RegistryHttp, RegistryHttpRequest } from '../../../src/server/registries/http.ts';
const item=(name:string,deps:string[]=[],content='export const X=1')=>({name,type:'registry:ui',files:[{path:`ui/${name}.tsx`,type:'registry:ui',content}],registryDependencies:deps});
function fake(payloads:Record<string,unknown>) {
  const requests:RegistryHttpRequest[]=[];
  const http:RegistryHttp={async request(r){requests.push(r);const url=String(r.url);if(!(url in payloads))throw new Error('missing fixture');return {url,status:200,contentType:'application/json',etag:'"one"',body:new TextEncoder().encode(JSON.stringify(payloads[url]))};}};
  return {http,requests};
}
test('resuelve dependencia simple oficial, deduplica y cambia hash por dependencia transitiva',async()=>{
  const root='https://example.com/card.json', dep='https://ui.shadcn.com/r/styles/new-york-v4/badge.json';
  const payloads={[root]:item('card',['badge','badge']),[dep]:item('badge')}, f=fake(payloads),resolver=createRegistryResolver({...f,origins:()=>[]});
  const first=await resolver.resolve([root,root]);assert.equal(first.items.length,2);assert.equal(first.roots.length,1);assert.equal(f.requests.length,2);
  payloads[dep]=item('badge',[],'changed');const next=await resolver.resolve([root]);assert.notEqual(next.hash,first.hash);assert.notEqual(next.items.find(i=>i.url===root)?.dependencyHash,first.items.find(i=>i.url===root)?.dependencyHash);
});
test('rechaza ciclos, colisiones de paths y archivos sin contenido',async()=>{
  const a='https://example.com/a.json',b='https://example.com/b.json';
  for(const payloads of [{[a]:item('a',[b]),[b]:item('b',[a])},{[a]:item('same',[b]),[b]:item('same')},{[a]:{name:'a',type:'registry:ui',files:[{path:'a.tsx',type:'registry:ui'}]}}]) {
    await assert.rejects(createRegistryResolver({...fake(payloads),origins:()=>[]}).resolve([a]));
  }
});
test('catálogo recorre fragmentos y páginas; individual no promete catálogo',async()=>{
  const url='https://example.com/r/registry.json';
  const f=fake({[url]:{name:'Example',items:[item('a')],include:['more.json']},'https://example.com/r/more.json':{items:[item('b')]},'https://example.com/r/one.json':item('one')});
  const r=createRegistryResolver({...f,origins:()=>[]}),catalog=await r.catalog(url);
  assert.equal(catalog.items.length,2);assert.equal(catalog.individual,false);assert.equal(catalog.itemUrls.b,'https://example.com/r/b.json');
  assert.equal((await r.catalog('https://example.com/r/one.json')).individual,true);
  const paged=fake({[url]:{name:'Example',items:[item('a')],pagination:{offset:0,limit:1,total:2,hasMore:true}},[`${url}?offset=1&limit=1`]:{items:[item('b')],pagination:{offset:1,limit:1,total:2,hasMore:false}}});
  assert.equal((await createRegistryResolver({...paged,origins:()=>[]}).catalog(url)).items.length,2);
});
test('304 usa caché privada al token, cancelación no devuelve datos',async()=>{
  let token='first',calls=0;const url='https://example.com/a.json';
  const http:RegistryHttp={async request(r){calls++;return {url,status:r.etag?304:200,contentType:'application/json',etag:'"v1"',body:r.etag?new Uint8Array():new TextEncoder().encode(JSON.stringify(item('a')))};}};
  const r=createRegistryResolver({http,origins:()=>[],tokenFor:()=>token});
  const first=await r.resolve([url]);assert.equal((await r.resolve([url])).hash,first.hash);token='second';assert.equal((await r.resolve([url])).hash,first.hash);assert.equal(calls,3);
  await assert.rejects(r.resolve([url],AbortSignal.abort()));
});
test('no propaga credenciales reflejadas ni catálogos que se declaran completos antes de tiempo',async()=>{
 const url='https://example.com/a.json';
 const r=createRegistryResolver({...fake({[url]:item('a',[],'token-is-secret')}),origins:()=>[],tokenFor:()=> 'token-is-secret'});
 await assert.rejects(r.resolve([url]),e=>e instanceof Error&&!e.message.includes('token-is-secret'));
 const c=createRegistryResolver({...fake({[url]:{name:'a',items:[item('a')],pagination:{offset:0,limit:1,total:2,hasMore:false}}}),origins:()=>[]});
 await assert.rejects(c.catalog(url),/incompleto/);
});
test('rotar credencial durante descarga no publica la credencial que se envió', async () => {
  const url = 'https://example.com/a.json'; let token = 'secreto-anterior';
  const http: RegistryHttp = { async request(r) { const sent = r.tokenFor?.('https://example.com'); token = 'nuevo-secreto'; return { url, status: 200, contentType: 'application/json', body: new TextEncoder().encode(JSON.stringify({ ...item('a'), description: sent })) }; } };
  await assert.rejects(createRegistryResolver({http,origins:()=>[],tokenFor:()=>token}).resolve([url]), /credencial/);
});
test('un catálogo iniciado a mitad o con salto de página nunca se declara completo', async () => {
  const url='https://example.com/registry.json';
  const partial=fake({[url]:{name:'a',items:[item('a')],pagination:{offset:100,limit:1,total:101,hasMore:false}}});
  await assert.rejects(createRegistryResolver({...partial,origins:()=>[]}).catalog(url), /incompleto|Paginación/);
  const gap=fake({[url]:{name:'a',items:[item('a')],pagination:{offset:0,limit:1,total:3,hasMore:true}},[`${url}?offset=1&limit=1`]:{items:[item('b')],pagination:{offset:2,limit:1,total:3,hasMore:false}}});
  await assert.rejects(createRegistryResolver({...gap,origins:()=>[]}).catalog(url), /incompleto|Paginación/);
});
test('manifiesto conserva namespace configurado y revisión declarada por proveedor',async()=>{
 const url='https://example.com/button.json',r=createRegistryResolver({...fake({[url]:{...item('button'),meta:{revision:'revision-7'}}}),origins:()=>[{id:'origin',name:'Example',url:'https://example.com/registry.json',namespace:'@example',template:'https://example.com/{name}.json'}]});
 const graph=await r.resolve(['@example/button']);assert.equal(graph.items[0]?.namespace,'@example');assert.equal(graph.items[0]?.revision,'revision-7');
});
