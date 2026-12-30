import assert from 'node:assert/strict'
import {presenceLabels} from '../../../src/editor/features/teams/presenceGeometry.ts'
const frames=Array.from({length:12},(_,i)=>{
  const x=40+i%4*252,y=88+Math.floor(i/4)*244
  return {id:'f'+i,points:[{x,y},{x:x+220,y},{x:x+220,y:y+168},{x,y:y+168}]}
})
// Obstáculos dentro del área de diseño, sin tocar las bandas de etiquetas. La búsqueda de un hueco
// libre examina todos los vecinos, incluso en los casos densos. Las cajas ya están calculadas.
const output=[]
for(const count of [100,1000,5000,10000,50000]){
  const roots=Array.from({length:count},(_,i)=>{
    const {x,y}=frames[i%12].points[0]
    return {r:{x:x+i%150,y:y+i%112,w:30,h:40}}
  })
  const samples=[]
  for(let j=-3;j<30;j++){
    const start=performance.now()
    const result=presenceLabels(frames,1080,820,24,roots)
    const elapsed=performance.now()-start
    assert.equal(result.size,12)
    if(j>=0)samples.push(elapsed)
  }
  const sorted=samples.toSorted((a,b)=>a-b)
  output.push({count,n:30,p50:sorted[14],p95:sorted[28],worst:sorted.at(-1),samples})
}
console.log(JSON.stringify({node:process.version,synthetic:true,visibleTargets:12,unit:'ms',output},null,2))
