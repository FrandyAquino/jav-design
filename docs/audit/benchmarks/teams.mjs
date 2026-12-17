import {readFileSync,writeFileSync} from 'node:fs'
const base='tests/server/agents/'
let f=readFileSync(base+'teamRuntime.test.ts','utf8').split('\ntest(')[0]
if(!f.includes('class FixtureRunner')||!f.includes('async cleanup'))throw Error('Cambió el fixture')
f=f.replace('    batch: rpc.batch,','    batch: rpc.batch,\n    onState:(s,p)=>trace.push({ms:performance.now()-start,team:s.id,phase:s.phase,targets:p.map(x=>[x.participantId,x.taskId,x.activity,x.target.frameId])}),')
.replace('  async sendTeam(input:', '  async sendTeam(input:')
.replace('    this.threads.push(t);','    trace.push({ms:performance.now()-start,thread:t.id,who:input.participantId,chars:input.prompt.length});this.threads.push(t);')
.replace('["a", "b"].map','ids.map').replace('[task("a", "a"), task("b", "b")]','ids.map(id=>task(id,id))')
.replace(/\{ id: "a", type: "frame".*\n.*id: "b".*\n/,'...ids.map(id=>({id,type:"frame",children:[]})),\n')
writeFileSync(base+'audit.ts',f+`
let start=0,trace=[],ids=[]
for(const count of [1,5,0]){
 ids='abcde'.slice(0,count||1).split('')
 trace=[];start=performance.now()
 const f=await fixture()
 try{
 const orig=f.runner.reply
 f.runner.reply=async(prompt,thread)=>{
 if(!count && prompt.includes('Atiende la solicitud'))return {reply:' ',decisions:[]}
 if(!count && prompt.includes('Ejecuta la tarea'))await f.runtime.message(thread.team.participantId+' · Diseñador',{kind:'request',text:'Consulta'})
 return orig(prompt,thread)
 }
 f.store.on('committed',()=>trace.push({ms:performance.now()-start,commit:true}))
 f.runner.on('settled',thread=>trace.push({ms:performance.now()-start,end:thread}))
 const t=await f.runtime.launch({objective:'Nombrar secciones',target:f.target,options:{providers:['codex'],maxWorkers:5,maxRounds:1}})
 const end=await f.runtime.settled(t.id)
 let recovery='ok'
 try{await f.storage.load()}catch(e){recovery=String(e).slice(0,340)}
 console.log(JSON.stringify({count,phase:end.phase,error:end.error,overlap:f.runner.overlaps,recovery,trace}))
 }finally{await f.cleanup()}
}
`,{flag:'wx'})
await import('./'+base+'audit.ts')
