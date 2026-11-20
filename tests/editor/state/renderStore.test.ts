import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blankDocument } from '../../../src/core/library/starter.ts';
import { renderStore } from '../../../src/editor/state/renderStore.ts';
import { useEditor } from '../../../src/editor/state/store.ts';

test('cámara y tokens no notifican al renderer; documentos, patches y edición sí', () => {
  const saved = useEditor.getState();
  let notifications = 0;
  const off = renderStore.subscribe(() => { notifications++; });
  try {
    assert.equal(renderStore.getState(), useEditor.getState(), 'no mantiene una segunda copia');
    assert.equal(renderStore.getInitialState(), useEditor.getInitialState());
    assert.equal('setState' in renderStore, false);
    for (let i = 0; i < 1000; i++) {
      useEditor.setState({ camera: { x: i, y: i, zoom: 1 }, threads: { ...saved.threads } });
    }
    assert.equal(notifications, 0);
    useEditor.setState({ doc: blankDocument('Nuevo') });
    useEditor.setState({ docId: 'otro' });
    useEditor.setState({ patches: { node: { x: 1 } } });
    useEditor.setState({ editingText: 'node' });
    assert.equal(notifications, 4);
    assert.equal(renderStore.getState(), useEditor.getState());
  } finally { off(); useEditor.setState(saved, true); }
});

test('comparte una sola suscripción y la libera al desmontarse el último consumidor', () => {
  const original = useEditor.subscribe;
  let active = 0, starts = 0;
  useEditor.subscribe = listener => {
    active++; starts++;
    const off = original(listener);
    return () => { active--; off(); };
  };
  const releases: (() => void)[] = [];
  try {
    for (let i = 0; i < 1000; i++) releases.push(renderStore.subscribe(() => {}));
    assert.equal(active, 1);
    assert.equal(starts, 1);
    releases.splice(0, 999).forEach(off => off());
    assert.equal(active, 1);
    releases.pop()!();
    assert.equal(active, 0);
    releases.push(renderStore.subscribe(() => {}));
    assert.equal(active, 1);
    assert.equal(starts, 2);
  } finally { releases.forEach(off => off()); useEditor.subscribe = original; }
});
