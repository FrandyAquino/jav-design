import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRegistryItem, parseRegistryCatalog } from '../../../src/core/registries/schema.ts';
import { resolveRegistryReference, canonicalRegistryUrl } from '../../../src/core/registries/references.ts';

test('registry valida rutas virtuales y no convierte metadatos en instrucciones', () => {
  const item = parseRegistryItem({name:'button',type:'registry:ui',files:[{path:'ui/button.tsx',type:'registry:ui',content:'export const x=1'}],envVars:{TOKEN:'hostile'},docs:'npm run destroy'});
  assert.equal(item.files?.[0]?.content,'export const x=1');
  assert.equal('envVars' in item,false);
  for (const path of ['../secret','/etc/passwd','x/../../secret','C:\\secret','x/%2e%2e/y']) assert.throws(()=>parseRegistryItem({name:'x',type:'registry:ui',files:[{path,type:'registry:ui',content:''}]}));
  assert.throws(()=>parseRegistryItem(JSON.parse('{"name":"x","type":"registry:ui","meta":{"__proto__":{}}}')));
});
test('registry distingue catálogo e individual y conserva paginación acotada',()=>{
  assert.equal(parseRegistryCatalog({name:'a',items:[],pagination:{total:2,offset:0,limit:1,hasMore:true}}).pagination?.hasMore,true);
  assert.throws(()=>parseRegistryCatalog({name:'a',items:[{name:'x',type:'registry:ui'},{name:'x',type:'registry:ui'}]}));
});
test('nombres simples son oficiales y namespace explícito',()=>{
  assert.equal(resolveRegistryReference('badge',[]),'https://ui.shadcn.com/r/styles/new-york-v4/badge.json');
  assert.equal(resolveRegistryReference('@kibo/card',[{id:'k',name:'Kibo',url:'https://example.com/r/registry.json',namespace:'@kibo',template:'https://example.com/r/{name}.json'}]),'https://example.com/r/card.json');
  assert.throws(()=>resolveRegistryReference('@missing/card',[]));
  for (const url of ['file:///secret','http://example.com/x','https://u:p@example.com/x','https://localhost/x','https://127.0.0.1/x','https://example.com/x?token=secret']) assert.throws(()=>canonicalRegistryUrl(url));
});
