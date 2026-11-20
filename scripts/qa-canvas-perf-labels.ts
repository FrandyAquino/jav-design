/** Aceptación aislada de etiquetas medidas/proyectadas; nunca abre documentos reales. */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { blankDocument } from '../src/core/library/starter.ts';
import { startSession, until } from './benchmark/harness.ts';
const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
const doc = blankDocument('Label QA');
doc.pages[0]!.children = [
  { id: 'responsive-label', type: 'frame', name: 'Responsive', x: 100, y: 120, width: 900, height: 140, responsive: { enabled: true }, fill: '#6366f1', children: [{ id: 'label-child', type: 'rect', width: 40, height: 40, fill: '#fff' }] },
  { id: 'rotated-label', type: 'frame', name: 'Rotated', x: 100, y: 300, width: 180, height: 90, rotation: 22, fill: '#0f766e' },
  { id: 'table-label', type: 'table', name: 'Lazy table', x: 420, y: 300, width: 180, height: 90, table: { columns: [1, 1], rows: [['A', 'B'], ['C', 'D']], header: true } },
];
const second = blankDocument('Second');
second.pages[0]!.children = [{ id: 'second-label', type: 'frame', name: 'Second root', x: 120, y: 140, width: 240, height: 180, fill: '#e11d48' }];
second.pages.push({ id: 'page-two', name: 'Other page', children: [{ id: 'page-two-label', type: 'frame', name: 'Other root', x: 100, y: 120, width: 260, height: 150, fill: '#14b8a6' }] });
const s = await startSession({ docs: { labels: doc, second }, distDir: arg('dist') });
const checks: { name: string; labels: number; maxError: number }[] = [];
const settle = async () => { await s.page.evaluate(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))`); };
async function check(name: string, required: string) {
  await until(() => s.page.evaluate(`!!document.querySelector('[data-jav-label="${required}"]')`), 15000).catch(async error => {
    const scene = await s.page.evaluate(`({ roots:[...document.querySelectorAll('[data-jav-world] > [data-jav-id]')].map(e=>e.getAttribute('data-jav-id')), labels:[...document.querySelectorAll('[data-jav-label]')].map(e=>e.dataset.javLabel), world:document.querySelector('[data-jav-world]')?.getAttribute('style') })`);
    throw new Error(`${name}: ${String(error)}; scene=${JSON.stringify(scene)}`);
  });
  await settle();
  const result = await s.page.evaluate<{ labels: number; maxError: number }>(`(() => {
    const world = document.querySelector('[data-jav-world]'), vp = world.parentElement.getBoundingClientRect();
    const labels = [...document.querySelectorAll('[data-jav-label]')]; let maxError = 0;
    for (const label of labels) {
      const node = [...world.children].find(n => n.getAttribute('data-jav-id') === label.dataset.javLabel);
      if (!node) throw new Error('Etiqueta sin raíz: ' + label.dataset.javLabel);
      const r = node.getBoundingClientRect(), x = r.left - vp.left, y = r.top - vp.top;
      const top = y - 20 < 4 && y + r.height > 24 ? 4 : y - 20;
      const labelRect=label.getBoundingClientRect();
      const available=Math.max(0,Math.min(Math.max(r.width,60),320,vp.width-x));
      if(labelRect.width>available+0.1 || (available>1 && labelRect.width<=0))throw Error('Ancho visible incorrecto: '+label.dataset.javLabel);
      maxError = Math.max(maxError, Math.abs(labelRect.left-vp.left-x), Math.abs(labelRect.top-vp.top-top));
    }
    return { labels: labels.length, maxError };
  })()`);
  assert.ok(result.labels > 0 && result.maxError < 0.1, `${name}: ${JSON.stringify(result)}`);
  checks.push({ name, ...result });
  process.stderr.write(`✔ ${name}: ${result.maxError.toFixed(4)} px\n`);
}
try {
  await s.open(`localStorage.setItem('jav.virtualize','off'); localStorage.setItem('jav.camera.labels.page-1',JSON.stringify({x:40,y:40,zoom:0.6}));`);
  await check('initial and lazy table', 'table-label');
  const wheel = (ctrl: boolean) => s.page.evaluate(`document.querySelector('[data-jav-world]').parentElement.dispatchEvent(new WheelEvent('wheel', {deltaX:${ctrl ? 0 : 18},deltaY:${ctrl ? -40 : 12},ctrlKey:${ctrl},clientX:600,clientY:400,bubbles:true,cancelable:true}))`);
  await wheel(false); await check('pan', 'rotated-label');
  await wheel(true); await check('fractional zoom', 'rotated-label');
  await s.rpc('batch', { ops: [{ op: 'update', id: 'rotated-label', props: { x: 150, width: 240, rotation: -14 } }] });
  await check('document root edit', 'rotated-label');
  await s.page.evaluate(`document.querySelector('[data-layer-id="responsive-label"]').click()`);
  await until(() => s.page.evaluate(`!!document.querySelector('select[aria-label="Perfil responsive"]')`));
  await s.page.evaluate(`(() => { const e=document.querySelector('select[aria-label="Perfil responsive"]'); e.value='mobile'; e.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  await until(() => s.page.evaluate(`document.querySelector('[data-jav-world] [data-jav-id="responsive-label"]').offsetWidth===390`));
  await check('responsive width', 'responsive-label');
  await s.page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 950, deviceScaleFactor: 1, mobile: false });
  await check('viewport resize', 'rotated-label');
  for (const [name, event] of [['font event', `document.fonts.dispatchEvent(new Event('loadingdone'))`], ['load event', `document.querySelector('[data-jav-id="label-child"]').dispatchEvent(new Event('load'))`], ['scroll event', `document.querySelector('[data-jav-id="responsive-label"]').dispatchEvent(new Event('scroll'))`]]) {
    await s.page.evaluate(event!); await check(name!, 'responsive-label');
  }
  // Una mutación no relacionada con cámara en el mundo también debe invalidar la caché.
  const originalWorldStyle = await s.page.evaluate<string>(`document.querySelector('[data-jav-world]').style.cssText`);
  await s.page.evaluate(`document.querySelector('[data-jav-world]').style.paddingLeft='13px'`);
  await check('non-camera world style', 'rotated-label');
  await s.page.evaluate(`document.querySelector('[data-jav-world]').style.marginLeft='13px'`);
  await check('world margin', 'rotated-label');
  await wheel(true); await check('world margin then zoom', 'rotated-label');
  await s.page.evaluate(`(()=>{const w=document.querySelector('[data-jav-world]');w.style.transform='translate(40px, 40px) scale(0.5)';w.style.setProperty('--jav-zoom','0.5');})()`);
  await check('world margin exact camera', 'rotated-label');
  await s.page.evaluate(`(()=>{const w=document.querySelector('[data-jav-world]');w.style.transform='translate(40px, 40px) scale(1)';w.style.setProperty('--jav-zoom','1');})()`);
  await check('world margin exact zoom', 'rotated-label');
  await s.page.evaluate(`(()=>{document.querySelector('[data-jav-world] [data-jav-id="responsive-label"]').style.left='1000000px'; const w=document.querySelector('[data-jav-world]');w.style.transform='translate(-999900.125px, 40px) scale(1)';w.style.setProperty('--jav-zoom','1');})()`);
  await check('large fractional camera', 'responsive-label');
  await s.page.evaluate(`document.querySelector('[data-jav-world]').style.transform='translate(-999899.875px, 40px) scale(1)'`);
  await check('large fractional pan', 'responsive-label');
  await s.page.evaluate(`document.querySelector('[data-jav-world]').style.cssText=${JSON.stringify(originalWorldStyle)}`);
  await s.rpc('openDocument', { id: 'second' });
  await check('document switch', 'second-label');
  await s.rpc('batch', { ops: [{ op: 'update', id: 'second-label', props: { width: 270 } }] });
  await check('edit after document switch', 'second-label');
  await s.page.evaluate(`document.querySelector('[data-page-id="page-two"]').click()`);
  await check('keyed world page switch', 'page-two-label');
  await s.rpc('batch', { ops: [{ op: 'update', id: 'page-two-label', props: { x: 160, width: 210 } }] });
  await s.page.evaluate(`document.querySelector('[data-jav-world] [data-jav-id="page-two-label"]').dispatchEvent(new Event('scroll'))`);
  await check('edit and scroll after page switch', 'page-two-label');
  assert.deepEqual(s.page.errors, []);
  const report = { runtime:s.runtime, dist: s.runtime.editorDir ?? resolve(arg('dist') ?? 'dist'), checks };
  if (arg('out')) await writeFile(resolve(arg('out')!), JSON.stringify(report, null, 2)+'\n');
  console.log(JSON.stringify(report, null, 2));
} finally { await s.close(); }
