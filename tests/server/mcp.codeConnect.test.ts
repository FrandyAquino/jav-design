import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { DocStore } from '../../src/server/storage/documents.ts';
import { AttachmentStore } from '../../src/server/storage/attachments.ts';
import { createRpc } from '../../src/server/api/rpc.ts';
import { tsxChildEnv } from '../helpers/childEnv.ts';

test('MCP React entrega avisos Code Connect tanto inline como al escribir archivos',{timeout:30000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'jav-mcp-handoff-')),store=new DocStore(join(dir,'docs'));
  const client=new Client({name:'handoff-test',version:'1.0.0'});
  const rpc=createRpc(store,{connected:()=>false,request:async()=>null},new AttachmentStore(join(dir,'docs')));
  const http=createServer(async(req,res)=>{
    if(req.url==='/api/health'){res.end('ok');return;}
    try {
      const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));
      const {method,params}=JSON.parse(Buffer.concat(chunks).toString()) as {method:string;params:Record<string,unknown>};
      const result=await rpc[method]!(params);res.setHeader('content-type','application/json');res.end(JSON.stringify({ok:true,result}));
    } catch(error){res.end(JSON.stringify({ok:false,error:String(error)}));}
  });
  try {
    await store.init();await store.activate(await store.create('Warnings','blank'));
    await rpc.batch!({ops:[
      {op:'insert',node:{type:'frame',id:'component',reusable:true,width:100,height:40,codeConnect:{module:'./Button',export:'Button'},children:[{type:'text',id:'label',text:'Original'}]}},
      {op:'insert',node:{type:'instance',id:'instance',ref:'component',overrides:{label:{fill:'#ff0000'}}}},
    ]});
    await new Promise<void>(r=>http.listen(0,'127.0.0.1',r));
    const address=http.address();assert.ok(address&&typeof address!=='string');
    await client.connect(new StdioClientTransport({command:process.execPath,args:[fileURLToPath(import.meta.resolve('tsx/cli')),fileURLToPath(new URL('../../src/server/mcp.ts',import.meta.url))],env:{...tsxChildEnv(),JAV_PORT:String(address.port),JAV_ALLOWED_TOOLS:'jav_export_react',JAV_AGENT_NAME:'QA'},stderr:'pipe'}));
    for(const extra of [{},{dir:join(dir,'out')}]) {
      const result=await client.callTool({name:'jav_export_react',arguments:{id:'instance',...extra}});
      assert.notEqual(result.isError,true);
      assert.match(JSON.stringify(result.content),/Code Connect:.*overrides/);
    }
  } finally {
    await client.close();await new Promise<void>(r=>http.close(()=>r()));await store.flush();await rm(dir,{recursive:true,force:true});
  }
});
