/**
 * npx vite build && npx tsx scripts/qa-agent-scan.ts
 *
 * Un agente que lee frames (jav_get_nodes, jav_screenshot) los muestra escaneándose en el editor: sombreado de su
 * color y una ola lenta que los recorre. Abre un documento sintético con servidor y Chrome aislados, simula la
 * lectura por RPC firmada como agente, comprueba un escaneo por frame, que la banda se mueve y que editar lo
 * sustituye por la marca normal. Capturas en `.factory/shots/agent-scan-*.png`.
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { blankDocument } from '../src/core/library/starter.ts';
import { ROOT, sleep, startSession, until } from './benchmark/harness.ts';

const doc = blankDocument('Escaneo de agentes');
const card = (id: string, x: number, fill: string) => ({
  id, type: 'frame' as const, name: id, x, y: 80, width: 360, height: 420, fill, radius: 16, layout: 'vertical' as const, padding: 24, gap: 12,
  children: [
    { id: `${id}-title`, type: 'text' as const, text: 'Pantalla', fontSize: 28, fontWeight: 600 },
    { id: `${id}-body`, type: 'rect' as const, width: 312, height: 220, fill: '#E9E9EF', radius: 12 },
  ],
});
doc.pages[0]!.children = [card('screen-a', 80, '#FFFFFF'), card('screen-b', 520, '#FFFFFF'), card('screen-c', 960, '#FFFFFF')];

const out = join(ROOT, '.factory', 'shots');
await mkdir(out, { recursive: true });
const session = await startSession({ docs: { qa: doc }, width: 1440, height: 900 });
try {
  const { page } = session;
  // Retener solo el resultado de la captura real para observar la lectura mientras siga pendiente.
  await session.open(`window.__holdShot = false;
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function(data) {
      if (window.__holdShot && typeof data === 'string' && JSON.parse(data).type === 'result') {
        window.__releaseShot = () => { window.__holdShot = false; send.call(this, data); };
        return;
      }
      return send.call(this, data);
    }`);
  await sleep(600);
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
  await page.evaluate('window.__holdShot = true');
  const pending = session.rpc('screenshot', { agent, scale: 0.25 });
  const all = await marked('data-agent-scan', 3);
  const bandAt = () => page.evaluate<number>(`(() => { const g = document.querySelector('[data-agent-scan] g[clip-path] > g'); return g ? g.getBoundingClientRect().top : NaN; })()`);
  const first = await bandAt();
  await shot('reading-1');
  await sleep(700);
  const second = await bandAt();
  await shot('reading-2');
  assert.ok(Number.isFinite(first) && Number.isFinite(second) && first !== second, `la banda debe moverse (${first} → ${second})`);
  await until(() => page.evaluate<boolean>('typeof window.__releaseShot === "function"'), 10000);
  await page.evaluate('window.__releaseShot()');
  await pending;
  await marked('data-agent-scan', 0);
  await shot('capture-page');
  // Editar sustituye la lectura: queda la marca normal del frame, sin escaneo.
  await session.rpc('batch', { agent, ops: [{ op: 'update', id: 'screen-b-body', props: { fill: '#D7E3FF' } }] });
  await until(() => page.evaluate<boolean>(`document.querySelectorAll('[data-agent-scan]').length === 0`), 10_000);
  await shot('editing');
  assert.deepEqual([...all].sort(), ['screen-a', 'screen-b', 'screen-c']);
  assert.deepEqual(page.errors, []);
  console.log(JSON.stringify({ ok: true, scanned, bandMoved: [first, second], pageCapture: all }, null, 2));
} finally {
  await session.close();
}
