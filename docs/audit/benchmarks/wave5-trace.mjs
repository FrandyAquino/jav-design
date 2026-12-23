/** Solo Node en copia desechable. CLI falso con un único MCP local real, sin servicios externos. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { assertSafePorts } from "./scripts/safePorts.ts";
import { freePort, until } from "./scripts/benchmark/harness.ts";
import { blankDocument } from "./src/core/library/starter.ts";
import { defaultSettings } from "./src/core/agents/settings.ts";

const dir = await mkdtemp(join(tmpdir(),"jav-trace-"));
const port = await freePort();
assertSafePorts({server:port});
const host = "127.0.0.1:" + port;
const cli = `#!${process.execPath}
process.stdin.resume();
(async () => {
  const {Client} = await import(${JSON.stringify(import.meta.resolve("@modelcontextprotocol/sdk/client/index.js"))});
  const {StdioClientTransport} = await import(${JSON.stringify(import.meta.resolve("@modelcontextprotocol/sdk/client/stdio.js"))});
  const setting = name => process.argv.find(x=>x.startsWith("mcp_servers.jav-design."+name+"=")).split("=").slice(1).join("=");
  const env = Object.fromEntries([...setting("env").matchAll(/(JAV_[A-Z_]+)=("(?:[^"\\\\]|\\\\.)*")/g)].map(m=>[m[1],JSON.parse(m[2])]));
  if (!env.JAV_BATCH_TRACE || env.JAV_PORT !== "${port}") throw Error("Configuración local ausente");
  const client = new Client({name:"prueba",version:"1"});
  await client.connect(new StdioClientTransport({command:process.execPath,args:JSON.parse(setting("args")),env:{...env,JAV_MCP_AUTOSTART:"0"},stderr:"pipe"}));
  try {
    const result = await client.callTool({name:"jav_batch_design",arguments:{ops:[{op:"insert",node:{type:"frame",id:"traced",width:320,height:400}}]}});
    if (result.isError) throw Error("No se pudo confirmar la operación");
    console.log(JSON.stringify({type:"item.completed",item:{id:"mock",type:"agent_message",text:"Listo"}}));
  } finally { await client.close(); }
})().catch(e => { console.error(e.message); process.exitCode=1; });`;
await writeFile(join(dir,"codex"),cli,{mode:0o700});
await writeFile(join(dir,"doc.jav"),JSON.stringify(blankDocument("Prueba")));
const server=spawn(process.execPath,["--import","tsx","src/server/main.ts"],{stdio:["ignore","pipe","inherit"],
  env:{HOME:dir,PATH:dir,TMPDIR:tmpdir(),JAV_PRIVATE_DIR:join(dir,"private"),JAV_DOCS_DIR:dir,JAV_FONTS_OFFLINE:"1",
    JAV_PORT:String(port),JAV_AGENT_TRACE:"1",JAV_SPAWN:"0",JAV_WEB_IMPORT:"0"}});
const done=once(server,"close"),deadline=setTimeout(()=>server.kill("SIGKILL"),35000);
let output="",dispose;
server.stdout.on("data",d=>{output+=d;});
try {
  await until(async()=>output.includes("Jav Design en"),15000);
  Object.defineProperty(globalThis,"localStorage",{value:{getItem:k=>k==="jav.agentTrace"?"1":null,setItem(){}}});
  globalThis.location={protocol:"http:",host};
  const receipts=[];
  globalThis.WebSocket=class extends WebSocket{
    constructor(url) {super(url,{origin:"http://"+host});this.on("message",raw=>{const m=JSON.parse(String(raw)); if(m.receipt) receipts.push(m.receipt);});}
  };
  const {connect,sendToAgent}=await import("./src/editor/services/net.ts");
  const {useEditor}=await import("./src/editor/state/store.ts");
  const {sendDiagnostics}=await import("./src/editor/services/sendDiagnostics.ts");
  dispose=connect();
  await until(async()=>useEditor.getState().timeline?.session,5000);
  const ref=sendToAgent({threadId:null,provider:"codex",settings:{...defaultSettings("codex"),criticProvider:"same"},
    prompt:"PRUEBA_LOCAL",role:"designer",review:0,withSelection:false});
  await until(async()=>receipts.length || Object.values(useEditor.getState().threads).some(t=>t.status==="error"),10000);
  assert.equal(receipts.length,1,JSON.stringify(Object.values(useEditor.getState().threads).map(t=>t.items.at(-1)?.text)));
  const {proof,inserted}=receipts[0];
  assert.equal(proof.ref,ref);
  assert.deepEqual(inserted,["traced"]);
  assert.equal(proof.documentKey,useEditor.getState().timeline.session);
  assert.ok(useEditor.getState().doc.pages[0].children.some(n=>n.id==="traced"));
  const received=sendDiagnostics.traceSnapshot().filter(e=>e.phase==="received");
  assert.equal(received.length,1);
  assert.equal(received[0].toolCallId,proof.toolCallId);
  assert.equal(received[0].revision,proof.revision);
  assert.ok(!sendDiagnostics.traceSnapshot().some(e=>e.phase==="frame"));
  console.log(JSON.stringify({provider:"fixture",transport:"MCP stdio",proof,received,inserted,frameObserved:false}));
} finally {
  dispose?.();server.kill("SIGTERM");await done;clearTimeout(deadline);await rm(dir,{recursive:true,force:true});
}
