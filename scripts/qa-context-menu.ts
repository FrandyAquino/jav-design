/**
 * npx vite build && npx tsx scripts/qa-context-menu.ts
 *
 * Menú contextual con submenús: abre el menú sobre un frame con clic derecho real, comprueba que las familias
 * van en submenús, abre «Orden» con hover, ejecuta «Enviar al fondo» desde el submenú y recorre otro submenú con
 * el teclado (→ abre, ← vuelve, Esc cierra solo el submenú). Capturas en `.factory/shots/context-menu-*.png`.
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { blankDocument } from '../src/core/library/starter.ts';
import { ROOT, sleep, startSession, until } from './benchmark/harness.ts';

const doc = blankDocument('Menú contextual');
const box = (id: string, x: number, fill: string) => ({ id, type: 'frame' as const, name: id, x, y: 120, width: 300, height: 260, fill, radius: 12, children: [] });
doc.pages[0]!.children = [box('back-frame', 160, '#FFFFFF'), box('front-frame', 520, '#F2F2F7')];

const out = join(ROOT, '.factory', 'shots');
await mkdir(out, { recursive: true });
const session = await startSession({ docs: { qa: doc }, width: 1440, height: 900 });
try {
  const { page } = session;
  await session.open();
  await sleep(500);
  const shot = async (name: string) => {
    const { data } = await page.send('Page.captureScreenshot', { format: 'png' }) as { data: string };
    await writeFile(join(out, `context-menu-${name}.png`), Buffer.from(data, 'base64'));
  };
  const mouse = (type: string, x: number, y: number, extra: Record<string, unknown> = {}) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'none', ...extra });
  const key = (k: string, code = k) => page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: ({ ArrowDown: 40, ArrowUp: 38, ArrowRight: 39, ArrowLeft: 37, Escape: 27, Enter: 13 } as Record<string, number>)[k] ?? 0 })
    .then(() => page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code }));
  const rect = (sel: string) => page.evaluate<{ x: number; y: number } | null>(`(() => { const r = document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect(); return r && r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`);

  // Clic derecho real sobre el frame de la derecha.
  const target = (await rect('[data-jav-id="front-frame"]'))!;
  await mouse('mousePressed', target.x, target.y, { button: 'left', clickCount: 1, buttons: 1 });
  await mouse('mouseReleased', target.x, target.y, { button: 'left', clickCount: 1 });
  await mouse('mousePressed', target.x, target.y, { button: 'right', clickCount: 1, buttons: 2 });
  await mouse('mouseReleased', target.x, target.y, { button: 'right', clickCount: 1 });
  await until(() => page.evaluate<boolean>(`!!document.querySelector('[role="menu"][aria-label="Acciones de la selección"]')`), 5000);
  await sleep(250);
  const top = await page.evaluate<string[]>(`[...document.querySelectorAll('[role="menu"][aria-label="Acciones de la selección"] > div:not([data-submenu-panel]) > [role="group"] > [role="menuitem"]')].map(b => b.textContent.trim())`);
  for (const sub of ['Seleccionar', 'Agrupar y envolver', 'Voltear', 'Orden', 'Copiar y exportar', 'Agente']) assert.ok(top.includes(sub), `falta el submenú ${sub}: ${top.join(' | ')}`);
  assert.ok(!top.some(t => t.startsWith('Traer al frente')), `las opciones de orden deben ir dentro del submenú: ${top.join(' | ')}`);
  await shot('main');

  // Hover sobre «Orden» abre su submenú; clic en «Enviar al fondo» ejecuta la acción.
  const order = (await rect('[data-submenu="order"]'))!;
  await mouse('mouseMoved', order.x, order.y);
  await until(() => page.evaluate<boolean>(`!document.querySelector('[data-submenu-panel="order"]').hidden`), 3000);
  await sleep(150);
  await shot('order');
  const back = (await page.evaluate<{ x: number; y: number }>(`(() => { const b = [...document.querySelectorAll('[data-submenu-panel="order"] [role="menuitem"]')].find(m => m.textContent.startsWith('Enviar al fondo')).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`));
  await mouse('mouseMoved', order.x + 120, order.y);
  await mouse('mouseMoved', back.x, back.y);
  await mouse('mousePressed', back.x, back.y, { button: 'left', clickCount: 1, buttons: 1 });
  await mouse('mouseReleased', back.x, back.y, { button: 'left', clickCount: 1 });
  await until(() => page.evaluate<boolean>(`!document.querySelector('[role="menu"][aria-label="Acciones de la selección"]')`), 3000);
  const roots = await until(async () => {
    const state = await session.rpc('getState', {}) as { pages?: { roots?: { id: string }[] }[] } & Record<string, unknown>;
    const ids = JSON.stringify(state).match(/"(back-frame|front-frame)"/g) ?? [];
    return ids[0] === '"front-frame"' ? ids : null;
  }, 5000);
  assert.equal(roots[0], '"front-frame"', 'Enviar al fondo desde el submenú debe mover el frame al fondo');

  // Teclado: ⇧F10 abre con foco en la primera opción; → abre un submenú y ← vuelve a su opción.
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'F10', code: 'F10', windowsVirtualKeyCode: 121, modifiers: 8 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'F10', code: 'F10', modifiers: 8 });
  await until(() => page.evaluate<boolean>(`!!document.querySelector('[role="menu"][aria-label="Acciones de la selección"]')`), 5000);
  const focusOn = () => page.evaluate<string>(`document.activeElement?.textContent?.trim() ?? ''`);
  for (let i = 0; i < 12 && (await focusOn()) !== 'Voltear'; i++) await key('ArrowDown');
  assert.equal(await focusOn(), 'Voltear');
  await key('ArrowRight');
  await until(() => page.evaluate<boolean>(`document.activeElement?.closest('[data-submenu-panel="flip"]') !== null`), 3000);
  assert.match(await focusOn(), /^Voltear en horizontal/);
  await shot('keyboard');
  await key('ArrowLeft');
  assert.equal(await focusOn(), 'Voltear');
  await key('ArrowRight');
  await key('Escape');
  assert.equal(await focusOn(), 'Voltear', 'Esc con un submenú abierto solo lo cierra');
  assert.ok(await page.evaluate<boolean>(`!!document.querySelector('[role="menu"][aria-label="Acciones de la selección"]')`));
  await key('Escape');
  await until(() => page.evaluate<boolean>(`!document.querySelector('[role="menu"][aria-label="Acciones de la selección"]')`), 3000);
  assert.deepEqual(page.errors, []);
  console.log(JSON.stringify({ ok: true, topLevel: top.length, top }, null, 2));
} finally {
  await session.close();
}
