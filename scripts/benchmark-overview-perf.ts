/** Coste del minimapa con muchos frames: pan real a zoom de trabajo, documentos y Chrome aislados. */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { benchmarkDocument } from './benchmark/fixtures.ts';
import { startSession, sleep } from './benchmark/harness.ts';
const arg = (key: string) => { const i = process.argv.indexOf(`--${key}`); return i < 0 ? undefined : process.argv[i + 1]; };
const runs = Number(arg('runs') ?? 3), visible = arg('overview') !== 'off';
assert.ok(Number.isInteger(runs) && runs > 0 && runs <= 10);
const samples = [];
for (let run = 0; run < runs; run++) {
  const session = await startSession({ docs: { benchmark: benchmarkDocument(10000) }, distDir: arg('dist') });
  try {
    const { page } = session;
    await session.open(visible ? "localStorage.setItem('jav.minimap','1')" : undefined);
    await sleep(1200);
    // Sin la preferencia `jav.minimap` el minimapa ni se monta: es el caso «off».
    await page.evaluate(`new Promise(resolve => { let steps=0; const tick=()=>{ const world=document.querySelector('[data-jav-world]');
      if(new DOMMatrix(world.style.transform).a>=1 || steps++>60) return resolve(null);
      window.dispatchEvent(new KeyboardEvent('keydown',{key:'=',code:'Equal',ctrlKey:true,metaKey:true,bubbles:true}));requestAnimationFrame(tick); }; tick(); })`);
    await sleep(500);
    const scene = () => page.evaluate<{x:number;y:number;zoom:number;nodes:number;mapRects:number}>(`(()=>{
      const w=document.querySelector('[data-jav-world]'),m=new DOMMatrix(w.style.transform);
      const map=document.querySelector('[aria-label="Minimapa"]');
      const mapRects=Number(map?.getAttribute('data-map-roots')??map?.querySelectorAll('rect').length??0);
      return {x:m.e,y:m.f,zoom:m.a,nodes:w.querySelectorAll('[data-jav-id]').length,mapRects};
    })()`);
    const before = await scene();
    assert.ok(before.zoom>=1 && before.nodes>0);
    assert.equal(before.mapRects>0,visible);
    const cpu = async () => { const {metrics}=await page.send('Performance.getMetrics');return (metrics as {name:string;value:number}[]).find(m=>m.name==='TaskDuration')!.value; };
    const begin = await cpu();
    await page.evaluate(`new Promise(resolve=>{let count=0;const v=document.querySelector('[data-jav-world]').parentElement;const tick=()=>{v.dispatchEvent(new WheelEvent('wheel',{deltaX:count%2?-2:2,deltaY:0,bubbles:true,cancelable:true}));if(++count<120)requestAnimationFrame(tick);else requestAnimationFrame(()=>requestAnimationFrame(resolve));};requestAnimationFrame(tick);})`);
    const taskMs = ((await cpu())-begin)*1000;
    const after=await scene();
    assert.ok(Math.abs(after.x-before.x)<0.01 && Math.abs(after.y-before.y)<0.01);
    assert.equal(after.zoom,before.zoom);assert.equal(after.mapRects,before.mapRects);
    // Una rueda adicional demuestra que el handler no fue desactivado para obtener una cifra menor.
    await page.evaluate(`document.querySelector('[data-jav-world]').parentElement.dispatchEvent(new WheelEvent('wheel',{deltaX:12,deltaY:0,bubbles:true,cancelable:true}))`);
    await page.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
    assert.ok(Math.abs((await scene()).x-after.x+12)<0.05);
    assert.deepEqual(page.errors,[]);
    samples.push({taskMs,before,after});process.stderr.write(`${visible?'minimapa':'sin minimapa'} ${run+1}: ${taskMs.toFixed(2)}ms\n`);
  } finally { await session.close(); }
}
const report={dist:resolve(arg('dist')??'dist'),visible,runs,events:120,nodes:10000,samples};
if(arg('out'))await writeFile(resolve(arg('out')!),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
