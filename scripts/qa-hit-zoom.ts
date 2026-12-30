/**
 * npx tsx scripts/qa-hit-zoom.ts [--dist ruta/dist]
 *
 * El trazo invisible del hit-test de un vector mide al menos 8 px de pantalla (o su borde, si es mayor) a cualquier
 * zoom (spec 020 · D12), ahora que `--jav-zoom` no se hereda desde el mundo y va por escalones redondeados hacia abajo
 * (`features/canvas/hitZoom.ts`): entre 8 px y 8 px × escalón. Abre un documento sintético con servidor y Chrome
 * aislados, cambia el zoom con ctrl+rueda y comprueba el ancho calculado y que un clic a 3 px de pantalla del trazo
 * selecciona el vector aunque el trazo esté oculto (`visibility: hidden`).
 */
import assert from 'node:assert/strict';
import { blankDocument } from '../src/core/library/starter.ts';
import { HIT_ZOOM_STEPS_PER_OCTAVE } from '../src/editor/features/canvas/hitZoom.ts';
import { sleep, startSession, until } from './benchmark/harness.ts';

const doc = blankDocument('Hit-test de vectores');
doc.pages[0]!.children = [
  { id: 'line', type: 'path', x: 0, y: 0, width: 400, height: 4, viewBox: [0, 0, 400, 4], stroke: { color: '#111111', width: 1 },
    paths: [{ points: [{ x: 0, y: 2 }, { x: 400, y: 2 }] }] },
];
const distAt = process.argv.indexOf('--dist');
const session = await startSession({ docs: { qa: doc }, ...(distAt > 0 ? { distDir: process.argv[distAt + 1] } : {}) });
try {
  const { page } = session;
  await session.open();
  await sleep(800);
  const vp = await page.evaluate<{ x: number; y: number; w: number; h: number }>(`(()=>{const r=document.querySelector('[data-jav-world]').parentElement.getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height}})()`);
  const mouse = (type: string, x: number, y: number, extra: Record<string, unknown> = {}) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'none', ...extra });
  const zoom = () => page.evaluate<number>(`new DOMMatrix(document.querySelector('[data-jav-world]').style.transform).a`);
  const stepFactor = 2 ** (1 / HIT_ZOOM_STEPS_PER_OCTAVE);
  const checked: { zoom: number; width: number; min: number; max: number }[] = [];
  for (const direction of [1, -1]) {
    for (let step = 0; step < 6; step++) {
      for (let i = 0; i < 4; i++) await mouse('mouseWheel', vp.x + vp.w / 2, vp.y + vp.h / 2, { deltaX: 0, deltaY: 60 * direction, modifiers: 2 });
      await sleep(250);
      const z = await zoom();
      const width = await page.evaluate<number>(`parseFloat(getComputedStyle(document.querySelector('[data-jav-world] [data-jav-hit]')).strokeWidth)`);
      // Nunca menos de 8 px de pantalla; como mucho 8 px × escalón (o el borde de 1 px).
      const min = Math.max(1, 8 / z);
      const max = Math.max(1, (8 * stepFactor) / z);
      assert.ok(width >= min * 0.999 && width <= max * 1.001, `zoom ${z}: trazo ${width}, esperado entre ${min} y ${max}`);
      checked.push({ zoom: Math.round(z * 1000) / 1000, width: Math.round(width * 100) / 100, min: Math.round(min * 100) / 100, max: Math.round(max * 100) / 100 });
    }
  }
  assert.ok(checked.some((c) => c.zoom < 0.5) && checked.some((c) => c.zoom > 2), 'debe recorrer zooms bajos y altos');
  // El trazo no se pinta (`visibility: hidden`), pero `pointer-events: stroke` lo sigue haciendo clicable.
  assert.equal(await page.evaluate<string>(`getComputedStyle(document.querySelector('[data-jav-world] [data-jav-hit]')).visibility`), 'hidden');
  // Clic a 3 px de pantalla del trazo: dentro de los 8 px del hit-test, el vector queda seleccionado.
  const at = await page.evaluate<{ x: number; y: number }>(`(()=>{const r=document.querySelector('[data-jav-world] [data-jav-hit]').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2+3}})()`);
  await mouse('mousePressed', at.x, at.y, { button: 'left', clickCount: 1, buttons: 1 });
  await mouse('mouseReleased', at.x, at.y, { button: 'left', clickCount: 1 });
  await until(() => page.evaluate<number>(`document.querySelectorAll('[data-jav-handle]').length`), 5000);
  assert.deepEqual(page.errors, []);
  console.log(JSON.stringify({ ok: true, checked }, null, 2));
} finally {
  await session.close();
}
