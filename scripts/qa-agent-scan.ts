/**
 * npx vite build && npx tsx scripts/qa-agent-scan.ts
 *
 * --matrix alterna una, cinco y doce lecturas de la misma firma. --dpr 2 prueba alta densidad.
 * El reloj del editor mide presencia recibida → conjunto exacto de marcas en el DOM (no pintura).
 * Usa el servidor y el navegador aislados del harness. No llama a modelos.
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { blankDocument } from '../src/core/library/starter.ts';
import { ROOT, sleep, startSession, until } from './benchmark/harness.ts';

const matrix = process.argv.includes('--matrix');
const dpr = process.argv.includes('--dpr') ? Number(process.argv[process.argv.indexOf('--dpr') + 1]) : 1;
assert.ok([1,2].includes(dpr));
const doc = blankDocument('Escaneo de agentes');
const card = (id: string, x: number, fill: string) => ({
  id, type: 'frame' as const, name: id, x, y: 80, width: 360, height: 420, fill, radius: 16, layout: 'vertical' as const, padding: 24, gap: 12,
  children: [
    { id: `${id}-title`, type: 'text' as const, text: 'Pantalla', fontSize: 28, fontWeight: 600 },
    { id: `${id}-body`, type: 'rect' as const, width: 312, height: 220, fill: '#E9E9EF', radius: 12 },
  ],
});
const ids = Array.from({ length: matrix ? 12 : 3 }, (_, i) => 'screen-' + String.fromCharCode(97+i));
doc.pages[0]!.children = ids.map((id,i) => ({ ...card(id, 80 + (i%4)*440, '#FFFFFF'), y: 80 + Math.floor(i/4)*600 }));

const out = join(ROOT, '.factory', 'shots');
await mkdir(out, { recursive: true });
const session = await startSession({ docs: { qa: doc }, width: 1440, height: 900 });
try {
  const { page } = session;
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: dpr, mobile: false });
  const motion = (value: string) => page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] });
  await motion('no-preference');
  // Retener solo el resultado de la captura real para observar la lectura mientras siga pendiente.
  await session.open(`window.__holdShot = false;
    window.__samples = [];
    window.__starts = new Map();
    window.__connections = 0;
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', event => {
          const msg = JSON.parse(event.data);
          if (msg.type === 'doc') { window.__editor = this; window.__connections++; }
          if (msg.type === 'presence' && msg.entry.agent === 'Nova · Diseñador' && msg.entry.scan?.phase === 'start') {
            window.__starts.set(msg.entry.scan.id, performance.now());
          }
          if (!window.__watch) return;
          if (msg.type === 'presence' && msg.entry.agent === 'Nova · Diseñador' && msg.entry.scan?.phase === 'done') {
            window.__pending = { id: msg.entry.scan.id, ids: msg.entry.frameIds.slice().sort(), time: window.__starts.get(msg.entry.scan.id), done: performance.now() };
          }
        });
      }
    };
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function(data) {
      if (window.__holdShot && typeof data === 'string' && JSON.parse(data).type === 'result') {
        window.__releaseShot = () => { window.__holdShot = false; send.call(this, data); };
        return;
      }
      return send.call(this, data);
    }`);
  await sleep(600);
  await page.evaluate(`document.querySelector('[aria-label="Canvas de diseño"]').focus()`);
  await page.send('Input.dispatchKeyEvent', { type:'keyDown', key:'!', code:'Digit1', modifiers:8, windowsVirtualKeyCode:49 });
  await page.send('Input.dispatchKeyEvent', { type:'keyUp', key:'!', code:'Digit1', windowsVirtualKeyCode:49 });
  await sleep(400);
  const agent = 'Nova · Diseñador';
  const shot = async (name: string) => {
    const { data } = await page.send('Page.captureScreenshot', { format: 'png' }) as { data: string };
    await writeFile(join(out, `agent-scan-${name}.png`), Buffer.from(data, 'base64'));
  };
  await session.rpc('getNodes', { agent, ids: ['screen-a-title', 'screen-b-body'] });
  const marked = async (attr: string, count: number) => until(() => page.evaluate<string[] | null>(`(() => {
    const ids = [...document.querySelectorAll('[${attr}]')].map(e => e.getAttribute('${attr}'));
    return ids.length === ${count} ? ids : null;
  })()`), 5000);
  const scanned = await marked('data-agent-frame', 2);
  assert.deepEqual([...scanned].sort(), ['screen-a', 'screen-b']);
  await marked('data-agent-scan', 0);
  await shot('reading-done');
  if (matrix) {
    await page.evaluate(`(() => {
      const first = document.querySelector('[data-agent-outline="screen-a"]');
      if (!first) throw new Error('Falta el destino común');
      window.__lost = 0;
      window.__watch = new MutationObserver(records => {
        if (document.querySelector('[data-agent-outline="screen-a"]') !== first ||
            !first.isConnected || first.getAttribute('points').split(' ').length < 3 ||
            records.some(r => [...r.removedNodes].some(node => node.contains(first)))) window.__lost++;
        const pending = window.__pending;
        if (!pending) return;
        const labels = [...document.querySelectorAll('[data-agent-frame]')];
        const outlines = [...document.querySelectorAll('[data-agent-outline]')];
        if (outlines.map(e=>e.dataset.agentOutline).sort().join() !== pending.ids.join()) return;
        if (labels.map(e=>e.dataset.agentFrame).sort().join() !== pending.ids.join() ||
            !labels.every(e => e.textContent.includes('Lectura completada'))) return;
        const now = performance.now();
        window.__samples.push({ n: labels.length, ms: now - pending.time, doneMs: now - pending.done, id: pending.id });
        window.__pending = null;
      });
      window.__watch.observe(document.querySelector('[aria-label="Canvas de diseño"]'), {
        childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['points','data-agent-scan','data-agent-outline']
      });
    })()`);
    for (let i = 0; i < 60; i++) {
      const n = [1,5,12][i%3];
      await session.rpc('getNodes', { agent, ids: ids.slice(0,n), depth: 1 });
      await until(() => page.evaluate<boolean>(`window.__samples.length === ${i+1}`), 1200, 5);
    }
    const samples = await page.evaluate<{n:number;ms:number;doneMs:number;id:string}[]>('window.__samples');
    assert.ok(samples.every(s=>Number.isFinite(s.ms) && s.ms >= s.doneMs));
    assert.equal(new Set(samples.map(r=>r.id)).size, 60);
    assert.equal(await page.evaluate('window.__lost'), 0);
    await page.evaluate('window.__watch.disconnect();window.__watch=null');
    console.log(JSON.stringify({ samples }));
    for (const n of [1,5,12]) {
      const ms = samples.filter(s => s.n === n).map(s => s.ms).sort((a,b)=>a-b);
      assert.equal(ms.length, 20);
      console.log(JSON.stringify({ n, dpr, p50:ms[9], p95:ms[18], worst:ms[19], ms }));
      assert.ok(n === 12 ? ms[18] < 100 : ms[18] <= 40);
    }
  }
  await marked('data-agent-frame', 0);
  const clean = await session.rpc('screenshot', { scale: 0.25 });
  assert.ok(typeof clean.data === 'string' && clean.data.length);
  await page.evaluate('window.__holdShot = true');
  const pending = session.rpc('screenshot', { agent, scale: 0.25 });
  const all = await marked('data-agent-scan', ids.length);
  const layout = await page.evaluate(`(() => {
    const overlay = document.querySelector('[data-team-presence]');
    const frames = [...document.querySelectorAll('[data-jav-world] [data-jav-id$="-title"]')].map(el=>el.getBoundingClientRect());
    const labels = [...overlay.querySelectorAll('[data-presence-label="outside"]')].map(el=>el.getBoundingClientRect());
    const intersects = (a,b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    return { labels: labels.length, titles: frames.length, pointer: getComputedStyle(overlay).pointerEvents,
      collision: labels.some((a,i)=>[...frames,...labels.slice(i+1)].some(b=>intersects(a,b))),
      exported: !!overlay.closest('[data-jav-world]'),
      thin: [...overlay.querySelectorAll('[data-agent-scan]')].every(p=>p.getAttribute('fill')==='none' && p.getAttribute('stroke-width')==='1'),
      animated: overlay.querySelectorAll('animate').length };
  })()`);
  assert.ok(layout.labels > 0);
  assert.equal(layout.titles, ids.length);
  assert.equal(layout.collision, false);
  assert.equal(layout.pointer, 'none');
  assert.equal(layout.exported, false);
  assert.equal(layout.thin, true);
  assert.equal(layout.animated, ids.length);
  await shot('reading');
  await motion('reduce');
  await until(() => page.evaluate<boolean>(`!document.querySelector('[data-team-presence] animate, [data-team-presence] animateTransform')`), 3000);
  await marked('data-agent-scan', ids.length);
  await shot('reading-reduced');
  await until(() => page.evaluate<boolean>('typeof window.__releaseShot === "function"'), 10000);
  await page.evaluate('window.__releaseShot()');
  const captured = await pending;
  assert.ok(captured.data === clean.data, 'la captura con presencia difiere del PNG limpio');
  await marked('data-agent-scan', 0);
  await shot('capture-page');
  await marked('data-agent-frame', 0);
  // Un mismo frame con varias capas modificadas recibe un único destello.
  await session.rpc('batch', { agent, ops: [
    { op:'update', id:'screen-b-body', props:{ fill:'#D7E3FF' } },
    { op:'update', id:'screen-b-title', props:{ text:'Resultado' } },
    ...Array.from({length:3}, (_,i)=>({op:'insert',parent:'screen-b',node:{id:'extra-'+i,type:'rect',width:12,height:8,fill:'#D7E3FF'}})),
  ] });
  await until(() => page.evaluate<boolean>(`document.querySelectorAll('.jav-flash').length === 1 && getComputedStyle(document.querySelector('.jav-flash')).animationName === 'none'`), 2000);
  await marked('data-agent-scan', 0);
  await shot('editing');
  await until(() => page.evaluate<boolean>(`!document.querySelector('.jav-flash')`), 4000);
  if (matrix) {
    const before = await page.evaluate<number>('window.__connections');
    await page.evaluate('window.__holdShot = true; delete window.__releaseShot');
    const interrupted = session.rpc('screenshot', { agent, scale: 0.25 }).then(() => false, () => true);
    await marked('data-agent-scan', ids.length);
    await page.evaluate('window.__holdShot = false; window.__editor.close()');
    await marked('data-agent-outline', 0);
    assert.ok(await interrupted, 'la captura interrumpida no debe completarse');
    await until(() => page.evaluate<boolean>(`window.__connections > ${before} && window.__editor.readyState === 1`), 8000);
    await session.rpc('getNodes', { agent, ids: ['screen-a'] });
    assert.deepEqual(await marked('data-agent-outline', 1), ['screen-a']);
    await marked('data-agent-scan', 0);
  }
  assert.deepEqual([...all].sort(), ids);
  assert.deepEqual(page.errors, []);
  console.log(JSON.stringify({ ok: true, scanned, layout, dpr, pageCapture: all }, null, 2));
} finally {
  await session.close();
}
