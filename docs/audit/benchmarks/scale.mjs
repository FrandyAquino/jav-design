import {blankDocument} from './src/core/library/starter.ts'
import {startSession,sleep,until} from './scripts/benchmark/harness.ts'
import {writeFileSync} from 'node:fs'
const summary = a=>{const b=a.slice().sort((a,b)=>a-b);return {n:b.length,p50:b[Math.floor(.5*b.length)],p95:b[Math.floor(.95*b.length)],max:b.at(-1),over33:b.filter(t=>t>33.4).length}}
const init=`window.lt=[];new PerformanceObserver(list=>lt.push(...list.getEntries().map(e=>Math.round(e.duration)))).observe({type:"longtask",buffered:true});window.events=[];window.WebSocket=class extends WebSocket{constructor(...args){super(...args);window.socket=this;this.addEventListener("message",e=>{const m=JSON.parse(e.data);if(["doc","doc:delta","presence"].includes(m.type))events.push({t:performance.now(),kind:m.type,frames:m.entry?.frameIds?.length,agent:m.entry?.agent,bytes:e.data.length})})}}`
for(const n of [0,100,1000,5000,10000,50000]){
const doc=blankDocument("Escala"),roots=doc.pages[0].children=[]
for(let i=0;i<n/10;i++)roots.push({type:"frame",id:"f"+i,name:"Tarjeta "+i,x:(i%20)*260,y:Math.floor(i/20)*220,width:240,height:200,clip:true,fill:"#f0f0f0",children:Array.from({length:9},(_,j)=>({type:"text",id:"t"+i+"-"+j,x:8,y:4+j*20,text:"Fila "+j,fontSize:14,color:"#123456"}))})
const r={n},start=performance.now()
let s
try{
s=await startSession({docs:{audit:doc}})
const {page:p,rpc}=s,ev=q=>p.evaluate(q)
r.harnessMs=performance.now()-start
await p.send("Page.addScriptToEvaluateOnNewDocument",{source:init})
const url="http://127.0.0.1:"+s.port+"/?view=editor"
const ready='document.querySelector("[data-jav-world]")'+(n?'?.children.length && document.querySelector("[role=treeitem]")':'')+' ? performance.now():null'
const view='({mounted:document.querySelectorAll("[data-jav-world] [data-jav-id]").length,dom:document.getElementsByTagName("*").length,lt:[...lt],net:performance.getEntriesByType("resource").reduce((a,e)=>[a[0]+1,a[1]+e.transferSize,a[2]+e.decodedBodySize],[0,0,0]),dpr:devicePixelRatio,doc:events[0],zoom:new DOMMatrix(document.querySelector("[data-jav-world]").style.transform).a})'
for(const k of ["cold","warm"]){
await p.send("Page.navigate",{url:url+"&run="+k})
const ms=await until(()=>ev('location.search.includes("run='+k+'") && ('+ready+')'),60000,15)
await sleep(650)
r[k]={ms,...await ev(view)}
}
const heap=async()=>{await p.send('HeapProfiler.collectGarbage');return Math.round((await p.send('Runtime.getHeapUsage')).usedSize/1024/1024*10)/10}
r.heapStart=await heap()
if(n){
const [x,y]=await ev('(()=>{const b=document.querySelector("[data-jav-world]").parentElement.getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]})()')
const wheel=(deltaY,modifiers=0)=>p.send("Input.dispatchMouseEvent",{type:"mouseWheel",x,y,deltaX:0,deltaY,modifiers})
for(let i=0;i<32 && await ev('new DOMMatrix(document.querySelector("[data-jav-world]").style.transform).a')<1;i++)await wheel(-100,2)
await sleep(550)
r.work=await ev(view)
for(const kind of ["pan","parallel","repeat"]){
await ev('lt=[];events=[];window.f=[];window.measure=true;{let prev=performance.now();requestAnimationFrame(function tick(){const t=performance.now();f.push(t-prev);prev=t;if(measure)requestAnimationFrame(tick)})}')
const rpcTimes=[]
const mutate=async()=>{for(let j=0;j<25;j++){const t=performance.now();await rpc('batch',{agent:'Fixture '+(j%5),ops:[{op:'update',id:'t'+(j%5)+'-0',props:{text:'Turno '+j}}]});rpcTimes.push(performance.now()-t);await sleep(36)}}
await Promise.all([kind==="parallel"?mutate():null,(async()=>{for(let i=0;i<50;i++){await wheel(i<25?7:-7);await sleep(10)}})()])
const data=await ev('measure=false;({f:f.slice(1),lt,events})')
r[kind]={frame:summary(data.f),long:data.lt,rpc:summary(rpcTimes),events:data.events}
await sleep(400)
}
r.undo=await rpc("undo",{agent:"Fixture 4"});r.redo=await rpc("redo",{agent:"Fixture 4"})
r.heapEnd=await heap()
}
r.errors=p.errors.length
}catch(e){r.error=String(e).slice(0,280)}finally{await s?.close()}
writeFileSync("out/s"+n+".json",JSON.stringify(r,null,2));console.log(n,r.cold?.ms,r.warm?.ms,r.error,r.pan?.frame,r.parallel?.frame)
}
