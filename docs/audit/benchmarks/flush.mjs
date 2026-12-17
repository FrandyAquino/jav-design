import {DocStore} from './src/server/storage/documents.ts'
import {applyOps} from './src/core/operations/ops.ts'
import {mkdtemp,rm,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
for(const fail of [false,true]){
const dir=await mkdtemp(tmpdir()+'/flush-'),s=new DocStore(dir)
try{
await s.init()
const a=await s.create('A'),b=await s.create('B')
await s.flush()
const ids=[a,b],called=[],publish=s.publishDoc.bind(s)
s.publishDoc=async(id,...args)=>{called.push(ids.indexOf(id));if(fail&&id===a)throw Error('fallo inducido A');return publish(id,...args)}
for(const id of ids)await s.commit(id,applyOps(await s.get(id),[{op:'insert',node:{id:'new',type:'rect',width:10,height:10}}]).doc,{agent:'Fixture',summary:'Editar',nodeIds:['new']})
let error
try{await s.flush()}catch(e){error=String(e)}
await new Promise(r=>setTimeout(r,350))
const persisted=await Promise.all(ids.map(async id=>JSON.parse(await readFile(dir+'/'+id+'.jav','utf8')).pages[0].children.some(n=>n.id==='new')))
console.log(JSON.stringify({fail,error,called,persisted}))
s.publishDoc=publish;await s.flush()
}finally{await rm(dir,{recursive:true,force:true})}
}
