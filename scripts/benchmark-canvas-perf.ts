/** Pan responsive real, con servidor/documento/Chrome aislados. Compara --dist de baseline y candidato. */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { blankDocument } from '../src/core/library/starter.ts';
import { startSession, until, sleep } from './benchmark/harness.ts';

const arg = (name: string) => { const index = process.argv.indexOf(`--${name}`); return index < 0 ? undefined : process.argv[index + 1]; };
const size = Number(arg('size') ?? 1000);
const runs = Number(arg('runs') ?? 3);
const events = Number(arg('events') ?? 120);
assert.ok(Number.isInteger(size) && size > 0 && size <= 10000);
assert.ok(Number.isInteger(runs) && runs > 0 && runs <= 20);
assert.ok(Number.isInteger(events) && events >= 2 && events <= 1000);
const doc = blankDocument('Canvas performance');
doc.pages[0]!.children = [{ id: 'responsive-perf', type: 'frame', name: 'Responsive perf', width: 1440, height: 1200, responsive: { enabled: true }, clip: true,
  children: Array.from({ length: size }, (_, i) => ({ id: `cell-${i}`, type: 'rect', x: (i % 25) * 28, y: Math.floor(i / 25) * 28, width: 24, height: 24, fill: '#6366f1', breakpoints: { tablet: { opacity: 0.8 } } })),
}];
const samples = [];
for (let run = 0; run < runs; run++) {
  const session = await startSession({ docs: { benchmark: doc }, distDir: arg('dist') });
  try {
    const { page } = session;
    await session.open();
    await page.evaluate(`document.querySelector('[data-layer-id="responsive-perf"]').click()`);
    await until(() => page.evaluate(`!!document.querySelector('select[aria-label="Perfil responsive"]')`));
    await page.evaluate(`(() => { const e = document.querySelector('select[aria-label="Perfil responsive"]'); e.value = 'tablet'; e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await until(() => page.evaluate(`document.querySelector('[data-jav-world] [data-jav-id="responsive-perf"]').offsetWidth === 768`));
    await sleep(500);
    const metric = async () => Object.fromEntries(((await page.send('Performance.getMetrics')).metrics as {name:string;value:number}[]).map(m => [m.name,m.value]));
    const before = await metric();
    const pan = await page.evaluate(`new Promise(resolve => {
      const viewport = document.querySelector('[data-jav-world]').parentElement;
      const times = [], cameras = []; let last = performance.now(); let count = 0;
      const tick = () => { const now = performance.now(); times.push(now - last); last = now;
        const m=new DOMMatrix(document.querySelector('[data-jav-world]').style.transform); cameras.push({x:m.e,y:m.f,zoom:m.a});
        viewport.dispatchEvent(new WheelEvent('wheel', { deltaX: count % 2 ? -2 : 2, deltaY: 0, bubbles: true, cancelable: true }));
        if (++count < ${events}) requestAnimationFrame(tick); else requestAnimationFrame(() => requestAnimationFrame(() => resolve({times,cameras})));
      }; requestAnimationFrame(tick);
    })`, 120000) as { times: number[]; cameras: {x:number;y:number;zoom:number}[] };
    const after = await metric();
    const shape = await page.evaluate(`({ width: document.querySelector('[data-jav-world] [data-jav-id="responsive-perf"]').offsetWidth,
      nodes: document.querySelectorAll('[data-jav-world] [data-jav-id]').length,
      opacity: getComputedStyle(document.querySelector('[data-jav-world] [data-jav-id="cell-0"]')).opacity })`);
    assert.equal(shape.width, 768);
    assert.equal(shape.nodes, size + 1);
    assert.equal(shape.opacity, '0.8');
    assert.deepEqual(page.errors, []);
    assert.ok(Math.max(...pan.cameras.map(c=>c.x))-Math.min(...pan.cameras.map(c=>c.x)) > 0.5, 'los eventos deben desplazar realmente la cámara');
    assert.ok(pan.cameras.every(c=>c.zoom===pan.cameras[0]!.zoom), 'pan no cambia el zoom');
    const sorted = [...pan.times].sort((a,b) => a-b);
    const sample = { taskMs: (after.TaskDuration! - before.TaskDuration!) * 1000,
      layoutMs: (after.LayoutDuration! - before.LayoutDuration!) * 1000,
      frameMedianMs: sorted[Math.floor(sorted.length / 2)], frameP95Ms: sorted[Math.floor(sorted.length * 0.95)], shape };
    samples.push(sample);
    process.stderr.write(`Pan responsive ${run + 1}/${runs}: ${sample.taskMs.toFixed(1)} ms CPU\n`);
  } finally { await session.close(); }
}
const report = { label: arg('label') ?? 'run', dist: resolve(arg('dist') ?? 'dist'), size, runs, events, samples };
if (arg('out')) await writeFile(resolve(arg('out')!), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
