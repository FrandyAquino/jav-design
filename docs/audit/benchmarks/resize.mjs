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
r.startup=await ev('({nav:performance.getEntriesByType("navigation")[0].toJSON(),assets:performance.getEntriesByType("resource").filter(e=>e.duration>40).map(e=>[new URL(e.name).pathname,e.startTime,e.duration,e.transferSize,e.requestStart,e.responseStart])})')
for(const state of ['shown','hidden']){
if(state==='hidden'){await ev('document.querySelector(\'[aria-label="Ocultar minimapa"]\')?.click()'); await sleep(400)}
const se=await pos('[data-jav-handle="se"]')
r[state]={before:se,hit:await ev('document.elementsFromPoint('+se.x+','+se.y+').slice(0,6).map(e=>[e.tagName,e.getAttribute("aria-label"),e.getAttribute("data-jav-handle")])')}
await ev('window.framesR=[];window.onR=true;{let prev=performance.now();requestAnimationFrame(function t(){const n=performance.now();framesR.push(n-prev);prev=n;if(onR)requestAnimationFrame(t)})}')
await mouse('mousePressed',se,true)
let cur
for(let i=1;i<=60;i++){
cur={x:se.x-i*2,y:se.y-i}
await mouse('mouseMoved',cur,true)
await sleep(10)
}
await mouse('mouseReleased',cur);await sleep(200)
r[state].resize=await ev('onR=false;framesR.slice(1)')
r[state].after=await pos('[data-jav-handle="se"]')
}
const start=await ev('performance.now()')
await p.send('Input.dispatchKeyEvent',{type:'keyDown',key:'k',code:'KeyK',windowsVirtualKeyCode:75,modifiers:4})
await p.send('Input.dispatchKeyEvent',{type:'keyUp',key:'k',code:'KeyK',windowsVirtualKeyCode:75})
await sleep(300);r.palette=await ev('document.querySelector("[role=dialog]")?.innerText.slice(0,160)')
writeFileSync('out/palette.png',Buffer.from((await p.send('Page.captureScreenshot',{format:'png'})).data,'base64'))
}catch(e){r.error=String(e).slice(0,290)}finally{writeFileSync('out/resize.json',JSON.stringify(r,null,2));await s.close()}
console.log(r.error,r.shown?.hit,r.hidden?.hit,r.hidden?.after,r.palette)
