import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { createPluginRuntime } from '../../../src/server/plugins/runtime.ts';
import { findChrome } from '../../../src/server/web/chrome.ts';
const chromePath = findChrome(process.env, process.platform);
test('plugin real Chrome executes API, blocks network/Node/parent and cleans up', { skip: !chromePath, timeout: 30000 }, async () => {
 const tmpRoot=await mkdtemp(join(tmpdir(),'jav-plugin-'));
 let hits=0; const server=createServer((_req,res)=>{hits++;res.end('secret')});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const port=(server.address() as {port:number}).port;
 const runtime=createPluginRuntime({chromePath:chromePath!,tmpRoot});
 try {
  const out=await runtime.run(`let blocked=false;try{await fetch('http://127.0.0.1:${port}')}catch{blocked=true}let parentBlocked=false;try{parent.document.body}catch{parentBlocked=true}return {message:[jav.apiVersion,typeof process,typeof require,blocked,parentBlocked].join(',')}`,{apiVersion:1},new AbortController().signal);
  assert.deepEqual(out,{message:'1,undefined,undefined,true,true'}); assert.equal(hits,0);
  assert.deepEqual(await readdir(tmpRoot),[]);
  await assert.rejects(runtime.run('while(true){}',{},new AbortController().signal));
  assert.deepEqual(await runtime.run('return {ops:[]}',{},new AbortController().signal),{ops:[]});
  assert.deepEqual(await readdir(tmpRoot),[]);
 } finally { await runtime.dispose(); server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));await rm(tmpRoot,{recursive:true,force:true}); }
});
test('plugin abort during launch releases its slot', { skip: !chromePath, timeout: 30000 }, async()=>{
 const runtime=createPluginRuntime({chromePath:chromePath!});const controller=new AbortController();
 const pending=runtime.run('return {}',{},controller.signal);controller.abort();await assert.rejects(pending);
 assert.deepEqual(await runtime.run('return {}',{},new AbortController().signal),{});await runtime.dispose();
});
