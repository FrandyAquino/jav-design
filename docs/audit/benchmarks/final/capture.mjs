/* global AbortSignal, FileReader, Image, crypto, document, requestAnimationFrame, window */
/** S09. Solo con el editor compilado en loopback, perfil desechable y JAV_SPAWN=0. */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checkCaptureTitle } from './captureCheck.mjs';

// Cinco raíces con 525 descendientes. Solo cambia el texto de la primera cabecera.
export function fixture() {
  const date = '2026-12-24T00:00:00.000Z';
  const children = Array.from({ length: 5 }, (_, i) => {
    const id = 'f' + i;
    return {
      type: 'frame', id, name: 'Tarjeta ' + i, x: 140 * i, y: 0, width: 128, height: 464, fill: '#ffffff',
      children: [
        { type: 'text', id: id + 't', x: 8, y: 6, width: 112, height: 24, text: 'Panel ' + i,
          fontFamily: 'Arial', fontSize: 16, color: '#111111' },
        ...Array.from({ length: 13 }, (_, j) => {
          const row = id + 'r' + j;
          const y = 36 + 32 * j;
          return [
            { type: 'text', id: row, x: 8, y, width: 112, height: 16, text: 'Dato ' + (i * 13 + j),
              fontFamily: 'Arial', fontSize: 12, color: '#222222' },
            ...Array.from({ length: 7 }, (_, k) => ({
              type: 'rect', id: row + 'b' + k, x: 8 + k * 16, y: y + 18, width: 14, height: 7,
              fill: k <= (i + j) % 7 ? '#2577bb' : '#c4d4e1',
            })),
          ];
        }).flat(),
      ],
    };
  });
  return {
    format: 'jav', version: 2, name: 'QA S09', variables: {},
    pages: [{ id: 'page-1', name: 'Página 1', children }],
    meta: { createdWith: 'Jav Design', createdAt: date, updatedAt: date },
  };
}

// La disponibilidad y el acuse solo existen en esta pestaña. No se transmite agent:send.
const init = `(() => {
  localStorage.setItem('jav.camera.qa.page-1', JSON.stringify({ x: 30, y: 30, zoom: 1 }));
  localStorage.setItem('jav.agent.prefs', JSON.stringify({ provider: 'codex', review: 0, notify: false,
    role: 'designer', withSelection: true, captureSelection: true }));
  localStorage.removeItem('jav.captureFast');
  const qa = window.s09 = { nativeDpr: devicePixelRatio, uploads: 0, intercepted: 0, errors: [] };
  const Native = window.WebSocket;
  window.WebSocket = class extends Native {
    constructor(...args) {
      super(...args);
      this.addEventListener('message', event => {
        if (!event.isTrusted) return;
        const msg = JSON.parse(event.data);
        if (!['agents', 'agent:providers'].includes(msg.type)) return;
        event.stopImmediatePropagation();
        msg.providers = msg.providers.map(p => ({ ...p, available: p.id === 'codex' }));
        this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(msg) }));
      });
    }
    send(data) {
      const m = JSON.parse(data);
      if (m.type === 'agent:send') {
        const s = qa.sample;
        qa.intercepted++;
        if (!s || s.ref || m.provider !== 'codex' || m.review !== 0 || !m.withSelection || m.prompt !== s.prompt) {
          qa.errors.push('Envío imprevisto');
          return;
        }
        Object.assign(s, { ref: m.ref, sendMs: performance.now() - s.start,
          attachments: m.attachments?.length ?? 0, id: m.attachments?.[0]?.id, source: m.attachments?.[0]?.source });
        setTimeout(() => this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({
          type: 'agent:queued', ref: m.ref, threadId: 's09', queueId: m.ref
        }) })), 0);
        return;
      }
      if (m.type === 'agent:launch' || (m.type === 'team:request' && m.action !== 'status')) {
        qa.errors.push('Lanzamiento prohibido');
        return;
      }
      return super.send(data);
    }
  };
  const fetchLocal = window.fetch.bind(window);
  window.fetch = (url, options) => {
    if (String(url).startsWith('/api/attachments?') && options?.method === 'POST') qa.uploads++;
    return fetchLocal(url, options);
  };
  const encode = HTMLCanvasElement.prototype.toBlob;
  HTMLCanvasElement.prototype.toBlob = function(callback, type, ...args) {
    const s = qa.sample;
    if (!s || s.ref || type !== 'image/png' || this.width !== 720 * s.scale) return encode.call(this, callback, type, ...args);
    const start = performance.now();
    const result = encode.call(this, blob => {
      s.toBlobMs.push(performance.now() - start);
      callback(blob);
    }, type, ...args);
    if (s.mode === 'cancel') document.querySelector('[data-layer-id][aria-selected="true"]').click();
    return result;
  };
})()`;

