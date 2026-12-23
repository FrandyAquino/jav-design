/** Node aislado. Un CLI de prueba independiente por conversación y MCP stdio real.
 * Copiar en la raíz de cada copia desechable. No invocar clientes instalados. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { WebSocket } from "ws";
import { assertSafePorts } from "./scripts/safePorts.ts";
import { freePort, until } from "./scripts/benchmark/harness.ts";
import { blankDocument } from "./src/core/library/starter.ts";
import { applyDocumentDelta } from "./src/core/operations/documentDelta.ts";

async function fixture() {
  let body = "";
  for await (const chunk of process.stdin) body += chunk;
  const i = Number(body.match(/PANTALLA_(\d+)/)[1]);
  const opt = key => process.argv.find(a=>a.startsWith("mcp_servers.jav-design."+key+"=")).split(/=(.*)/s)[1];
  const env = Object.fromEntries([...opt("env").matchAll(/(JAV_\w+)=("(?:[^"\\]|\\.)*")/g)].map(m=>[m[1],JSON.parse(m[2])]));
  const command=JSON.parse(opt("command")),args=JSON.parse(opt("args"));
  assert.equal(command,process.execPath);
  assert.equal(env.JAV_PORT,process.argv[4]);
  assertSafePorts({server:Number(env.JAV_PORT)});
  assert.ok(env.JAV_ALLOWED_TOOLS.split(",").includes("jav_batch_design"));
  const mode = process.argv[3];
  if(mode==="bundle" || mode==="prepare"){
    assert.equal(args[0],resolve(import.meta.dirname,"src/server/mcpWebEntry.ts"));
    assert.match(args[1],/^[a-f0-9]{64}$/);
  } else assert.equal(args.at(-1),resolve(import.meta.dirname,"src/server/mcp.ts"));
  const client=new Client({name:"prueba",version:"1"});
  const transport=new StdioClientTransport({command,args,env:{...env,JAV_MCP_AUTOSTART:"0"},stderr:"pipe"});
  const start=performance.now();
  const emit=m=>console.log(JSON.stringify(m));
  emit({type:"thread.started",thread_id:"fixture-"+i});
  try {
    await client.connect(transport);
    const init=performance.now()-start;
    const node={type:"frame",id:"audit-"+i,width:210,height:280,fill:"#fafafa",x:i*230,y:40,
      children:Array.from({length:12},(_,j)=>({id:"t"+i+"-"+j,type:"text",text:"Fila "+j,x:12,y:10+j*20,fontSize:13}))};
    const result=await client.callTool({name:"jav_batch_design",arguments:{ops:[{op:"insert",node}]}});
    assert.ok(!result.isError);
    await writeFile(join(process.argv[5],"report-"+i),JSON.stringify({i,pid:transport.pid,init,batch:performance.now()-start,signature:env.JAV_AGENT_NAME}));
    emit({type:"item.completed",item:{type:"agent_message",id:"finish-"+i,text:"Panel de prueba creado."}});
    emit({type:"turn.completed",usage:{input_tokens:0,output_tokens:0}});
  } finally { await client.close(); }
}
async function run(mode) {
  assert.ok(["dev","bundle","prepare","fallback"].includes(mode));
  const port=await freePort();
  assertSafePorts({server:port});
  const holder=await mkdtemp(join(tmpdir(),"jav-wire-"));
  const host="127.0.0.1:"+port;
  const env={HOME:holder,PATH:holder,TMPDIR:tmpdir(),JAV_PORT:String(port),JAV_DOCS_DIR:holder,
    JAV_PRIVATE_DIR:join(holder,"private"),JAV_SPAWN:"0",JAV_FONTS_OFFLINE:"1",JAV_WEB_IMPORT:"0",
    ...(mode==="dev"?{JAV_DEV:"1"}:{})};
  const script="#!/bin/sh\nexec "+[process.execPath,"--import",import.meta.resolve("tsx"),resolve("wave6-wire.mjs"),"fixture",mode,String(port),holder].map(a=>JSON.stringify(a)).join(" ")+' "$@"\n';
  await writeFile(join(holder,"codex"),script,{mode:0o700});
  await writeFile(join(holder,"doc.jav"),JSON.stringify(blankDocument("Prueba")));
  const start=performance.now();
  const server=spawn(process.execPath,["--import","tsx","src/server/main.ts",mode==="prepare"||mode==="fallback"?"--prepare-mcp":"--web-mcp"],{env,stdio:["ignore","pipe","inherit"]});
  const closed=once(server,"close"), deadline=setTimeout(()=>server.kill("SIGKILL"),45000);
  let output="",ws,doc;
  server.stdout.on("data",data=>{output+=data;});
  try {
    await until(async()=>output.includes("Jav Design en"),15000,5);
    assert.equal((await fetch("http://"+host+"/api/health").then(r=>r.json())).pid,server.pid);
    const serverReadyMs=performance.now()-start;
    ws=new WebSocket("ws://"+host+"/ws",{origin:"http://"+host});
    const commits=[],errors=[],received=new Set();
    ws.on("message",bytes=>{
      const m=JSON.parse(String(bytes));
      if (m.type==="doc") doc=m.doc;
      if (m.type==="doc:delta") doc=applyDocumentDelta(doc,m.delta);
      if (m.type==="timeline:event" && m.event.kind==="commit") commits.push(m.event.revision);
      if (m.type==="agent:error" || m.type==="error") errors.push(m.message);
      if (m.type==="agent:started") received.add(m.threadId);
    });
    await once(ws,"open");
    ws.send(JSON.stringify({type:"doc:subscribe",protocol:1,scans:1,timeline:1}));
    await until(async()=>doc,5000,5);
    const groups=[];
    for (const ids of [[0],[1,2,3,4,5]]) {
      const t=performance.now();
      for (const i of ids) ws.send(JSON.stringify({type:"agent:send",ref:randomUUID(),provider:"codex",
        role:"designer",review:0,settings:{criticProvider:"same"},withSelection:false,prompt:"PANTALLA_"+i}));
      await until(async()=>errors.length || ids.every(i=>doc.pages[0].children.some(n=>n.id==="audit-"+i && n.children.length===12)),15000,3);
      assert.deepEqual(errors,[]);
      const allReceivedMs=performance.now()-t;
      const rows=await Promise.all(ids.map(i=>until(async()=>JSON.parse(await readFile(join(holder,"report-"+i),"utf8")),4000,5)));
      assert.equal(new Set(rows.map(r=>r.pid)).size,ids.length);
      assert.equal(new Set(rows.map(r=>r.signature)).size,ids.length);
      groups.push({n:ids.length,allReceivedMs,rows});
    }
    assert.equal(received.size,6);
    assert.equal(commits.length,6);
    assert.equal(new Set(commits).size,6);
    return {mode,serverReadyMs,groups,commits};
  } finally {
    ws?.terminate();server.kill("SIGTERM");await closed;clearTimeout(deadline);
    await rm(holder,{recursive:true,force:true});
  }
}
if(process.argv[2]==="fixture") await fixture();
else if(process.argv[2]==="fallback") console.log(JSON.stringify(await run("fallback")));
else console.log(JSON.stringify([await run("dev"),await run("bundle"),await run("prepare")]));
