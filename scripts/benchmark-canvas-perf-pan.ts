/** Comparación intercalada del pan del benchmark existente, sin exportaciones que no intervienen en el gesto. */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { benchmarkDocument } from './benchmark/fixtures.ts';
import { startSession, sleep } from './benchmark/harness.ts';
const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
const baseline = arg('baseline');
assert.ok(baseline, '--baseline obligatorio');
const candidate = arg('candidate') ?? 'dist';
type Scene = { x: number; y: number; zoom: number; nodes: number; labels: number };
const samples: { pair: number; label: string; dist: string; taskMs: number; layoutMs: number; rectReads: number; start: Scene; end: Scene }[] = [];
for (let pair = 0; pair < 3; pair++) {
  const order = [['baseline', baseline], ['candidate', candidate]] as const;
  for (const [label, distDir] of pair % 2 ? [...order].reverse() : order) {
    const s = await startSession({ docs: { benchmark: benchmarkDocument(10000) }, distDir });
    try {
      await s.open(`window.__labelRectReads=0; const original=Element.prototype.getBoundingClientRect; Element.prototype.getBoundingClientRect=function(){window.__labelRectReads++;return original.call(this);};`);
      await s.page.evaluate(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
      await sleep(1500);
      const scene = () => s.page.evaluate<Scene>(`(()=>{const w=document.querySelector('[data-jav-world]'),m=new DOMMatrix(w.style.transform);return {x:m.e,y:m.f,zoom:m.a,nodes:w.querySelectorAll('[data-jav-id]').length,labels:document.querySelectorAll('[data-jav-label]').length};})()`);
      const start = await scene();
      const metrics = async () => Object.fromEntries(((await s.page.send('Performance.getMetrics')).metrics as {name:string;value:number}[]).map(m => [m.name,m.value]));
      await s.page.evaluate(`window.__labelRectReads=0`);
      const before = await metrics();
      await s.page.evaluate(`new Promise(resolve => {
        const viewport=document.querySelector('[data-jav-world]').parentElement; let n=0;
        const tick=()=>{viewport.dispatchEvent(new WheelEvent('wheel',{deltaX:12,deltaY:6,bubbles:true,cancelable:true}));
          if(++n<30)requestAnimationFrame(tick);else requestAnimationFrame(()=>requestAnimationFrame(resolve));};requestAnimationFrame(tick);
      })`);
      const after = await metrics();
      const rectReads = await s.page.evaluate<number>('window.__labelRectReads');
      const end = await scene();
      assert.ok(Math.abs(end.x - start.x + 360) < 0.05 && Math.abs(end.y - start.y + 180) < 0.05, 'pan debe desplazar realmente la cámara');
      assert.equal(end.zoom, start.zoom);
      assert.ok(end.nodes > 0 && end.labels > 0);
      assert.deepEqual(s.page.errors, []);
      const sample = { pair, label, dist: resolve(distDir), taskMs: (after.TaskDuration! - before.TaskDuration!) * 1000, layoutMs: (after.LayoutDuration! - before.LayoutDuration!) * 1000, rectReads, start, end };
      samples.push(sample);
      process.stderr.write(`${label} ${pair + 1}: ${sample.taskMs.toFixed(2)} ms CPU, ${rectReads} rect reads\n`);
    } finally { await s.close(); }
  }
  const [a,b] = samples.slice(-2);
  assert.deepEqual(a!.start,b!.start, 'misma escena inicial en la pareja');
  assert.deepEqual(a!.end,b!.end, 'misma cámara, nodos y etiquetas al terminar');
}
const report = { nodes: 10000, events: 30, pairs: 3, samples };
if (arg('out')) await writeFile(resolve(arg('out')!), JSON.stringify(report, null, 2)+'\n');
console.log(JSON.stringify(report,null,2));
