import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blankDocument } from '../../../src/core/library/starter.ts';
import { createHomePreviewRpc } from '../../../src/server/api/homePreview.ts';
import { createHomeSummaryRpc } from '../../../src/server/api/homeSummary.ts';
import { createHttpHandler } from '../../../src/server/http/router.ts';
import { createAccessPolicy } from '../../../src/server/http/access.ts';
import { DocStore } from '../../../src/server/storage/documents.ts';
import { AttachmentStore } from '../../../src/server/storage/attachments.ts';
import { GoogleFontCache } from '../../../src/server/storage/fontCache.ts';

test('home previews require allowed editor origin, including dev only when configured',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'jav-home-preview-http-'));const store=new DocStore(join(dir,'docs'));const attachments=new AttachmentStore(store.dir);
  const fonts=new GoogleFontCache({dir:join(dir,'fonts'),offline:true});let handler:ReturnType<typeof createHttpHandler>;
  const server=createServer((req,res)=>void handler(req,res));let reads=0;
  const rpc=createHomePreviewRpc({readRegular:async()=>{reads++;return blankDocument('Empty');}},p=>{if((p as {agent?:string}).agent==='Critic')throw Error('read only');});
  let summaries = 0;
  let searches = 0;
  const summary = createHomeSummaryRpc({
    summary: async () => { summaries++; return { projects: [], systems: [], folder: 'docs' }; },
    searchIndex: async () => { searches++; return { projects: [], complete: true }; },
  });
  try {
    await store.init();await attachments.init();await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    const port=(server.address() as {port:number}).port,origin=`http://127.0.0.1:${port}`;
    handler=createHttpHandler({access:createAccessPolicy(port,5173),rpc:{...rpc, ...summary},store,attachments,fonts,dist:dir});
    const summaryCall = (headers: Record<string,string>, params?: unknown, method = 'getHomeSummary') => fetch(origin+'/api/rpc', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-jav-client': 'editor', ...headers },
      body: JSON.stringify({ method, params }),
    });
    for (const headers of [{}, { origin: 'https://example.org' }, { origin, 'x-jav-client': 'mcp' }]) {
      assert.equal((await summaryCall(headers as Record<string,string>, {})).status, 403);
    }
    await assert.rejects(summary.getHomeSummary({HOME_SUMMARY_EDITOR: true}), /editor/);
    for (const params of [[], '', 2, { agent: 'Tú' }, { chat: true }, { docId: 'alpha' }, { HOME_SUMMARY_EDITOR: true }]) {
      assert.equal((await (await summaryCall({origin}, params)).json()).ok, false);
    }
    assert.equal(summaries, 0);
    assert.deepEqual((await (await summaryCall({origin})).json()).result, { projects: [], systems: [], folder: 'docs' });
    assert.equal((await (await summaryCall({origin}, {})).json()).ok, true);
    assert.equal(summaries, 2);
    const search = (headers: Record<string,string>, params: unknown) => summaryCall(headers, params, 'getHomeSearchIndex');
    for (const headers of [{}, { origin: 'https://example.org' }, { origin, 'x-jav-client': 'mcp' }]) {
      assert.equal((await search(headers as Record<string,string>, {})).status, 403);
    }
    await assert.rejects(summary.getHomeSearchIndex({ HOME_SUMMARY_EDITOR: true }), /editor/);
    for (const params of [null, [], '', 2, { chat: true }, { agent: 'Tú' }, { HOME_SUMMARY_EDITOR: true }]) {
      assert.equal((await (await search({origin}, params)).json()).ok, false);
    }
    assert.equal(searches, 0);
    assert.deepEqual(await (await search({origin}, {})).json(), { ok: true, result: { projects: [], complete: true } });
    assert.equal(searches, 1);
    const call=(headers:Record<string,string>,params:Record<string,unknown>={docId:'a',HOME_PREVIEW_EDITOR:true})=>fetch(origin+'/api/rpc',{method:'POST',headers:{'content-type':'application/json','x-jav-client':'editor',...headers},body:JSON.stringify({method:'getHomePreview',params})});
    assert.equal((await call({})).status,403);assert.equal((await call({origin:'https://evil.example'})).status,403);
    assert.equal((await call({origin,'x-jav-client':'mcp'})).status,403);assert.equal(reads,0);
    assert.equal((await (await call({origin})).json()).ok,true);
    assert.equal((await (await call({origin:'http://localhost:5173'})).json()).ok,true);
    const denied=await (await call({origin},{docId:'a',agent:'Critic'})).json();assert.equal(denied.ok,false);assert.match(denied.error,/solo/);assert.equal(reads,2);
    for(const params of [{docId:'a',agent:'Designer',permissions:{export:false}},{docId:'a',agent:42},{docId:'a',chat:true}]) {const result=await(await call({origin},params)).json();assert.equal(result.ok,false);assert.match(result.error,/solo/);}assert.equal(reads,2);
    handler=createHttpHandler({access:createAccessPolicy(port,null),rpc,store,attachments,fonts,dist:dir});
    assert.equal((await call({origin:'http://localhost:5173'})).status,403);assert.equal(reads,2);
  } finally {server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));await store.flush();await rm(dir,{recursive:true,force:true});}
});
