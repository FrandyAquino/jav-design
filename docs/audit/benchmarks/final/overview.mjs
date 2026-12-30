/* global DOMMatrix, FontFace, Image, PerformanceObserver, WebSocket, WheelEvent, crypto, document, getComputedStyle, localStorage, requestAnimationFrame, window */
// S16. Dos contextos del mismo motor y build, con y sin detalle compacto. Sin servidores de fuentes.
import assert from 'node:assert/strict';
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { blankDocument } from '../../../../src/core/library/starter.ts';

const rows = Array.from({ length: 12 }, (_, i) => 'Código ' + i + ' · Edición y control 0192837465');
const scaleRows = Array.from({ length: 9 }, (_, i) => 'Fila ' + i);
const zoom = 0.05;
const node = id => '[data-jav-world] [data-jav-id="' + id + '"]';

export function fixture() {
  const doc = blankDocument('Paridad S16');
  const frame = (id, x, extra = {}) => ({
    type: 'frame', id, x, y: 0, width: 800, height: 480, fill: '#ffffff', clip: true,
    children: Array.from({ length: 8 }, (_, i) => ({
      type: 'rect', id: id + i, x: 40 + i % 4 * 220, y: 40 + Math.floor(i / 4) * 240,
      width: 180, height: 160, fill: '#2458b9',
    })),
    ...extra,
  });
  const scroll = frame('scroll', 3600);
  delete scroll.clip;
  scroll.overflow = 'scroll-y';
  scroll.children.forEach((item, i) => { item.x = 120; item.y = i * 200; });
  doc.pages[0].children = [
    frame('rows', 0, { children: rows.map((text, i) => ({
      type: 'text', id: 'row' + i, x: 20, y: 10 + i * 40, fontSize: 16, lineHeight: 1.25,
      text, color: '#141420', fontFamily: 'S16 Local',
    })) }),
    frame('rect', 1800), scroll, frame('rot', 5400, { rotation: 27 }),
    // Misma geometría y tipografía que una tarjeta de scale.mjs.
    frame('scale', 7200, { width: 240, height: 200, fill: '#f0f0f0',
      children: scaleRows.map((text, i) => ({
        type: 'text', id: 't0-' + i, x: 8, y: 4 + i * 20, text, fontSize: 14, color: '#123456',
      })) }),
    { type: 'path', id: 'line', x: 0, y: 1800, width: 1600, height: 4,
      viewBox: [0, 0, 1600, 4], stroke: { color: '#111111', width: 1 },
      paths: [{ points: [{ x: 0, y: 2 }, { x: 1600, y: 2 }] }] },
    frame('remote', 90000),
  ];
  return doc;
}

// Los rangos de glifos se pueden contrastar incluso cuando solo existe una caja para las doce líneas.
function measureRows(root) {
  const group = root.querySelector('[data-jav-overview="text"]');
  const origin = root.getBoundingClientRect();
  const labels = group ? group.textContent.split('\n') : [...root.children].map(el => el.textContent);
  let start = 0;
  const boxes = labels.map((label, i) => {
    const text = (group ?? root.children[i]).firstChild;
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, start + label.length);
    const r = range.getBoundingClientRect();
    if (group) start += label.length + 1;
    return [r.x - origin.x, r.y - origin.y, r.width, r.height];
  });
  return { compact: !!group, labels, boxes };
}

export async function pixels(data) {
  const img = new Image();
  img.src = 'data:image/png;base64,' + data;
  await img.decode();
  const canvas = document.createElement('canvas');
  const width = canvas.width = img.naturalWidth;
  const height = canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const hash = await crypto.subtle.digest('SHA-256', rgba);
  let ink = 0;
  for (let i = 0; i < rgba.length; i += 4) if (rgba[i + 3] && rgba[i] < 240) ink++;
  return { width, height, ink, sha256: Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('') };
}

