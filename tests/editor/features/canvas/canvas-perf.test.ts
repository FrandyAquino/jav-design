import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import type { PointerEvent } from 'react';
import { measureGeometry } from '../../../../scripts/benchmark/geometryReads.ts';
import { blankDocument } from '../../../../src/core/library/starter.ts';
import { canvasPointerMove } from '../../../../src/editor/features/canvas/canvasPointerMove.ts';
import type { CanvasCtl } from '../../../../src/editor/features/canvas/canvasController.ts';
import { useEditor } from '../../../../src/editor/state/store.ts';

test('pan conserva origen y zoom sin lecturas de layout por movimiento', () => {
  const saved = useEditor.getState();
  let layoutReads = 0;
  const ctl = {
    drag: { current: { kind: 'pan', start: { x: 100, y: 200 }, camera: { x: 40, y: 60, zoom: 2 }, samples: [] } },
    viewportRef: { current: { getBoundingClientRect: () => { layoutReads++; return { left: 0, top: 0 }; } } },
    toWorld: () => { layoutReads++; return { x: 0, y: 0 }; },
  } as unknown as CanvasCtl;
  try {
    for (let i = 0; i < 120; i++) canvasPointerMove(ctl, { clientX: 100 + i, clientY: 200 - i } as PointerEvent<HTMLDivElement>);
    assert.deepEqual(useEditor.getState().camera, { x: 159, y: -59, zoom: 2 });
    assert.equal(layoutReads, 0);
  } finally { useEditor.setState(saved, true); }
});

test('el lazo vuelve a consultar la caja visual si otro actor mueve la capa durante el gesto', (t) => {
  const saved = useEditor.getState();
  const doc = blankDocument('Lazo');
  doc.pages[0].children = [{ id: 'a', type: 'rect', width: 20, height: 80 }];
  let left = 120;
  const layer = { getBoundingClientRect: () => ({ left, top: 10, width: 80, height: 20 }) };
  const world = { querySelector: () => layer };
  t.after(() => useEditor.setState(saved, true));
  for (const [key, value] of Object.entries({ document: { querySelector: () => world }, CSS: { escape: String } })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => { if (old) Object.defineProperty(globalThis, key, old); else Reflect.deleteProperty(globalThis, key); });
  }
  useEditor.setState({ doc, pageId: doc.pages[0].id, selection: [] });
  const ctl = {
    drag: { current: { kind: 'marquee', start: { x: 0, y: 0 }, scope: null, base: [], client: { x: 0, y: 0 }, armed: true } },
    viewportRef: { current: { getBoundingClientRect: () => ({ left: 0, top: 0 }) } },
    toWorld: () => ({ x: 100, y: 100 }), toScreen: (p: unknown) => p, setBoxRect() {},
  } as unknown as CanvasCtl;
  const move = () => canvasPointerMove(ctl, { clientX: 100, clientY: 100 } as PointerEvent<HTMLDivElement>);
  move();
  assert.deepEqual(useEditor.getState().selection, []);
  left = 90;
  move();
  assert.deepEqual(useEditor.getState().selection, ['a']);
  left = 120;
  move();
  assert.deepEqual(useEditor.getState().selection, []);
});

test('el banco distingue elemento, mundo, cuadro, barreras y cambio de caja sin guardar la pila', async () => {
  const window = new EventTarget(), fonts = new EventTarget();
  const timeline = { currentTime: 5 };
  let world = {}, left = 1, records = 0, disconnects = 0;
  class Box {
    closest() { return world; }
    getBoundingClientRect() { return { left, top: 0, right: left + 10, bottom: 20 }; }
  }
  const original = Box.prototype.getBoundingClientRect;
  let site = 'http://localhost:5173/features/canvas/Overlay.tsx?t=privado:23:15';
  const context = createContext({
    window, document: { fonts, timeline }, Element: Box, AbortController,
    Error: class { stack = 'Error\n    at sonda\n    at fn (' + site + ')'; },
    MutationObserver: class {
      observe() {}
      disconnect() { disconnects++; }
      takeRecords() { const pending = records; records = 0; return { length: pending }; }
    },
  });
  const page = { evaluate: async <T>(expr: string): Promise<T> => runInContext(expr, context) as T };
  const box = new Box();
  const report = await measureGeometry(page, async () => {
    box.getBoundingClientRect();
    new Box().getBoundingClientRect();
    site = 'http://127.0.0.1:4573/assets/main-abc.js:1:451';
    box.getBoundingClientRect();
    left += 2;
    assert.equal(box.getBoundingClientRect().left, left);
    records++;
    box.getBoundingClientRect();
    window.dispatchEvent(new Event('scroll'));
    box.getBoundingClientRect();
    fonts.dispatchEvent(new Event('loadingdone'));
    box.getBoundingClientRect();
    world = {};
    box.getBoundingClientRect();
    timeline.currentTime++;
    box.getBoundingClientRect();
    site = 'sin ubicación';
    box.getBoundingClientRect();
  });
  assert.equal(report.reads, 10);
  assert.equal(report.repeated, 2);
  assert.equal(report.coverage, .9);
  assert.equal(report.barriers.mutation, 1);
  assert.equal(report.barriers.scroll, 1);
  assert.equal(report.barriers.fonts, 1);
  assert.equal(report.buckets[1].changedOver1px, 1);
  assert.equal(report.buckets.at(-1)?.world, 2);
  assert.equal(report.buckets.at(-1)?.frame, 2);
  assert.doesNotMatch(JSON.stringify(report), /privado|localhost|127\.0\.0\.1/);
  assert.equal(Box.prototype.getBoundingClientRect, original);
  await assert.rejects(measureGeometry(page, async () => { throw new Error('falló el gesto'); }), /falló el gesto/);
  assert.equal(Box.prototype.getBoundingClientRect, original);
  assert.equal(disconnects, 2);
  await assert.rejects(measureGeometry(page, async () => {
    for (let i = 0; i < 100; i++) {
      site = i < 89 ? 'http://localhost:5173/lib/dom.ts:2:3' : 'sin ubicación';
      box.getBoundingClientRect();
    }
  }), /89\/100/);
  site = 'http://localhost:5173/lib/dom.ts:2:3';
  const drift = await measureGeometry(page, async () => {
    for (const x of [0, .6, 1.2]) { left = x; box.getBoundingClientRect(); }
  });
  assert.equal(drift.buckets[0].changedOver1px, 1, 'desfase acumulado respecto a la primera caja');
  assert.equal(Box.prototype.getBoundingClientRect, original);
});
