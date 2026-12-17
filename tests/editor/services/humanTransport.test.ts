import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connect, publishHumanCursor, publishSelection } from '../../../src/editor/services/net.ts';
import { useEditor } from '../../../src/editor/state/store.ts';
import { useHumanPresence } from '../../../src/editor/state/humanPresence.ts';

test('publica posición final, cancela al salir y descarta cierres de una conexión antigua', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 100;
  t.mock.method(performance, 'now', () => now);
  const sockets: FakeSocket[] = [];
  class FakeSocket {
    static OPEN = 1; readyState = 1;
    onopen: (() => void) | null = null; onclose: (() => void) | null = null;
    onmessage: ((e: { data: string }) => void) | null = null;
    messages: Record<string, unknown>[] = [];
    constructor() { sockets.push(this); }
    send(raw: string) { this.messages.push(JSON.parse(raw)); }
    close() { this.readyState = 3; this.onclose?.(); }
  }
  const ws = globalThis.WebSocket, location = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'WebSocket', { configurable: true, writable: true, value: FakeSocket });
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { protocol: 'http:', host: 'localhost:1' } });
  t.after(() => { globalThis.WebSocket = ws; if (location) Object.defineProperty(globalThis, 'location', location); else Reflect.deleteProperty(globalThis, 'location'); });
  useEditor.setState({ docId: 'doc', pageId: 'page', selection: [] });
  const first = connect(); sockets[0].onopen!();
  const staleClose = sockets[0].onclose!;
  // La conexión nace sin una vista confirmada. App publica la vista tras recibir el documento.
  publishSelection([], false);
  publishHumanCursor({ x: 10, y: 20 });
  now = 110; publishHumanCursor({ x: 30, y: 40 });
  assert.deepEqual(sockets[0].messages.filter(m => m.type === 'human:update').at(-1)?.cursor, { x: 10, y: 20 });
  now = 170; t.mock.timers.tick(60);
  assert.deepEqual(sockets[0].messages.filter(m => m.type === 'human:update').at(-1)?.cursor, { x: 30, y: 40 });
  now = 180; publishHumanCursor({ x: 50, y: 60 }); publishHumanCursor(null);
  now = 250; t.mock.timers.tick(70);
  assert.equal(sockets[0].messages.filter(m => m.type === 'human:update').at(-1)?.cursor, null);
  useEditor.setState({ selection:['frame'] });
  publishSelection(['frame'],true);
  publishHumanCursor({ x: 80, y: 90 });
  now = 350; t.mock.timers.tick(80);
  const hidden = sockets[0].messages.filter(m => m.type === 'human:update').at(-1);
  assert.deepEqual(hidden?.selection, []);
  assert.equal(hidden?.cursor, null);
  publishSelection(['frame'],false);
  const visible = sockets[0].messages.filter(m => m.type === 'human:update').at(-1);
  assert.deepEqual(visible?.selection, ['frame']);
  assert.equal(visible?.cursor, null);
  const second = connect(); sockets[1].onopen!();
  const joined = sockets[1].messages.find(m => m.type === 'human:update');
  assert.deepEqual(joined?.selection, [], 'el nuevo socket no hereda la selección de la vista anterior');
  assert.equal(joined?.cursor, null);
  publishHumanCursor({ x: 70, y: 70 });
  now = 420; t.mock.timers.tick(70);
  assert.equal(sockets[1].messages.filter(m => m.type === 'human:update').at(-1)?.cursor, null);
  publishSelection(['frame'], false);
  publishHumanCursor({ x: 90, y: 80 });
  assert.deepEqual(sockets[1].messages.filter(m => m.type === 'human:update').at(-1)?.cursor, { x: 90, y: 80 });
  sockets[1].onmessage!({ data: JSON.stringify({ type: 'human:self', id: 'new-person' }) });
  staleClose();
  assert.equal(useHumanPresence.getState().self, 'new-person');
  first(); second();
});