async function probe({ base, makePage, report, rpc, out }, enabled, font) {
  const p = await makePage(base);
  const label = (enabled ? 'on' : 'off') + '-' + report.dpr;
  const sample = { enabled, hits: {}, captures: {} };
  report.samples.push(sample);
  try {
    await p.addInitScript(({ enabled, zoom }) => {
      localStorage.setItem('jav.overviewDetail', enabled ? 'on' : 'off');
      localStorage.setItem('jav.camera.qa.page-1', JSON.stringify({ zoom, x: 160, y: 220 }));
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function(data) {
        if (typeof data === 'string') {
          const msg = JSON.parse(data);
          if (msg.type === 'selection') window.s16Selected = msg.ids;
        }
        return send.call(this, data);
      };
    }, { enabled, zoom });
    await p.goto(base + '/?view=editor');
    const box = id => p.locator(node(id)).boundingBox();
    const frames = () => p.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))));
    await p.waitForSelector(node('rows'));
    await p.evaluate(() => document.fonts.ready.then(() => true));
    await frames();
    await p.waitForSelector(node('remote'), { state: 'detached' });
    // La captura de píxeles compara el texto ya visible, fuera de la transición de entrada del mundo.
    // Los bancos de apertura y primer gesto conservan sus propios relojes y no pasan por esta espera.
    await p.waitForFunction(() => {
      const world = document.querySelector('[data-jav-world]');
      return world && getComputedStyle(world).opacity === '1';
    });
    sample.entries = await p.evaluate(() => PerformanceObserver.supportedEntryTypes);
    const camera = () => p.locator('[data-jav-world]').evaluate(el => el.style.transform);
    sample.camera = await camera();
    sample.zoom = await p.evaluate(transform => new DOMMatrix(transform).a, sample.camera);
    sample.compact = await p.locator('[data-jav-world] [data-jav-overview]').evaluateAll(
      els => els.map(el => el.parentElement.dataset.javId));
    const snapshot = async (stage, id = 'rows') => {
      const clip = await box(id);
      const image = await p.screenshot({ clip, path: join(out, 'overview-' + stage + '-' + label + '.png') });
      return { ...await p.locator(node(id)).evaluate(measureRows), image: await p.evaluate(pixels, image.toString('base64')) };
    };
    sample.before = await snapshot('fallback');
    sample.font = await p.evaluate(async file => {
      const face = new FontFace('S16 Local', 'url(/assets/' + file + ')');
      document.fonts.add(face);
      await face.load();
      await document.fonts.ready;
      return face.status;
    }, font);
    await frames();
    sample.after = await snapshot('loaded');
    sample.scale = await snapshot('scale', 'scale');
    const rect = await box('rect');
    sample.clip = await p.evaluate(({ x, y, width }) => {
      const inside = dx => document.elementsFromPoint(x + width + dx, y + 6)
        .some(el => el.closest('[data-jav-id="rect"]'));
      return { inside: inside(-2), outside: inside(2) };
    }, rect);
    const cropped = await p.screenshot({ clip: { ...rect, width: rect.width + 5 },
      path: join(out, 'overview-clip-' + label + '.png') });
    sample.clip.image = await p.evaluate(pixels, cropped.toString('base64'));
    const click = async (id, x, y) => {
      await p.evaluate(() => { window.s16Selected = null; });
      await p.mouse.click(x, y);
      await p.waitForFunction(() => window.s16Selected !== null, null, { timeout: 1200 });
      sample.hits[id] = await p.evaluate(() => window.s16Selected);
    };
    const row = await box('rows');
    await click('row4', row.x + 5, row.y + 9);
    await p.mouse.dblclick(row.x + 5, row.y + 9);
    await frames();
    sample.editable = await p.evaluate(() => document.activeElement.isContentEditable && document.activeElement.dataset.javId);
    await p.keyboard.press('Escape');
    await click('rect3', rect.x + rect.width - 2, rect.y + 6);
    const rot = await box('rot5');
    await click('rot5', rot.x + rot.width / 2, rot.y + rot.height / 2);
    const line = await box('line');
    await click('line', line.x + line.width / 2, line.y + 3);
    // Un evento sintético sobre el destino real permite fijar exactamente el delta y el modificador.
    sample.scroll = await p.locator(node('scroll')).evaluate(el => {
      const { x, y } = el.getBoundingClientRect();
      const clientX = x + 10, clientY = y + 5;
      const target = () => document.elementFromPoint(clientX, clientY);
      const before = target().dataset.javId;
      target().dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, altKey: true, deltaY: 10, clientX, clientY }));
      return { before, top: el.scrollTop, after: target().dataset.javId };
    });
    sample.cameraAfter = await camera();
    await p.mouse.move(5, 5);
    await p.keyboard.press('Escape');
    await frames();
    for (const id of ['rows', 'rect', 'remote7']) {
      if (id === 'remote7') sample.remoteMounted = await p.locator(node('remote')).count();
      const { data } = await rpc('screenshot', { id, scale: 1 });
      sample.captures[id] = await p.evaluate(pixels, data);
      await writeFile(join(out, 'overview-' + id + '-' + label + '.png'), Buffer.from(data, 'base64'));
    }
  } finally {
    await p.close();
  }
}