// Se decodifica lo que guardó el servidor local. Las lecturas y los hashes quedan fuera de la latencia.
async function pixels({ id, scale, mode, save }) {
  const res = await fetch('/api/attachments/' + encodeURIComponent(id) + '.png', { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error('No se recuperó el PNG de selección, HTTP ' + res.status);
  const blob = await res.blob();
  const img = new Image();
  img.src = URL.createObjectURL(blob);
  try {
    await img.decode();
    const width = img.naturalWidth, height = img.naturalHeight;
    if (blob.type !== 'image/png' || width !== 720 * scale || height !== 496 * scale)
      throw new Error('PNG inválido ' + blob.type + ' ' + width + '×' + height + ' a ' + scale + '×');
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const rgba = ctx.getImageData(0, 0, width, height).data;
    const title = ctx.getImageData(16 * scale, 16 * scale, 128 * scale, 32 * scale).data;
    const ink = [];
    for (let root = 0; root < 5; root++) {
      const bytes = ctx.getImageData((16 + 140 * root) * scale, 16 * scale, 128 * scale, 32 * scale).data;
      let dark = 0;
      for (let p = 0; p < bytes.length; p += 4) if (bytes[p] < 100 && bytes[p + 3] > 240) dark++;
      ink.push(dark);
    }
    canvas.width = canvas.height = 0;
    const hash = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
      b => b.toString(16).padStart(2, '0')).join('');
    const result = { width, height, bytes: blob.size, ink, png: await hash(await blob.arrayBuffer()),
      rgba: await hash(rgba), title: await hash(title) };
    if (mode === 'cold' && save) window.s09.reference = rgba;
    if (mode === 'canonical') {
      const fast = window.s09.reference;
      let changed = 0, sum = 0, max = 0;
      for (let i = 0; i < rgba.length; i++) {
        const delta = Math.abs(rgba[i] - fast[i]);
        if (delta) changed++;
        sum += delta;
        max = Math.max(max, delta);
      }
      result.diff = { changedChannels: changed, max, mean: sum / rgba.length };
    }
    if (save) {
      const reader = new FileReader();
      result.data = await new Promise((resolve, reject) => {
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
    }
    return result;
  } finally {
    URL.revokeObjectURL(img.src);
  }
}

function stats(samples) {
  const values = [...samples].sort((a, b) => a - b);
  const n = values.length;
  assert.ok(n && values.every(Number.isFinite), 'Faltan mediciones de S09');
  return { n, median: (values[Math.floor((n - 1) / 2)] + values[Math.floor(n / 2)]) / 2,
    ...(n >= 20 && { p95: values[Math.ceil(n * .95) - 1] }), max: values.at(-1) };
}

export async function run({ page, rpc, base, out, open, variant = 'candidate', report }) {
  assert.ok(['candidate', 'base'].includes(variant));
  assert.match(base, /^http:\/\/(127\.0\.0\.1|localhost):\d+$/);
  const timeout = 8000;
  await open(init);
  assert.equal(new URL(page.url()).origin, base);
  const nativeDpr = await page.evaluate(() => window.s09.nativeDpr);
  const checkDom = process.argv.includes('--dom');
  if (checkDom) assert.ok([1, 2].includes(nativeDpr), 'El control DOM de S09 necesita DPR 1 o 2');
  await page.locator('[aria-label="Canvas de diseño"]').press('Control+a', { timeout });
  await page.getByRole('tab', { name: 'Agente', exact: true }).click({ timeout });
  const composer = page.locator('textarea[aria-label="Mensaje para el agente"]');
  await composer.waitFor({ timeout });
  await page.locator('[aria-label="Se adjuntará una captura de la selección"]').first().waitFor({ timeout });
  const state = await rpc('getState', { detail: 'concise' });
  assert.equal(state.document.id, 'qa');
  assert.deepEqual([...state.selection].sort(), ['f0', 'f1', 'f2', 'f3', 'f4']);
  const change = async (index, scale) => {
    const text = 'QA ' + String(index).padStart(3, '0');
    await rpc('batch', { docId: 'qa', agent: 'S09', ops: [{ op: 'update', id: 'f0t', props: { text } }] });
    await page.waitForFunction(text => document.querySelector('[data-jav-world] [data-jav-id="f0t"]')?.textContent === text,
      text, { timeout });
    await page.evaluate(scale => { Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: scale }); }, scale);
    await page.waitForFunction(() => document.fonts.status === 'loaded', null, { timeout });
  };
  const warmups = [], pairs = [], canonical = [], off = [];
  // El ejecutor guarda el estado parcial al fallar incluso si el último PNG nunca llegó.
  if (report) report.partial = { variant, nativeDpr, warmups, pairs, canonical, off };
  const send = async (mode, scale, save = false) => {
    if (report) report.partial.stage = { mode, scale, completedPairs: pairs.length };
    const prompt = 'Prueba S09 ' + mode;
    await composer.fill(prompt, { timeout });
    await page.waitForFunction(() => document.querySelector('button[aria-label="Enviar"]:enabled'), null, { timeout });
    await page.evaluate(({ mode, scale, prompt }) => {
      const qa = window.s09;
      const s = qa.sample = { mode, scale, prompt, uploads: qa.uploads, toBlobMs: [], feedbackMs: null,
        previous: window.javSendDiagnostics.snapshot().at(-1)?.ref };
      const feedback = () => {
        if (qa.sample !== s || s.ref) return;
        if (document.querySelector('.jav-composer-dock button[aria-busy="true"]')) s.feedbackMs = performance.now() - s.start;
        else if (performance.now() - s.start < 4000) requestAnimationFrame(feedback);
      };
      const button = document.querySelector('button[aria-label="Enviar"]:enabled');
      s.start = performance.now();
      requestAnimationFrame(feedback);
      button.click();
    }, { mode, scale, prompt });
    await page.waitForFunction(() => {
      const s = window.s09.sample, d = window.javSendDiagnostics.snapshot().at(-1);
      return window.s09.errors.length || (d && d.ref !== s.previous &&
        ((d.status === 'queued' && d.ref === s.ref) || (d.status === 'cancelled' && s.toBlobMs.length)));
    }, null, { timeout });
    const sample = await page.evaluate(() => {
      const { errors, sample: s, uploads } = window.s09;
      if (errors.length) throw new Error(errors.join(', '));
      const d = window.javSendDiagnostics.snapshot().at(-1);
      return { status: d.status, sendMs: s.sendMs, feedbackMs: s.feedbackMs, captureMs: d.captureMs, uploadMs: d.uploadMs,
        timing: d.capture ?? null, toBlobMs: s.toBlobMs, uploads: uploads - s.uploads,
        attachments: s.attachments, source: s.source, id: s.id };
    });
    if (mode === 'cancel') {
      assert.equal(sample.status, 'cancelled');
      assert.equal(await composer.inputValue({ timeout }), prompt);
      assert.equal(sample.sendMs, undefined);
      return sample;
    }
    assert.equal(sample.status, 'queued', mode);
    assert.equal(sample.attachments, mode === 'off' ? 0 : 1, 'Adjuntos de selección en ' + mode);
    assert.equal(sample.uploads, sample.attachments);
    if (mode !== 'off') {
      assert.equal(sample.source, 'selection');
      const { data, ...image } = await page.evaluate(pixels, { id: sample.id, scale, mode, save });
      if (save) await writeFile(join(out, 'capture-' + variant + '-' + scale + 'x-' + mode + '.png'), Buffer.from(data, 'base64'));
      assert.ok(image.ink.every(n => n > 10), 'No se ven las cinco cabeceras del PNG');
      sample.image = image;
    }
    delete sample.id;
    return sample;
  };
  for (let i = 0; i < 32; i++) {
    const scale = 1 + (i % 2);
    await change(i, scale);
    const save = i === 2 || i === 3;
    const cold = await send('cold', scale, save);
    const repeat = await send('repeat', scale, save);
    assert.equal(cold.image.rgba, repeat.image.rgba, 'Píxeles distintos en el par ' + i);
    assert.equal(cold.image.png, repeat.image.png, 'PNG distintos en el par ' + i);
    assert.equal(cold.toBlobMs.length, 1, 'Falta codificación fría');
    (i < 2 ? warmups : pairs).push({ revisionLabel: i, scale, cold, repeat });
    if (save) {
      // Ambas versiones vuelven al raster canónico ante controles vivos, incluso sin cambios visibles.
      await page.evaluate(() => {
        const input = document.createElement('input');
        input.id = 'qa-fallback';
        input.hidden = true;
        document.querySelector('[data-jav-world] [data-jav-id="f0"]').append(input);
      });
      try {
        canonical.push({ scale, ...await send('canonical', scale, true) });
      } finally {
        await page.evaluate(() => document.getElementById('qa-fallback')?.remove());
      }
      if (checkDom && scale === nativeDpr) {
        const dom = await checkCaptureTitle(page, out, variant, scale);
        canonical.at(-1).dom = dom;
        for (const result of [dom.cold, dom.canonical])
          assert.ok(result.max <= 8 && result.mean <= .1, 'La cabecera difiere del DOM ' + JSON.stringify(dom));
      }
    }
  }
  for (const scale of [1, 2]) {
    const titles = pairs.filter(p => p.scale === scale).map(p => p.cold.image.title);
    assert.equal(new Set(titles).size, titles.length, 'El texto no cambió entre revisiones a ' + scale + '×');
  }
  const menu = page.getByRole('button', { name: 'Contexto y sugerencias', exact: true });
  const toggle = async () => {
    await menu.click({ timeout });
    await page.getByRole('menuitemcheckbox', { name: /Captura automática al enviar/ }).click({ timeout });
    await page.keyboard.press('Escape');
  };
  await toggle();
  for (let i = 0; i < 6; i++) off.push(await send('off', 2));
  await toggle();
  await change(32, 1);
  const cancel = await send('cancel', 1);
  const all = pairs.flatMap(p => [p.cold, p.repeat]);
  const summary = {
    cold: stats(pairs.map(p => p.cold.captureMs)), repeat: stats(pairs.map(p => p.repeat.captureMs)),
    feedback: stats(all.map(s => s.feedbackMs)), toBlob: stats(pairs.flatMap(p => p.cold.toBlobMs)),
    upload: stats(all.map(s => s.uploadMs)), clickToIntercept: stats(all.map(s => s.sendMs)),
    withoutCapture: stats(off.map(s => s.sendMs)),
    reusedPairs: pairs.filter(p => p.repeat.timing?.reused && !p.repeat.toBlobMs.length).length,
    fallbacks: all.filter(s => s.timing?.fallback).length,
  };
  const counts = await page.evaluate(() => ({ intercepted: window.s09.intercepted, uploads: window.s09.uploads }));
  assert.equal(counts.intercepted, 72);
  assert.equal(counts.uploads, 66 + cancel.uploads);
  if (report) delete report.partial;
  return { variant, nativeDpr, emulatedCaptureDpr: [1, 2], roots: 5, counts, summary, checks: {
    coldUnder350: summary.cold.median < 350, repeatUnder100: summary.repeat.median < 100,
    feedbackUnder100: summary.feedback.p95 < 100, reuse: summary.reusedPairs === 30,
    canonicalParity: canonical.every(s => s.image.diff.max <= 8 && s.image.diff.mean <= .05),
    canonicalFallback: canonical.every(s => s.timing?.fallback === true), noLateUpload: cancel.uploads === 0,
  }, warmups, pairs, canonical, off, cancel };
}
