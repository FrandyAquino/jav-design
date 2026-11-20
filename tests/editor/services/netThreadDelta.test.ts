import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connect } from '../../../src/editor/services/net.ts';
import { useEditor } from '../../../src/editor/state/store.ts';
import { blankThread } from '../../../src/server/agents/history.ts';
import { createThreadDelta, snapshotThread } from '../../../src/core/agents/threadDelta.ts';

class Socket {
  static OPEN = 1; static last: Socket;
  readyState = 1; sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null; onclose: (() => void) | null = null; onmessage: ((event: { data: string }) => void) | null = null;
  constructor(_url: string) { Socket.last = this; }
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close() {}
  receive(message: unknown) { this.onmessage?.({ data: JSON.stringify(message) }); }
}

test('chat incremental conserva identidades y pide snapshot único ante saltos o datos inválidos', () => {
  const g = globalThis as Record<string, unknown>, previousSocket = g.WebSocket, previousLocation = g.location, saved = useEditor.getState();
  g.WebSocket = Socket; g.location = { protocol: 'http:', host: 'localhost:5173' };
  const dispose = connect();
  try {
    const ws = Socket.last; ws.onopen!();
    assert.ok(ws.sent.some(m => m.type === 'agents:subscribe'));
    const thread = blankThread('t', 'codex', 'model', 'Title', 'Nova');
    thread.items = [{ id: 1, kind: 'assistant', text: 'past', at: 'one' }, { id: 2, kind: 'tool', text: 'active', at: 'two', status: 'running' }];
    ws.receive({ type: 'agents', providers: [], threads: [thread], threadRevisions: { t: 0 } });
    const first = useEditor.getState().threads.t!;
    const before = snapshotThread(thread); thread.items[1]!.status = 'done';
    ws.receive({ type: 'agent:thread-delta', id: 't', baseRevision: 0, revision: 1, delta: createThreadDelta(before, thread) });
    assert.equal(useEditor.getState().threads.t!.items[0], first.items[0]);
    assert.equal(useEditor.getState().threads.t!.items[1]!.status, 'done');
    const stable = useEditor.getState().threads.t;
    ws.receive({ type: 'agent:thread-delta', id: 't', baseRevision: 4, revision: 5, delta: createThreadDelta(thread, thread) });
    ws.receive({ type: 'agent:thread-delta', id: 't', baseRevision: 5, revision: 6, delta: createThreadDelta(thread, thread) });
    assert.equal(ws.sent.filter(m => m.type === 'agent:resync').length, 1);
    assert.equal(useEditor.getState().threads.t, stable);
    ws.receive({ type: 'agent:thread', thread, revision: 6 });
    assert.equal(useEditor.getState().threads.t!.items[0], first.items[0]);
    ws.receive({ type: 'agent:thread-delta', id: 't', baseRevision: 6, revision: 7, delta: { ...createThreadDelta(thread, thread), order: [1, 1] } });
    assert.equal(ws.sent.filter(m => m.type === 'agent:resync').length, 2);
    ws.receive({ type: 'agent:removed', id: 't' });
    assert.equal(useEditor.getState().threads.t, undefined);
    ws.receive({ type: 'agents', providers: [], threads: [thread] });
    assert.equal(useEditor.getState().threads.t!.items.length, 2, 'servidor antiguo sigue compatible');
  } finally { dispose(); g.WebSocket = previousSocket; g.location = previousLocation; useEditor.setState(saved, true); }
});
