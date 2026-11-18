import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, writeFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PluginStore } from '../../../src/server/plugins/store.ts';
test('plugins persist independently of design and reject symlinks and mismatched identities',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'jav-plugin-store-')); const plugin={id:'hello',name:'Hello',apiVersion:1,permissions:[],source:'return {}'};
 try {
 const store=new PluginStore(join(dir,'plugins'));await store.init();const info=await store.install(plugin);
 assert.equal(info.hash.length,64);assert.equal('source' in info,false);
 const reopened=new PluginStore(store.directory);await reopened.init();assert.deepEqual(await reopened.list(),[info]);
 const replacement=await reopened.install({...plugin,source:'return {message:"new"}'});assert.notEqual(replacement.hash,info.hash);
 await writeFile(join(dir,'external.json'),JSON.stringify({...plugin,id:'external'}));await symlink(join(dir,'external.json'),join(store.directory,'external.json'));
 await assert.rejects(reopened.get('external'));await assert.rejects(reopened.get('../external'));
 await writeFile(join(store.directory,'wrong.json'),JSON.stringify(plugin));await assert.rejects(reopened.get('wrong'));
 await reopened.remove('hello');assert.deepEqual(await reopened.list(),[]);
 } finally {await rm(dir,{recursive:true,force:true})}
});
