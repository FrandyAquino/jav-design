import {AgentRunner} from './src/server/agents/runner.ts'
import {mkdtemp,writeFile,rm,access} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {setTimeout as wait} from 'node:timers/promises'
import {resolve} from 'node:path'
if(process.env.HOME!==resolve('home'))throw Error("Usar HOME desechable")
for(const ignore of [false,true]){
const dir=await mkdtemp(tmpdir()+'/cancel-'),bin=dir+'/codex',ready=dir+'/ready'
await writeFile(bin,'#!'+process.execPath+'\n'+(ignore?'process.on("SIGTERM",()=>{});':'')+'process.stdin.resume();require("fs").writeFileSync('+JSON.stringify(ready)+',"ok");setTimeout(()=>process.exit(0),7200)',{mode:0o700})
const runner=new AgentRunner(dir,{port:1,mcp:{command:"unused",args:[],env:{}},bins:{claude:null,codex:bin},context:async()=>({docId:'d',docName:'D',selection:[]})})
await runner.init()
const thread=await runner.send({provider:"codex",prompt:"Prueba local",review:0})
for(let j=0;j<100;j++){try{await access(ready);break}catch{await wait(25)}}
await access(ready)
let end=null
const t=performance.now()
runner.on('settled',id=>{if(id===thread.id)end=performance.now()-t})
runner.stop(thread.id)
await wait(5100)
const busy=runner.isBusy(thread.id)
await wait(2800)
console.log(JSON.stringify({id:thread.id,ignore,busyAfter5100:busy,settledMs:end,remaining:runner.isBusy(thread.id)}))
await rm(dir,{recursive:true,force:true})
}
