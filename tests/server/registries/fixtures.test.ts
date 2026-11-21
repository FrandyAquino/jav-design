import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parseRegistryItem, parseRegistryCatalog } from '../../../src/core/registries/schema.ts';
import { createRegistryResolver } from '../../../src/server/registries/resolver.ts';
import type { RegistryHttp } from '../../../src/server/registries/http.ts';
const root=new URL('../../fixtures/registries/',import.meta.url);
interface Source {path:string;url:string;sha256:string}
test('fixtures oficiales, MagicUI y Kibo conservan bytes, licencia y esquema fijados',async()=>{
 const sources=JSON.parse(await readFile(new URL('sources.json',root),'utf8')) as Source[];
 for(const source of sources) {
  const bytes=await readFile(new URL(source.path,root));assert.equal(createHash('sha256').update(bytes).digest('hex'),source.sha256);
  if(source.path.endsWith('/registry.json')&&!source.path.startsWith('schemas/'))assert.ok(parseRegistryCatalog(JSON.parse(bytes.toString())).items.length);
  else if(source.path.endsWith('.json')&&!source.path.startsWith('schemas/'))assert.ok(parseRegistryItem(JSON.parse(bytes.toString())).name);
 }
 assert.equal(sources.find(s=>s.path==='schemas/registry.json')?.sha256,'e716ebe595bbc189db2627cb75f0484cd765a09eb397a89b1f1c49074220d4bb');
 assert.equal(sources.find(s=>s.path==='schemas/registry-item.json')?.sha256,'cdf0fba75a26ebf594018264eff2d55407ec14deb3071d0fce0e2b20848e5d44');
});
test('Kibo announcement real resuelve badge oficial sin reinterpretar nombres simples',async()=>{
 const sources=JSON.parse(await readFile(new URL('sources.json',root),'utf8')) as Source[];
 const http:RegistryHttp={async request(r){const source=sources.find(s=>s.url===String(r.url));assert.ok(source);return {url:String(r.url),status:200,contentType:'application/json',body:await readFile(new URL(source.path,root))};}};
 const graph=await createRegistryResolver({http,origins:()=>[]}).resolve(['https://www.kibo-ui.com/r/announcement.json']);
 assert.equal(graph.items.length,2);assert.ok(graph.items.some(i=>i.url==='https://ui.shadcn.com/r/styles/new-york-v4/badge.json'));
});
