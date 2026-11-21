import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket, WebSocketServer } from 'ws';
import { ThreadPublisher } from '../../../src/server/editor/threadPublisher.ts';
import { blankThread } from '../../../src/server/agents/history.ts';
import { applyThreadDelta } from '../../../src/core/agents/threadDelta.ts';

async function until(fn: () => boolean) {
  for (let i = 0; i < 200; i++) { if (fn()) return; await delay(5); }
  throw new Error('No llegó el mensaje del transporte');
}

test('dos sockets reales conservan texto completo, compatibilidad y snapshot al reconectar', async () => {
  const server = createServer(), wss = new WebSocketServer({ server }), clients: WebSocket[] = [];
  const publisher = new ThreadPublisher<WebSocket>((ws, data) => { if (ws.readyState !== WebSocket.OPEN) return false; ws.send(data); return true; });
  const thread = blankThread('t', 'codex', 'model', 'Conversation', 'Nova');
  thread.items = [{ id: 1, kind: 'assistant', text: 'old '.repeat(20000), at: 'old' }, { id: 2, kind: 'assistant', text: 'stream', at: 'now' }];
  wss.on('connection', ws => {
    publisher.add(ws); publisher.initial(ws, { threads: [thread] });
    ws.on('message', data => {
      const message = JSON.parse(String(data));
      if (message.type === 'agents:subscribe') { publisher.subscribe(ws, message.protocol); ws.send(JSON.stringify({ type: 'subscribed' })); }
      if (message.type === 'agent:resync') publisher.resync(ws, thread);
    });
    ws.on('close', () => publisher.remove(ws));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const connect = async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${address.port}`); clients.push(ws);
    const messages: any[] = []; ws.on('message', data => messages.push(JSON.parse(String(data))));
    await once(ws, 'open'); await until(() => messages.length > 0); return { ws, messages };
  };
  try {
    const old = await connect(), current = await connect();
    current.ws.send(JSON.stringify({ type: 'agents:subscribe', protocol: 1 }));
    await until(() => current.messages.some(m => m.type === 'subscribed'));
    const initial = current.messages[0].threads[0];
    thread.items[1]!.text += ' complete answer '.repeat(10000); thread.updatedAt = 'later'; publisher.publish(thread);
    await until(() => old.messages.some(m => m.type === 'agent:thread') && current.messages.some(m => m.type === 'agent:thread-delta'));
    const update = current.messages.find(m => m.type === 'agent:thread-delta');
    const applied = applyThreadDelta(initial, update.delta);
    assert.deepEqual(applied, thread); assert.equal(applied.items[0], initial.items[0]);
    assert.deepEqual(old.messages.at(-1).thread, thread);
    current.ws.send(JSON.stringify({ type: 'agent:resync', id: thread.id }));
    await until(() => current.messages.some(m => m.type === 'agent:thread'));
    assert.deepEqual(current.messages.at(-1).thread, thread);
    const closed = once(current.ws, 'close'); current.ws.close(); await closed;
    const reconnected = await connect();
    assert.deepEqual(reconnected.messages[0].threads[0], thread);
    assert.equal(typeof reconnected.messages[0].threadRevisions.t, 'number');
  } finally {
    for (const ws of clients) ws.terminate(); for (const ws of wss.clients) ws.terminate();
    await new Promise<void>(resolve => wss.close(() => resolve()));
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
