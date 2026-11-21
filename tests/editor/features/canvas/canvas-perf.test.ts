import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PointerEvent } from 'react';
import { canvasPointerMove } from '../../../../src/editor/features/canvas/canvasPointerMove.ts';
import type { CanvasCtl } from '../../../../src/editor/features/canvas/canvasController.ts';
import { useEditor } from '../../../../src/editor/state/store.ts';

test('pan conserva origen y zoom sin lecturas de layout por movimiento', () => {
  const saved = useEditor.getState();
  let layoutReads = 0;
  const ctl = {
    drag: { current: { kind: 'pan', start: { x: 100, y: 200 }, camera: { x: 40, y: 60, zoom: 2 } } },
    viewportRef: { current: { getBoundingClientRect: () => { layoutReads++; return { left: 0, top: 0 }; } } },
    toWorld: () => { layoutReads++; return { x: 0, y: 0 }; },
  } as unknown as CanvasCtl;
  try {
    for (let i = 0; i < 120; i++) canvasPointerMove(ctl, { clientX: 100 + i, clientY: 200 - i } as PointerEvent<HTMLDivElement>);
    assert.deepEqual(useEditor.getState().camera, { x: 159, y: -59, zoom: 2 });
    assert.equal(layoutReads, 0);
  } finally { useEditor.setState(saved, true); }
});
