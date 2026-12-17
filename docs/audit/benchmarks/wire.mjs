import {startSession,sleep,until} from './scripts/benchmark/harness.ts'
import {blankDocument} from './src/core/library/starter.ts'
import {findBinary} from './src/server/agents/cli.ts'
import {writeFileSync,readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
if(process.argv[2]==='fixture'){
let body=''
for await(const part of process.stdin)body+=part
const i=Number(body.match(/PANTALLA_(\d+)/)[1])
const arg=(key)=>process.argv.find(a=>a.startsWith('mcp_servers.jav-design.'+key+'=')).split(/=(.*)/s)[1]
const env=Object.fromEntries([...arg('env').matchAll(/(JAV_\w+)=("(?:[^"\\]|\\.)*")/g)].map(m=>[m[1],JSON.parse(m[2])]))
const command=JSON.parse(arg("command")),args=JSON.parse(arg("args"))
assert.equal(command,process.execPath)
assert.equal(args.at(-1),resolve(import.meta.dirname,'src/server/mcp.ts'))
assert.equal(env.JAV_PORT,process.env.JAV_PORT)
assert.notEqual(env.JAV_PORT,'4573')
assert.ok(env.JAV_ALLOWED_TOOLS.split(',').includes('jav_batch_design'))
const emit=m=>console.log(JSON.stringify(m))
const log={i,agent:env.JAV_AGENT_NAME,init:Date.now(),chars:body.length}
emit({type:'thread.started',thread_id:'audit-'+i});emit({type:'turn.started'})
const cli=new Client({name:'audit',version:'1.0.0'})
try{
await cli.connect(new StdioClientTransport({command,args,env:{...env,JAV_MCP_AUTOSTART:"0"}}))
log.ready=Date.now()
const id='audit-'+i
const item={type:'mcp_tool_call',id:'call-'+i,server:'jav-design',tool:'jav_batch_design',arguments:{}}
emit({type:'item.started',item})
const node={type:'frame',id,name:'Panel '+i,x:(i%3)*230,y:Math.floor(i/3)*305,width:210,height:280,fill:'#FAFAFA',children:Array.from({length:12},(_,j)=>({id:id+'-'+j,type:'text',text:'Fila '+j,x:12,y:10+j*20,fontSize:13}))}
const result=await cli.callTool({name:'jav_batch_design',arguments:{ops:[{op:'insert',node}]}})
assert.ok(!result.isError)
log.returned=Date.now()
emit({type:'item.completed',item:{...item,status:'completed'}})
}finally{await cli.close()}
log.closed=Date.now()
writeFileSync(resolve(import.meta.dirname,'out','wire-'+i+'.json'),JSON.stringify(log))
emit({type:'item.completed',item:{type:'agent_message',id:'finish-'+i,text:'Panel de prueba creado.'}})
emit({type:'turn.completed',usage:{input_tokens:0,output_tokens:0}})
}else{
assert.equal(process.env.HOME,resolve('home'))
assert.equal(process.env.JAV_BENCH_DESKTOP,undefined)
const bin=mkdtempSync(tmpdir()+'/jav-wire-'),old=process.env.PATH
writeFileSync(bin+'/codex','#!/bin/sh\nexec "'+process.execPath+'" --import "'+import.meta.resolve('tsx')+'" "'+resolve('wire.mjs')+'" fixture "$@"\n',{mode:0o700})
writeFileSync(bin+'/claude','#!/bin/sh\nexit 64\n',{mode:0o700})
process.env.PATH=bin+':'+old
assert.equal(findBinary("codex"),bin+'/codex')
let s
const r={}
try{
const doc=blankDocument('Audit')
doc.pages[0].children=[{id:'seed',type:'rect',x:0,y:0,width:700,height:600,fill:'#eeeeee'}]
s=await startSession({docs:{audit:doc}})
const ev=q=>s.page.evaluate(q)
await s.open(`window.trace=[];window.WebSocket=class extends WebSocket{constructor(...a){super(...a);window.ws=this;this.addEventListener('message',e=>{const m=JSON.parse(e.data);if(['agent:started','agent:thread','agent:delta','agent:thread-delta','agent:thread:delta','agent:error','presence','doc:delta'].includes(m.type))trace.push({at:performance.now(),type:m.type,thread:m.threadId,id:m.ref??m.thread?.id??m.threadId??m.id,status:m.thread?.status??m.delta?.header?.status,agent:m.entry?.agent,frames:m.entry?.frameIds,message:m.type==='agent:error'?m.message:undefined})})}}
window.seen=new Set();new MutationObserver(()=>{for(const n of document.querySelectorAll('[data-jav-world] [data-jav-id^="audit-"][data-jav-type="frame"]')){const id=n.dataset.javId;if(!seen.has(id)){seen.add(id);trace.push({at:performance.now(),id,type:'dom'});requestAnimationFrame(()=>requestAnimationFrame(()=>trace.push({at:performance.now(),id,type:'raf2'})))}}}).observe(document,{childList:true,subtree:true})`)
for(const ids of [[0],[1,2,3,4,5]]){
await ev('('+((ids)=>{for(const i of ids){const ref='panel-'+i;globalThis.trace.push({type:'send',id:ref,at:performance.now()});globalThis.ws.send(JSON.stringify({type:'agent:send',ref,provider:'codex',role:'designer',withSelection:false,review:0,settings:{criticProvider:'same'},prompt:'PANTALLA_'+i}))}}).toString()+')('+JSON.stringify(ids)+')')
await until(()=>ev('seen.size==='+ (ids.at(-1)+1)+' || trace.some(e=>e.type==="agent:error")'),16000,50)
await sleep(800)
for(const i of ids)(r.processes??=[]).push(JSON.parse(readFileSync('out/wire-'+i+'.json')))
}
r.errors=s.page.errors.length
}catch(e){r.error=String(e).slice(0,160)}finally{r.trace=await s?.page.evaluate('trace');writeFileSync('out/wire.json',JSON.stringify(r,null,2));await s?.close();process.env.PATH=old;rmSync(bin,{recursive:true,force:true})}
console.log(r.error||r.processes,r.trace?.slice(-4))
}