export async function run(context) {
  const { page, report, save, serve } = context;
  await page.close();
  report.font = (await readdir('dist/assets')).find(name => /^inter-tight-latin-wght-normal-[\w-]+\.woff2$/.test(name));
  assert.ok(report.font, 'Falta el recurso local Inter Tight');
  report.samples = [];
  for (const enabled of [false, true]) {
    // Una captura reciente fija la raíz lejana por presencia. Un servidor nuevo evita contaminar el otro modo.
    const scope = enabled ? { ...context, ...await serve(fixture()) } : context;
    await probe(scope, enabled, report.font);
    await save();
  }
  const [off, on] = report.samples;
  report.visual = {};
  for (const stage of ['before', 'after', 'scale']) {
    const base = off[stage].boxes.flat();
    const test = on[stage].boxes.flat();
    report.visual[stage] = {
      maxDeltaCssPx: Math.max(...base.map((v, i) => Math.abs(v - test[i]))),
      samePixels: off[stage].image.sha256 === on[stage].image.sha256,
    };
  }
  for (const s of report.samples) {
    assert.ok(Math.abs(s.zoom - zoom) < 0.00001);
    assert.deepEqual(s.compact, s.enabled ? ['rows', 'rect', 'scale'] : []);
    assert.equal(s.remoteMounted, 0);
    assert.equal(s.font, 'loaded');
    assert.notDeepEqual(s.before.boxes.map(b => b[2]), s.after.boxes.map(b => b[2]));
    for (const stage of [s.before, s.after, s.scale]) {
      assert.equal(stage.compact, s.enabled);
      assert.deepEqual(stage.labels, stage === s.scale ? scaleRows : rows);
      assert.ok(stage.image.ink > 0);
    }
    assert.ok(s.clip.inside && !s.clip.outside);
    for (const id of ['row4', 'rect3', 'rot5', 'line']) assert.deepEqual(s.hits[id], [id]);
    assert.equal(s.editable, 'row4');
    assert.deepEqual(s.scroll, { before: 'scroll0', top: 200, after: 'scroll1' });
    assert.equal(s.camera, s.cameraAfter);
    for (const [id, capture] of Object.entries(s.captures)) {
      assert.deepEqual([capture.width, capture.height], id === 'remote7' ? [180, 160] : [800, 480]);
      assert.ok(capture.ink > 0);
    }
  }
  assert.deepEqual(off.captures, on.captures);
  assert.deepEqual(off.clip.image, on.clip.image);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.blocked, []);
  return { interactionAndCaptureParity: true,
    overviewTextPixelsEqual: Object.values(report.visual).every(v => v.samePixels) };
}
