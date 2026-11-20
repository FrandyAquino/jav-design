/** Coste de etiquetas con 1000 frames: pan real, geometría comprobada y mutaciones DOM acotadas. */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { benchmarkDocument } from './benchmark/fixtures.ts';
import { startSession, sleep } from './benchmark/harness.ts';
const arg=(name:string)=>{const i=process.argv.indexOf(`--${name}`);return i<0?undefined:process.argv[i+1];};
const runs=Number(arg('runs')??3);assert.ok(Number.isInteger(runs)&&runs>0&&runs<=10);
const samples=[];
for(let run=0;run<runs;run++){
 const s=await startSession({docs:{benchmark:benchmarkDocument(10000)},distDir:arg('dist')});
 try{
  const p=s.page;await s.open();await sleep(1500);
  const scene=()=>p.evaluate<{x:number;y:number;zoom:number;nodes:number;labels:number;labelState:Record<string,unknown>[]}>(`(()=>{const w=document.querySelector('[data-jav-world]'),m=new DOMMatrix(w.style.transform),v=w.parentElement.getBoundingClientRect();return {x:m.e,y:m.f,zoom:m.a,nodes:w.querySelectorAll('[data-jav-id]').length,labels:document.querySelectorAll('[data-jav-label]').length,labelState:[...document.querySelectorAll('[data-jav-label]')].map(e=>{const r=e.getBoundingClientRect();return {id:e.dataset.javLabel,text:e.textContent,x:r.x-v.x,y:r.y-v.y,w:r.width,h:r.height,color:getComputedStyle(e).color};})};})()`);
  const start=await scene();assert.ok(start.labels>0&&start.nodes>0);
  await p.evaluate(`(()=>{window.__frameLabelChanges={labels:0,groups:0};window.__frameLabelObserver=new MutationObserver(records=>{for(const r of records){if(r.target.hasAttribute?.('data-jav-label'))window.__frameLabelChanges.labels++;if(r.target.hasAttribute?.('data-jav-label-layer'))window.__frameLabelChanges.groups++;}});window.__frameLabelObserver.observe(document.querySelector('[aria-label="Canvas de diseño"]'),{attributes:true,attributeFilter:['style'],subtree:true});})()`);
  const metrics=async()=>Object.fromEntries(((await p.send('Performance.getMetrics')).metrics as {name:string;value:number}[]).map(m=>[m.name,m.value]));
  const before=await metrics();
  await p.evaluate(`new Promise(resolve=>{const v=document.querySelector('[data-jav-world]').parentElement;let n=0;const tick=()=>{v.dispatchEvent(new WheelEvent('wheel',{deltaX:12,deltaY:6,bubbles:true,cancelable:true}));if(++n<30)requestAnimationFrame(tick);else requestAnimationFrame(()=>requestAnimationFrame(resolve));};requestAnimationFrame(tick);})`);
  const after=await metrics(),end=await scene();
  assert.ok(Math.abs(end.x-start.x+360)<0.05&&Math.abs(end.y-start.y+180)<0.05);assert.equal(end.zoom,start.zoom);assert.ok(end.labels>0);
  const mutations=await p.evaluate<{labels:number;groups:number}>('window.__frameLabelObserver.disconnect();window.__frameLabelChanges');
  assert.deepEqual(p.errors,[]);
  const sample={runtime:s.runtime,taskMs:(after.TaskDuration!-before.TaskDuration!)*1000,layoutMs:(after.LayoutDuration!-before.LayoutDuration!)*1000,styleMs:(after.RecalcStyleDuration!-before.RecalcStyleDuration!)*1000,mutations,start,end};samples.push(sample);process.stderr.write(`${run+1}/${runs}: ${sample.taskMs.toFixed(1)} ms CPU; ${mutations.labels} label styles, ${mutations.groups} layer styles\n`);
 }finally{await s.close();}
}
const report={dist:samples[0]?.runtime.editorDir??resolve(arg('dist')??'dist'),nodes:10000,events:30,runs,samples};if(arg('out'))await writeFile(resolve(arg('out')!),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
