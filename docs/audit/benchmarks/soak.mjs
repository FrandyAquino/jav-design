import {startSession,sleep,until} from './scripts/benchmark/harness.ts'
import {writeFileSync} from 'node:fs'
import {pagesFixture} from './scripts/benchmark/pagesFixture.ts'
const {doc,nodes}=pagesFixture({roots:1,sectionsPerRoot:10})
const root=doc.pages[0].children[0]
Object.assign(root,{width:850,height:720,clip:true})
const s=await startSession({docs:{soak:doc}})
const {page:p,rpc}=s,ev=q=>p.evaluate(q)
const r={nodes,metrics:[]}
const pos=sel=>ev('(()=>{const b=document.querySelector('+JSON.stringify(sel)+').getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()')
const mouse=(type,xy,on=false)=>p.send('Input.dispatchMouseEvent',{type,...xy,button:'left',buttons:on?1:0,clickCount:1})
try{
await p.send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:2,mobile:false})
await s.open()
await sleep(500)
r.dpr=await ev('devicePixelRatio')
const xy=await pos('[data-jav-label="'+root.id+'"]')
await mouse('mousePressed',xy,true);await mouse('mouseReleased',xy);await sleep(300)
const se=await pos('[data-jav-handle="se"]')
r.before=se
await ev('window.framesR=[];window.onR=true;{let prev=performance.now();requestAnimationFrame(function t(){const n=performance.now();framesR.push(n-prev);prev=n;if(onR)requestAnimationFrame(t)})}')
await mouse('mousePressed',se,true)
let cur
for(let i=1;i<=60;i++){
cur={x:se.x-i*2,y:se.y-i}
await mouse('mouseMoved',cur,true)
await sleep(10)
}
await mouse('mouseReleased',cur);await sleep(200)
r.resize=await ev('onR=false;framesR.slice(1)')
r.after=await pos('[data-jav-handle="se"]')
await ev('document.querySelector(\'[role="tab"][aria-label="Agente"]\')?.click() ?? [...document.querySelectorAll("[role=tab]")].find(e=>e.textContent.trim()==="Agente")?.click()')
await sleep(400)
writeFileSync("out/chat.png",Buffer.from((await p.send("Page.captureScreenshot",{format:"png"})).data,"base64"))
const t=performance.now()
let i=0
for(let round=0;round<=6;round++){
while(performance.now()-t < round*30000){
await rpc('batch',{agent:'A'+i%5,ops:[{op:'update',id:root.id,props:{name:'Marco '+i}}]})
if(i%4===0)await rpc('getNodes',{agent:'Lector',ids:[root.id],depth:1})
if(i%7===0)await p.send("Input.dispatchMouseEvent",{type:"mouseWheel",x:620,y:450,deltaX:0,deltaY:i%2?12:-12})
i++;await sleep(240)
}
await p.send('HeapProfiler.collectGarbage')
r.metrics.push({elapsed:performance.now()-t,i,heap:(await p.send('Runtime.getHeapUsage')).usedSize,...await p.send('Memory.getDOMCounters')})
writeFileSync('out/soak.json',JSON.stringify(r,null,2))
}
r.errors=p.errors.length
}catch(e){r.error=String(e).slice(0,220)}finally{writeFileSync('out/soak.json',JSON.stringify(r,null,2));await s.close()}
console.log(r.error||r.metrics.at(-1))
