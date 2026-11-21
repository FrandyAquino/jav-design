/** Giant-frame benchmark and offscreen geometry/capture parity; isolated documents. */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { blankDocument } from '../src/core/library/starter.ts';
import type { JavNode } from '../src/core/model/types.ts';
import { startSession, sleep, stats } from './benchmark/harness.ts';
const arg = (name: string) => { const i = process.argv.indexOf('--'+name); return i < 0 ? undefined : process.argv[i+1]; };
const out = arg('out');
const baseline = arg('baseline');
assert.ok(!process.env.JAV_BENCH_DESKTOP || !baseline, 'native runtime rejects baseline dist overrides');
const geometryByKind = new Map<boolean, unknown>();
const capturesByKind = new Map<boolean, string[]>();
const reports = [];
for (const grouped of [false, true]) {
  const doc = blankDocument('Giant frame');
  const leaf = (i: number): JavNode => ({ id: `leaf-${i}`, type: 'rect', x: i % 10 * 100, y: Math.floor((grouped ? i % 100 : i) / 10) * 40, width: 90, height: 30, fill: '#123456' });
  const children: JavNode[] = grouped ? Array.from({ length: 100 }, (_, row) => ({ id: `section-${row}`, type: 'frame', x: 0, y: row * 400, width: 1000, height: 400, clip: true, ...(row === 1 ? { layout: 'horizontal' as const } : row === 2 ? { layout: 'vertical' as const } : row === 3 ? { rotation: 15 } : row === 4 ? { backdropBlur: 2 } : row === 5 ? { overflow: 'scroll-y' as const } : {}), children: Array.from({ length: 100 }, (_, i) => leaf(row * 100 + i)) })) : Array.from({ length: 10000 }, (_, i) => leaf(i));
  doc.pages[0]!.children = [{ id: 'giant', type: 'frame', width: 1000, height: 40000, clip: true, children }];
  for (const version of baseline ? [{ label: 'baseline', distDir: baseline }, { label: 'candidate', distDir: 'dist' }, { label: 'candidate', distDir: 'dist' }, { label: 'baseline', distDir: baseline }] : [{ label: 'candidate', distDir: 'dist' }]) {
  const session = await startSession({ docs: { benchmark: doc }, distDir: process.env.JAV_BENCH_DESKTOP ? undefined : version.distDir });
  try {
    const { page, rpc } = session;
    await session.open(`localStorage.setItem('jav.virtualize','on')`);
    await sleep(300);
    // Set camera via the existing zoom shortcuts; anchor the top edge afterwards by fitting selection.
    for (let i = 0; i < 10; i++) await page.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'=',code:'Equal',metaKey:true,bubbles:true}))`);
    await sleep(300);
    const metrics = async () => Object.fromEntries(((await page.send('Performance.getMetrics')).metrics as {name:string;value:number}[]).map(m=>[m.name,m.value]));
    await page.evaluate(`(()=>{const world=document.querySelector('[data-jav-world]');const m=new DOMMatrix(getComputedStyle(world).transform);world.parentElement.dispatchEvent(new WheelEvent('wheel',{deltaX:m.e-40,deltaY:m.f-40,bubbles:true,cancelable:true}))})()`);
    await sleep(200);
    const geometry = await page.evaluate(`['leaf-0','leaf-9900','leaf-9999'].map(id=>{const e=document.querySelector('[data-jav-id="'+id+'"]');const w=document.querySelector('[data-jav-world]');const m=new DOMMatrix(getComputedStyle(w).transform),r=e.getBoundingClientRect(),wr=w.getBoundingClientRect();return [id,Math.round((r.x-wr.x)/m.a),Math.round((r.y-wr.y)/m.a),Math.round(r.width/m.a),Math.round(r.height/m.a)]})`);
    if (geometryByKind.has(grouped)) assert.deepEqual(geometry, geometryByKind.get(grouped)); else geometryByKind.set(grouped, geometry);
    const captures: string[] = [];
    for (const id of grouped ? ['section-1', 'section-2', 'section-3', 'section-4', 'section-5', 'section-99', 'leaf-9999'] : ['leaf-9999']) captures.push((await rpc('screenshot', { id, scale: 1 })).data);
    if (arg('shots') && version.label === 'candidate') {
      await mkdir(arg('shots')!, { recursive: true });
      for (let i = 0; i < captures.length; i++) await writeFile(join(arg('shots')!, `${grouped ? 'grouped' : 'flat'}-${i}.png`), Buffer.from(captures[i]!, 'base64'));
    }
    const prior = capturesByKind.get(grouped);
    if (prior) for (let i=0;i<captures.length;i++) {
      const equal: boolean = await page.evaluate<boolean>(`(async()=>{const read=async b=>{const img=new Image();img.src='data:image/png;base64,'+b;await img.decode();const c=document.createElement('canvas');c.width=img.width;c.height=img.height;const ctx=c.getContext('2d');ctx.drawImage(img,0,0);return {w:img.width,h:img.height,p:[...ctx.getImageData(0,0,c.width,c.height).data]}};const a=await read(${JSON.stringify(prior[i])}),b=await read(${JSON.stringify(captures[i])});return a.w===b.w&&a.h===b.h&&a.p.every((v,i)=>v===b.p[i])})()`);
      assert.equal(equal,true,'offscreen capture pixel parity');
    } else capturesByKind.set(grouped,captures);
    for (let run=0;run<1;run++) {
      await sleep(200);
      const samples = [];
      for (let i = 0; i < 3; i++) {
        const before = await metrics();
        await rpc('batch', { ops: [{ op: 'update', id: 'leaf-9900', props: { width: i % 2 ? 89 : 88 } }] });
        await page.evaluate(`new Promise(resolve=>{let n=0;const vp=document.querySelector('[data-jav-world]').parentElement;const tick=()=>{vp.dispatchEvent(new WheelEvent('wheel',{deltaY:10,bubbles:true,cancelable:true}));if(++n<20)requestAnimationFrame(tick);else requestAnimationFrame(()=>requestAnimationFrame(resolve))};requestAnimationFrame(tick)})`);
        const after = await metrics();
        samples.push({taskMs:(after.TaskDuration-before.TaskDuration)*1000,layoutMs:(after.LayoutDuration-before.LayoutDuration)*1000,styleMs:(after.RecalcStyleDuration-before.RecalcStyleDuration)*1000});
      }
      const dom = await page.evaluate(`({nodes:document.querySelectorAll('[data-jav-world] [data-jav-id]').length,world:document.querySelector('[data-jav-world]').style.transform,visibleLeaves:[...document.querySelectorAll('[data-jav-world] [data-jav-id^="leaf-"]')].filter(e=>e.checkVisibility({contentVisibilityAuto:true})).length})`);
      reports.push({runtime:session.runtime,grouped,label:version.label,run,geometry,captureParity:prior ? true : baseline ? 'reference' : 'capture-only-no-baseline',dom,samples,task:stats(samples.map(s=>s.taskMs)),layout:stats(samples.map(s=>s.layoutMs))});
      process.stderr.write(JSON.stringify(reports.at(-1))+'\n');
    }
    assert.deepEqual(page.errors, []);
  } finally { await session.close(); }
  }
}
if (out && out !== '--out') await writeFile(out, JSON.stringify({experimental:false,reports},null,2));
