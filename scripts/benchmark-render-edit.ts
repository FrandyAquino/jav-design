/** Ediciones reales por RPC y commits React; documentos/perfil/servidor aislados. */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { blankDocument } from '../src/core/library/starter.ts';
import type { JavNode } from '../src/core/model/types.ts';
import { startSession, sleep, stats, until } from './benchmark/harness.ts';
import { mixedRenderEditFixture } from './benchmark/renderEditFixture.ts';

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
const sizes = (arg('sizes') ?? '1000,10000').split(',').map(Number);
const repetitions = Number(arg('samples') ?? 5);
const kinds = (arg('kinds') ?? 'ordinary,instances,variants').split(',');
assert.ok(kinds.every(kind => ['ordinary', 'instances', 'variants', 'mixed'].includes(kind)));
const baseline = arg('baseline');
const countRenders = process.argv.includes('--renders');
const sparseVariables = process.argv.includes('--sparse-variables');
let caseIndex = 0;
assert.ok(sizes.every(n => Number.isInteger(n) && n > 0 && n <= 20000));
assert.ok(Number.isInteger(repetitions) && repetitions >= 2 && repetitions <= 30);
if (arg('profile')) assert.ok(!countRenders && kinds.length === 1 && sizes.length === 1 && (kinds[0] === 'mixed' || (kinds[0] === 'ordinary' && sizes[0] === 10000)), 'el perfil requiere una sola carga ordinary/10000 o mixed/14771, sin --renders');
const INIT = `
localStorage.setItem('jav.virtualize','off');
window.__editWork = {renders:0,commits:0};
window.__editDocuments=0;
const NativeWebSocket=window.WebSocket;window.WebSocket=class extends NativeWebSocket { constructor(...args){super(...args);this.addEventListener('message',event=>{try{const m=JSON.parse(event.data);if(m.type==='doc'||m.type==='doc:delta')window.__editDocuments++;}catch{}});} };
` + (countRenders ? `
let previousFibers = new WeakSet();
window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
 supportsFiber:true, inject:()=>1, onCommitFiberUnmount:()=>{},
 onCommitFiberRoot:(id,root)=>{
  window.__editWork.commits++;
  const stack=[root.current], fibers = new WeakSet();
  while(stack.length){const f=stack.pop();
   fibers.add(f);
   if(!previousFibers.has(f) && (f.flags&1) && f.memoizedProps?.node && f.memoizedProps?.parentLayout && (f.tag===0||f.tag===15)) window.__editWork.renders++;
   if(f.child)stack.push(f.child);if(f.sibling)stack.push(f.sibling);
  }
  previousFibers=fibers;
 }
};` : '');
const reports = [];
for (const kind of kinds) for (const count of sizes) {
  // En instancias cuenta nodos proyectados aproximadamente: 1 raíz + 4 hijos por instancia.
  const instanceCount = Math.max(1, Math.floor(count / 5));
  const doc = blankDocument(`${kind}-${count}`);
  doc.themes = [{ id: 'mode', name: 'Modo', modes: [{ id: 'light', name: 'Claro' }, { id: 'dark', name: 'Oscuro' }] }];
  doc.variables = { tone: { type: 'color', value: '#123456', axis: 'mode', values: { dark: '#abcdef' } } };
  const roots: JavNode[] = kind === 'ordinary'
    ? Array.from({ length: count }, (_, i) => ({ id: `item-${i}`, type: 'rect', x: i % 100 * 12, y: Math.floor(i / 100) * 12, width: 10, height: 10, fill: sparseVariables && i >= 10 ? '#ffffff' : '$tone' }))
    : Array.from({ length: instanceCount }, (_, i) => ({ id: `item-${i}`, type: 'instance', ref: `component-${i % 20}`, x: i % 50 * 24, y: Math.floor(i / 50) * 24 }));
  doc.pages[0]!.children = [{ id: 'root', type: 'frame', width: 1200, height: 800, clip: true, children: roots }];
  doc.pages.push({ id: 'other', name: 'Componentes', children: [
    { id: 'foreign', type: 'rect', width: 10, height: 10 },
    ...Array.from({ length: 20 }, (_, i): JavNode => ({ id: `component-${i}`, type: 'frame', reusable: true, width: 20, height: 20, children: Array.from({ length: 4 }, (_, j) => ({ id: `part-${i}-${j}`, type: 'rect', x: j * 2, width: 3, height: 3, fill: '$tone' })) })),
  ] });
  if (kind === 'variants') {
    const components = doc.pages[1]!.children.slice(1).map((node, i) => ({ ...node, variant: { a: `a${i % 5}`, b: `b${Math.floor(i / 5)}` } }));
    doc.pages[1]!.children = [doc.pages[1]!.children[0]!, { id: 'variant-set', type: 'frame', variantSet: { axes: [{ id: 'a', name: 'A', values: ['a0','a1','a2','a3','a4'] }, { id: 'b', name: 'B', values: ['b0','b1','b2','b3'] }] }, children: components }];
  }
  const mixed = kind === 'mixed' ? mixedRenderEditFixture() : null;
  if (mixed) { assert.equal(count, mixed.sourceNodes, 'mixed requiere --sizes 14771'); Object.assign(doc, mixed.doc); }
  const versions = baseline ? [{ label: 'baseline', distDir: baseline }, { label: 'candidate', distDir: arg('dist') ?? 'dist' }] : [{ label: 'run', distDir: arg('dist') }];
  if (caseIndex++ % 2) versions.reverse();
  for (const version of versions) {
    const session = await startSession({ docs: { benchmark: doc }, distDir: version.distDir });
    try {
      const loadMs = await session.open(INIT);
      await until(() => session.page.evaluate(`!document.querySelector('[data-jav-icon-pending]') && document.fonts.status === 'loaded'`));
      await sleep(500);
      const { page, rpc } = session;
      const settle = () => page.evaluate(`new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))`);
      await settle();
      const expectedNodes = mixed?.renderedNodes ?? 1 + (kind === 'ordinary' ? count : instanceCount * 5);
      assert.equal(await page.evaluate(`document.querySelectorAll('[data-jav-world] [data-jav-id]').length`), expectedNodes);
      const initialRenders = await page.evaluate<number>('window.__editWork.renders');
      if (countRenders) assert.ok(initialRenders >= expectedNodes, 'el hook debe observar renders reales');
      const metrics = async () => Object.fromEntries(((await page.send('Performance.getMetrics')).metrics as {name:string;value:number}[]).map(m=>[m.name,m.value]));
      const cases = kind === 'ordinary' ? ['local', 'root', 'foreign', ...(sparseVariables ? ['unused-variable'] : []), 'variables', 'theme'] : ['local', 'root', 'foreign', 'component', 'variables', 'theme'];
      const workloads = [];
      for (const scenario of cases) {
        const samples = [];
        for (let i = 0; i < repetitions; i++) {
          await page.evaluate('window.__editWork = {renders:0,commits:0}');
          const received = await page.evaluate<number>('window.__editDocuments');
          const profile = arg('profile') && (kind === 'mixed' || (kind === 'ordinary' && count === 10000)) && scenario === 'foreign' && i === 0 && version.label !== 'baseline';
          if (profile) { await page.send('Profiler.enable'); await page.send('Profiler.setSamplingInterval', { interval: 100 }); await page.send('Profiler.start'); }
          const before = await metrics(); const start = performance.now();
          const opacity = i % 2 ? 0.7 : 0.6;
          if (scenario === 'unused-variable') {
            await rpc('setVariables', { variables: { unused: { type: 'color', value: i % 2 ? '#2468ac' : '#13579b' } } });
          } else if (scenario === 'variables') {
            const color = i % 2 ? '#2468ac' : '#13579b';
            await rpc('setVariables', { variables: { tone: { type: 'color', value: color, axis: 'mode', values: { dark: '#abcdef' } } } });
          } else if (scenario === 'root') {
            await rpc('batch', { ops: [{ op: 'update', id: 'root', props: { x: (i + 1) * 10 } }] });
          } else if (scenario === 'theme') {
            await rpc('batch', { ops: [{ op: 'update', id: 'root', props: { theme: { mode: i % 2 ? 'light' : 'dark' } } }] });
          } else {
            const id = scenario === 'foreign' ? 'foreign' : scenario === 'component' ? 'part-0-0' : 'item-0';
            await rpc('batch', { ops: [{ op: 'update', id, props: { opacity } }] });
          }
          await until(() => page.evaluate(`window.__editDocuments > ${received}`));
          await settle();
          const after = await metrics();
          if (profile) { const result = await page.send('Profiler.stop'); await writeFile(resolve(arg('profile')!), JSON.stringify(result.profile)); }
          const work = await page.evaluate<{renders:number;commits:number}>('window.__editWork');
          if (countRenders) assert.ok(work.commits > 0, 'edición debe llegar al editor');
          assert.equal(await page.evaluate(`document.querySelectorAll('[data-jav-world] [data-jav-id]').length`), expectedNodes);
          if (scenario === 'root') assert.equal(await page.evaluate(`getComputedStyle(document.querySelector('[data-jav-world] [data-jav-id="root"]')).left`), `${(i + 1) * 10}px`);
          if (scenario === 'local' || scenario === 'component') {
            const id = scenario === 'local' ? 'item-0' : 'item-0/part-0-0';
            assert.equal(await page.evaluate(`getComputedStyle(document.querySelector('[data-jav-world] [data-jav-id="${id}"]')).opacity`), String(opacity));
          }
          if (scenario === 'variables' || scenario === 'theme') {
            const id = kind === 'ordinary' ? 'item-1' : kind === 'mixed' ? 'item-0/part-0-0' : 'item-0/part-0-1';
            const lightColor = (repetitions - 1) % 2 ? 'rgb(36, 104, 172)' : 'rgb(19, 87, 155)';
            const expected = scenario === 'theme' ? (i % 2 ? lightColor : 'rgb(171, 205, 239)') : (i % 2 ? 'rgb(36, 104, 172)' : 'rgb(19, 87, 155)');
            assert.equal(await page.evaluate(`getComputedStyle(document.querySelector('[data-jav-world] [data-jav-id="${id}"]')).${kind === 'mixed' ? 'color' : 'backgroundColor'}`), expected);
          }
          samples.push({ wallMs: performance.now() - start, taskMs: (after.TaskDuration! - before.TaskDuration!) * 1000, layoutMs: (after.LayoutDuration! - before.LayoutDuration!) * 1000, ...work });
        }
        workloads.push({ scenario, samples, taskMs: stats(samples.map(s=>s.taskMs)), renders: countRenders ? stats(samples.map(s=>s.renders)) : null, wallMs: stats(samples.map(s=>s.wallMs)) });
        process.stderr.write(`${version.label}/${kind}/${count}/${scenario}: ${JSON.stringify(workloads.at(-1)?.taskMs)}\n`);
      }
      assert.deepEqual(page.errors, []);
      reports.push({ label: version.label, dist: session.runtime.editorDir, runtime: session.runtime, kind, count, expectedNodes, loadMs, fontPolicy: kind === 'mixed' ? 'Roboto; servidor offline, fallback del navegador' : 'Inter empaquetada', initialRenders: countRenders ? initialRenders : null, workloads });
    } finally { await session.close(); }
  }
}
const report = { node: process.version, renderInstrumentation: countRenders, sparseVariables, profiling: !!arg('profile'), protocol: baseline ? 'alternating versions by workload; independent sessions' : 'single version', repetitions, reports };
if (arg('out')) await writeFile(resolve(arg('out')!), JSON.stringify(report, null, 2)+'\n');
console.log(JSON.stringify(report, null, 2));
