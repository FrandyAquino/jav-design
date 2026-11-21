import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,readFile,rm,stat,symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRegistrySettings } from '../../../src/server/registries/settings.ts';
import { createRegistryHttp } from '../../../src/server/registries/http.ts';
test('settings secretos write-only por origen, persistencia, reemplazo/borrado y eliminación',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'jav-registry-test-'));
  try {
    let s=await createRegistrySettings({dir});
    const view=await s.save({name:'Private',url:'https://example.com/registry.json',namespace:'@private',template:'https://example.com/{name}.json',token:'test-secret'});
    assert.equal(JSON.stringify(view).includes('test-secret'),false);assert.equal(view[0]?.configured,true);
    assert.equal(s.tokenFor('https://example.com'),'test-secret');assert.equal(s.tokenFor('https://other.example'),undefined);
    assert.equal((await stat(join(dir,'registries.json'))).mode&0o777,0o600);
    s=await createRegistrySettings({dir});assert.equal(s.tokenFor('https://example.com'),'test-secret');
    const id=view[0]!.id;
    await s.save({id,name:'Private',url:'https://example.com/registry.json',token:'new-secret'});
    assert.equal(s.tokenFor('https://example.com'),'new-secret');
    await s.save({id,name:'Private',url:'https://example.com/registry.json',token:null});assert.equal(s.tokenFor('https://example.com'),undefined);
    assert.equal((await readFile(join(dir,'registries.json'),'utf8')).includes('secret'),false);
    await s.save({id,remove:true});assert.deepEqual(s.getView(),[]);
  } finally {await rm(dir,{recursive:true,force:true});}
});
test('settings rechaza symlink y errores no filtran secretos',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'jav-registry-test-'));
  try {
    await symlink('/nonexistent',join(dir,'registries.json'));await assert.rejects(createRegistrySettings({dir}),/ajustes privados/);
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('HTTP rechaza DNS privado, mixto, propio y abort antes de conectar',async()=>{
  for(const addresses of [[{address:'127.0.0.1',family:4}],[{address:'8.8.8.8',family:4},{address:'10.0.0.1',family:4}],[{address:'8.8.8.8',family:4}]]) {
    const h=createRegistryHttp({javPorts:()=>[],resolve:async()=>addresses,selfAddresses:()=>['8.8.8.8']});
    await assert.rejects(h.request({url:'https://example.com/a.json',tokenFor:()=> 'secret'}),e=>e instanceof Error&&!e.message.includes('secret'));
  }
  const h=createRegistryHttp({javPorts:()=>[]});await assert.rejects(h.request({url:'https://example.com/a.json',signal:AbortSignal.abort()}));
});
