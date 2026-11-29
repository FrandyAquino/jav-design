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
  await session.open();
  await sleep(600);
  const agent = 'Nova · Diseñador';
  const shot = async (name: string) => {
    const { data } = await page.send('Page.captureScreenshot', { format: 'png' }) as { data: string };
    await writeFile(join(out, `agent-scan-${name}.png`), Buffer.from(data, 'base64'));
  };
  await session.rpc('getNodes', { agent, ids: ['screen-a-title', 'screen-b-body'] });
  const scanned = await until(() => page.evaluate<string[] | null>(`(() => { const ids = [...document.querySelectorAll('[data-agent-scan]')].map(e => e.getAttribute('data-agent-scan')); return ids.length >= 2 ? ids : null; })()`), 10_000);
  assert.deepEqual([...scanned].sort(), ['screen-a', 'screen-b'], 'un escaneo por frame leído, no en el que no mira');
  const bandAt = () => page.evaluate<number>(`(() => { const g = document.querySelector('[data-agent-scan] g[clip-path] > g'); return g ? g.getBoundingClientRect().top : NaN; })()`);
  const first = await bandAt();
  await shot('reading-1');
  await sleep(700);
  const second = await bandAt();
  await shot('reading-2');
  assert.ok(Number.isFinite(first) && Number.isFinite(second) && first !== second, `la banda debe moverse (${first} → ${second})`);
  // La ola tarda ~3,2 s en bajar y otro tanto en subir: capturas a lo largo del recorrido.
  for (const at of [1, 2, 3]) {
    await sleep(800);
    await shot(`reading-wave-${at}`);
  }
  // Editar sustituye la lectura: queda la marca normal del frame, sin escaneo.
  await session.rpc('batch', { agent, ops: [{ op: 'update', id: 'screen-b-body', props: { fill: '#D7E3FF' } }] });
  await until(() => page.evaluate<boolean>(`document.querySelectorAll('[data-agent-scan]').length === 0`), 10_000);
  await shot('editing');
  // Captura de página sin id: escanea todas las raíces visibles.
  await session.rpc('screenshot', { agent, scale: 0.25 }).catch(() => undefined);
  const all = await until(() => page.evaluate<number | null>(`(() => { const n = document.querySelectorAll('[data-agent-scan]').length; return n >= 3 ? n : null; })()`), 15_000);
  await shot('capture-page');
  assert.equal(all, 3);
  assert.deepEqual(page.errors, []);
  console.log(JSON.stringify({ ok: true, scanned, bandMoved: [first, second], pageCapture: all }, null, 2));
} finally {
  await session.close();
}
