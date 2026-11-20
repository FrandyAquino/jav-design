import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ThreadPublisher } from '../../../src/server/editor/threadPublisher.ts';
import { blankThread } from '../../../src/server/agents/history.ts';
import { applyThreadDelta } from '../../../src/core/agents/threadDelta.ts';

test('clientes antiguos reciben snapshots, nuevos deltas y un cliente tardío recupera su base', () => {
  const a = {}, b = {}, late = {}, sent = new Map<object, any[]>([[a, []], [b, []], [late, []]]);
  const publisher = new ThreadPublisher((client, data) => { sent.get(client)!.push(JSON.parse(data)); return true; });
  const thread = blankThread('t', 'codex', 'model', 'Title', 'Nova');
  thread.items.push({ id: 1, kind: 'assistant', text: 'old', at: 'now' });
  publisher.add(a); publisher.add(b);
  publisher.initial(a, { threads: [thread] }); publisher.initial(b, { threads: [thread] });
  publisher.subscribe(b, 1);
  thread.items.push({ id: 2, kind: 'assistant', text: 'new', at: 'later' });
  publisher.publish(thread);
  assert.equal(sent.get(a)!.at(-1).type, 'agent:thread');
  const delta = sent.get(b)!.at(-1);
  assert.equal(delta.type, 'agent:thread-delta');
  assert.deepEqual(applyThreadDelta(sent.get(b)![0].threads[0], delta.delta), thread);
  publisher.add(late); publisher.initial(late, { threads: [thread] }); publisher.subscribe(late, 1);
  thread.items[1]!.text = 'changed in place'; publisher.publish(thread);
  assert.equal(sent.get(b)!.at(-1).type, 'agent:thread-delta', 'una conexión nueva no invalida una base vigente');
  assert.equal(sent.get(late)!.at(-1).type, 'agent:thread-delta');
  publisher.resync(b, thread);
  assert.equal(sent.get(b)!.at(-1).type, 'agent:thread');
  const count = sent.get(b)!.length; publisher.remove(b); publisher.publish(thread);
  assert.equal(sent.get(b)!.length, count);
});

test('un envío fallido no adelanta la revisión del cliente', () => {
  const ws = {}, sent: any[] = []; let accept = true;
  const publisher = new ThreadPublisher((_client, data) => { sent.push(JSON.parse(data)); return accept; });
  const thread = blankThread('t', 'codex', 'model', 'Title', 'Nova');
  publisher.add(ws); publisher.initial(ws, { threads: [thread] }); publisher.subscribe(ws, 1);
  accept = false; thread.updatedAt = 'one'; publisher.publish(thread);
  accept = true; thread.updatedAt = 'two'; publisher.publish(thread);
  assert.equal(sent.at(-1).type, 'agent:thread');
});


test('snapshot de una mutación aún no publicada avanza base y fuerza recuperación coherente', () => {
  const a = {}, b = {}, sent = new Map<object, any[]>([[a, []], [b, []]]);
  const publisher = new ThreadPublisher((client, data) => { sent.get(client)!.push(JSON.parse(data)); return true; });
  const thread = blankThread('t', 'codex', 'model', 'Title', 'Nova');
  publisher.add(a); publisher.initial(a, { threads: [thread] }); publisher.subscribe(a, 1);
  thread.title = 'not yet emitted';
  publisher.add(b); publisher.initial(b, { threads: [thread] }); publisher.subscribe(b, 1);
  thread.updatedAt = 'newer'; publisher.publish(thread);
  assert.equal(sent.get(a)!.at(-1).type, 'agent:thread');
  assert.equal(sent.get(b)!.at(-1).type, 'agent:thread-delta');
  assert.deepEqual(applyThreadDelta(sent.get(b)![0].threads[0], sent.get(b)!.at(-1).delta), thread);
});
