import {startSession,sleep,until} from './scripts/benchmark/harness.ts'
import {pagesFixture} from './scripts/benchmark/pagesFixture.ts'
import {teamContext} from './src/server/agents/teamPrompts.ts'
import {writeFileSync} from 'node:fs'
const {doc,nodes}=pagesFixture()
const ids=doc.pages[0].children.slice(0,5).map(n=>n.id)
const s=await startSession({docs:{bench:doc}})
const {page:p,rpc}=s,ev=q=>p.evaluate(q)
const r={nodes,ids,shots:[],events:[],context:[]}
try{
await s.open(`window.events=[];window.WebSocket=class extends WebSocket{constructor(...a){super(...a);this.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.type==='presence'||m.reqId)events.push({t:performance.now(),type:m.type,agent:m.entry?.agent,frames:m.entry?.frameIds})})}}`)
await sleep(800)
for(const n of [1,3,10,28]){
const test=pagesFixture({roots:1,sectionsPerRoot:n})
const spec={objective:'Editar',target:{docId:'bench',pageId:test.doc.pages[0].id,frameId:test.doc.pages[0].children[0].id},tasks:[],decisions:[],messages:[]}
const json=teamContext(spec,test.doc)
r.context.push({nodes:test.nodes,chars:json.length,summary:!!JSON.parse(json).frame.note})
}
for(let i=0;i<6;i++){
const id=ids[i%5],agent='Scan'+i
const before=await ev('performance.now()')
const result=await rpc('screenshot',{agent,id,scale:0.25})
const done=await ev('performance.now()')
await sleep(150)
r.shots.push({id,agent,before,done,bytes:Buffer.from(result.data,'base64').length,marks:await ev('[...document.querySelectorAll("[data-agent-scan]")].map(e=>e.getAttribute("data-agent-scan"))')})
}
r.events=await ev('events')
r.errors=p.errors.length
}catch(e){r.error=String(e).slice(0,220)}finally{writeFileSync('out/capture.json',JSON.stringify(r,null,2));await s.close()}
console.log(r.context,r.shots.map(x=>[x.agent,x.done-x.before,x.marks.length]),r.error)
