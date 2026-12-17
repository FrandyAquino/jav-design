import {startSession,sleep,until} from './scripts/benchmark/harness.ts'
import {blankDocument} from './src/core/library/starter.ts'
import {pagesFixture} from './scripts/benchmark/pagesFixture.ts'
import {writeFileSync} from 'node:fs'
const doc=blankDocument('Pantallas');doc.pages[0].children=[]
const {doc:large}=pagesFixture()
const s=await startSession({docs:{a:doc,b:large}})
const {page:p,rpc}=s,ev=q=>p.evaluate(q)
const r={inserts:[],reads:[]}
const shot=async name=>writeFileSync('out/'+name+'.png',Buffer.from((await p.send('Page.captureScreenshot',{format:'png'})).data,'base64'))
const init=`window.msg=[];window.log=[];window.sockets=[];window.WebSocket=class extends WebSocket{constructor(...a){super(...a);sockets.push(this);this.addEventListener('message',e=>{const m=JSON.parse(e.data);if(['doc','doc:delta','presence','team:state'].includes(m.type))msg.push({t:performance.now(),type:m.type,id:m.id,agent:m.entry?.agent,frames:m.entry?.frameIds,action:m.entry?.action})})}}
let prev='';new MutationObserver(()=>{const s=[...document.querySelectorAll('[data-agent-scan]')].map(e=>e.getAttribute('data-agent-scan')).sort().join(',');if(s!==prev){log.push({t:performance.now(),ids:s});prev=s}}).observe(document,{childList:true,subtree:true,attributes:true,attributeFilter:['data-agent-scan']})`
const now=()=>ev('performance.now()')
const tick=()=>ev('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(performance.now()))))')
const marks=()=>ev('[...document.querySelectorAll("[data-agent-scan]")].map(x=>x.getAttribute("data-agent-scan"))')
try{
await rpc('openDocument',{id:'b'})
await p.send('Page.addScriptToEvaluateOnNewDocument',{source:init})
await p.send('Page.navigate',{url:'http://127.0.0.1:'+s.port+'/'})
await until(()=>ev('document.querySelector("[data-jav-home]") && msg.some(m=>m.type==="doc")'))
await sleep(1100)
r.home=await ev('({inert:document.querySelectorAll("[inert] [data-jav-world] [data-jav-id]").length, iframe:document.querySelectorAll("iframe").length, nav:performance.getEntriesByType("navigation")[0].domContentLoadedEventEnd, slow:performance.getEntriesByType("resource").sort((a,b)=>b.duration-a.duration).slice(0,5).map(e=>[new URL(e.name).pathname,e.duration,e.transferSize]),doc:msg[0]})')
await shot('home')
await rpc('openDocument',{id:'a'})
await p.send('Page.navigate',{url:'http://127.0.0.1:'+s.port+'/?view=editor'})
await until(()=>ev('location.search && window.msg?.some(m=>m.id==="a") && !!document.querySelector("[data-jav-world]")'))
await sleep(350)
const insert=async i=>{
const id='f'+i, t=await now()
await rpc('batch',{agent:'Test '+i,ops:[{op:'insert',node:{type:'frame',id,x:(i%3)*250+30,y:Math.floor(i/3)*310+30,width:220,height:280,fill:'#ffffff',name:'Tarjeta '+i,children:Array.from({length:10},(_,j)=>({type:'text',id:id+'t'+j,x:10,y:j*24+10,fontSize:13,text:'Contenido '+j}))}}]})
const ack=await now()
const dom=await until(()=>ev('document.querySelector(\'[data-jav-world] [data-jav-id="'+id+'"]\') ? performance.now() : null'),5000,3)
r.inserts.push({id,t,ack,dom,frame:await tick()})
}
await insert(0);await Promise.all([1,2,3,4].map(insert));await sleep(250)
await shot('multi')
const ids=[0,1,2,3,4].map(i=>'f'+i)
const search=await rpc('searchNodes',{agent:'Search',query:'Tarjeta'})
r.hits=search.total
await sleep(150);r.search=await marks()
for(let i=0;i<24;i++){
const many=i%2===1
const t=await now()
await rpc('getNodes',{agent:'Jav Agent',ids:many?ids:['f0'],depth:1})
const ack=await now()
await sleep(140)
r.reads.push({i,t,ack,marks:await marks(),...await ev('({event:msg.at(-1),mark:log.at(-1)})')})
}
await shot('scan')
r.burst={start:await now()}
for(let i=0;i<25;i++)await rpc('getNodes',{agent:'Jav Agent',ids:[ids[i%5]],depth:1})
r.burst.end=await now();await sleep(350)
r.burst.marks=await marks()
await ev('sockets.at(-1).close()')
await sleep(120);await rpc('batch',{agent:'Gap',ops:[{op:'update',id:'f0t0',props:{text:'RECUPERADO'}}]})
await until(()=>ev('sockets.length>1 && sockets.at(-1).readyState===1 && document.querySelector("[data-jav-world]").textContent.includes("RECUPERADO")'),6000)
r.recovered={t:await now(),marks:await marks(),events:await ev('msg'),log:await ev('log')}
r.switch=[]
for(const id of ['b','a','b','a']){
const t=await now();await rpc('openDocument',{id})
await until(()=>ev('msg.filter(m=>m.type==="doc").at(-1).id==="'+id+'" && document.querySelectorAll("[data-jav-world] [data-jav-id]").length '+(id==='b'?'>500':'===55')),8000,8)
r.switch.push({id,ms:await tick()-t})
}
r.errors=p.errors.length
}catch(e){r.error=String(e).slice(0,280);r.debug=await ev('window.msg?.slice(-4)')}finally{writeFileSync('out/live.json',JSON.stringify(r,null,2));await s.close()}
console.log(r.home,r.hits,r.search,r.switch,r.error)
