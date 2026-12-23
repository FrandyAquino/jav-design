/** Solo Node, en raíz de copia aislada. WS, RPC y editor Zustand reales, reloj de pantalla controlado. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { assertSafePorts } from "./scripts/safePorts.ts";
import { freePort, until } from "./scripts/benchmark/harness.ts";
import { blankDocument } from "./src/core/library/starter.ts";
import { applyOps } from "./src/core/operations/ops.ts";
import { connect } from "./src/editor/services/net.ts";
import { useEditor } from "./src/editor/state/store.ts";

const version = process.argv[2];
assert.ok(["base", "candidate"].includes(version));
const modern = version === "candidate";
const dir = await mkdtemp(join(tmpdir(), "jav-activity-"));
const port = await freePort();
assertSafePorts({server:port});
const host = "127.0.0.1:" + port;
const ids = Array.from({length:5}, (_,i) => "f" + i);
const {doc} = applyOps(blankDocument("QA"), ids.map((id,i)=>({op:"insert",node:{type:"frame",id,x:120*i,width:100,height:100}})));
await writeFile(join(dir,"doc.jav"),JSON.stringify(doc));
const server = spawn(process.execPath,["--import","tsx","src/server/main.ts"],{stdio:["ignore","pipe","inherit"],
  env:{HOME:dir,TMPDIR:tmpdir(),PATH:dir,JAV_DOCS_DIR:dir,JAV_PRIVATE_DIR:join(dir,"private"),
    JAV_SPAWN:"0",JAV_WEB_IMPORT:"0",JAV_FONTS_OFFLINE:"1",JAV_PORT:String(port)}});
let output = "", renderer, dispose, unsubscribe;
const { AbortSignal } = globalThis;
const editor = { socket: null };
server.stdout.on("data",chunk=>{output+=chunk;});
const done = once(server,"close");
const deadline = setTimeout(()=>server.kill("SIGKILL"),45000);
const call = async (method, params) => {
  const response = await fetch("http://"+host+"/api/rpc",{method:"POST",headers:{"x-jav-client":"mcp","content-type":"application/json"},
    signal:AbortSignal.timeout(5000),body:JSON.stringify({method,params:{docId:"doc",agent:"Fixture",...params}})});
  assert.ok((await response.json()).ok);
};
const frames = new Map();
let frameId=0, updates=0, received=0, t0=0;
const times = [];
globalThis.requestAnimationFrame=fn=>{ frames.set(++frameId,fn); return frameId; };
globalThis.cancelAnimationFrame=id=>frames.delete(id);
const tick=()=>{const queued=[...frames.values()];frames.clear();for(const fn of queued)fn(performance.now());};
const state=useEditor.getState;
const events=()=>state().timeline?.events ?? [];
const wait=fn=>until(async()=>{tick();return fn();},7000,3);
try {
  await until(async()=>output.includes("Jav Design en"),15000);
  globalThis.location={protocol:"http:",host};
  globalThis.WebSocket=class extends WebSocket {
    constructor(url){
      super(url,{origin:"http://"+host});
      editor.socket = this;
      this.on("message",b=>{
        const m=JSON.parse(String(b));
        if(m.type==="presence" && m.entry.scan?.phase==="done"){received++;times.push(performance.now()-t0);}
      });
    }
  };
  dispose=connect();
  await wait(()=>state().docId==="doc" && (!modern || state().timeline?.session));
  unsubscribe=useEditor.subscribe((s,p)=>{if(s.presence!==p.presence)updates++;});
  for(let i=0;i<25;i++){
    t0=performance.now();
    await call("getNodes",{ids:[ids[i%5]]});
  }
  await until(async()=>received===25,4000,1);
  tick();
  const burstUpdates=updates;
  const burstDone=events().filter(e=>e.phase==="done").length;
  if(modern) { assert.equal(burstUpdates,1); assert.equal(burstDone,25); }
  // Otra ventana conserva la captura pendiente cuando se desconecta el observador.
  renderer=new WebSocket("ws://"+host+"/ws",{origin:"http://"+host});
  let shot;
  renderer.on("message",raw=>{const msg=JSON.parse(String(raw));if(msg.type==="screenshot")shot=msg;});
  await once(renderer,"open");
  const waiting=call("screenshot",{agent:"Otro",id:"f2"},AbortSignal.timeout(12000));
  await wait(()=>!!shot && Object.values(state().presence).some(p=>p.scan?.method==="screenshot" && p.reading));
  const old=editor.socket;
  old.terminate();
  await wait(()=>!state().connected);
  await call("searchNodes",{query:"PRIVADO_NO_RETENER"});
  await call("batch",{intent:"PRIVADO_NO_RETENER",ops:[{op:"update",id:"f1",props:{name:"RECUPERADO"}}]});
  await wait(()=>editor.socket!==old && state().connected && state().doc?.pages[0].children[1].name==="RECUPERADO" &&
    (!modern || events().some(e=>e.kind==="commit")));
  const activeRestored=Object.values(state().presence).filter(p=>p.reading).length;
  assert.equal(activeRestored,modern?1:0);
  renderer.send(JSON.stringify({type:"result",reqId:shot.reqId,ok:true,data:{data:"fixture",width:100,height:100}}));
  await waiting;
  await wait(()=>!modern || events().some(e=>e.kind==="capture" && e.phase==="done"));
  const restored=events();
  const active=Object.values(state().presence).filter(p=>p.reading).length;
  assert.equal(active,0);
  assert.doesNotMatch(JSON.stringify(restored),/PRIVADO_NO_RETENER|RECUPERADO/);
  if(modern){
    assert.equal(restored.filter(e=>e.kind==="commit").length,1);
    assert.equal(restored.filter(e=>e.kind==="search" && e.phase==="done").length,1);
    assert.equal(new Set(restored.map(e=>e.seq)).size,restored.length);
    assert.equal(restored.filter(e=>e.kind==="read" && e.phase==="done").length,25);
  }
  const sorted=times.slice(0,25).toSorted((a,b)=>a-b);
  console.log(JSON.stringify({version,received:sorted.length,burstUpdates,burstDone,afterReconnect:restored.length,activeRestored,active,
    rpcToWsMs:{p50:sorted[12],p95:sorted[23],max:sorted[24],samples:times.slice(0,25)},restored}));
} finally {
  unsubscribe?.();dispose?.();renderer?.terminate();server.kill("SIGTERM");await done;clearTimeout(deadline);await rm(dir,{recursive:true,force:true});
}
