import { EDITOR_CONTEXT } from "../../../src/server/collaboration/context.ts";
import type { SendInput } from "../../../src/server/agents/turnInput.ts";
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { WebSocket } from 'ws';
import { DocStore } from '../../../src/server/storage/documents.ts';
import { EditorHub } from '../../../src/server/editor/hub.ts';
import { createEditorMessageHandler } from '../../../src/server/editor/messages.ts';
import { createRpc } from '../../../src/server/api/rpc.ts';
import type { AgentRunner } from '../../../src/server/agents/runner.ts';
import type { Launcher } from '../../../src/server/agents/launcher.ts';
import type { AttachmentStore } from '../../../src/server/storage/attachments.ts';

test('dos personas conservan página/selección y reciben las ediciones del mismo documento', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jav-human-test-'));
  const store = new DocStore(dir);
  try {
    await store.init();
    const hub = new EditorHub(store);
    const rpc = createRpc(store, hub.bridge, {} as AttachmentStore);
    const { id } = await rpc.createDocument({ name: 'Equipo', template: 'blank' }) as { id: string };
    await rpc.batch({ docId: id, ops: [{ op: 'insert', node: { id: 'a', type: 'rect', width: 100, height: 100 } }, { op: 'addPage', name: 'Otra' }] });
    const page = (await store.get(id)).pages[0].id;
    const other = (await store.get(id)).pages[1].id;
    const make = () => {
      const sent: Record<string, unknown>[] = [];
      const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, send: (raw: string) => sent.push(JSON.parse(raw)) } as unknown as WebSocket;
      hub.add(ws); return { ws, sent };
    };
    const a = make(), b = make();
    const inputs: SendInput[] = [];
    const agents = { submit: async (input: SendInput) => { inputs.push(input); return { thread: { id: 'test-thread' } }; } } as unknown as AgentRunner;
    const handle = createEditorMessageHandler({ hub, rpc, store, agents, launcher: {} as Launcher });
    await handle(a.ws, { type: 'human:join', name: 'Ana' }); await handle(b.ws, { type: 'human:join', name: 'Luis' });
    await handle(a.ws, { type: 'human:update', docId: id, pageId: page, cursor: null, selection: ['a'] });
    await handle(b.ws, { type: 'page', id: other });
    assert.equal(hub.humans.get(a.ws)?.pageId, page);
    assert.equal(hub.humans.get(b.ws)?.pageId, other);
    assert.equal(a.sent.filter(m => m.type === 'page').length, 0);
    assert.deepEqual(hub.humans.get(a.ws)?.selection, ['a']);
    await handle(a.ws, { type: 'ops', docId: id, page, ops: [{ op: 'update', id: 'a', props: { x: 23 } }] });
    await handle(b.ws, { type: 'ops', docId: id, page: other, ops: [{ op: 'update', id: 'a', props: { y: 34 } }] });
    await hub.sendDoc(undefined, true);
    assert.equal((await store.get(id)).pages[0].children[0].x, 23);
    assert.equal((await store.get(id)).pages[0].children[0].y, 34);
    assert.equal(a.sent.filter(m => m.type === 'doc').at(-1)?.page, page);
    assert.equal(b.sent.filter(m => m.type === 'doc').at(-1)?.page, other);
    await handle(a.ws, { type: 'agent:send', ref: 'scope-a', provider: 'codex', prompt: 'Diseña aquí' });
    await handle(b.ws, { type: 'agent:send', ref: 'scope-b', provider: 'codex', prompt: 'Otra página' });
    assert.deepEqual(inputs[0][EDITOR_CONTEXT], { docId: id, pageId: page, selection: ['a'] });
    assert.deepEqual(inputs[1][EDITOR_CONTEXT], { docId: id, pageId: other, selection: [] });
    hub.remove(b.ws);
    assert.equal(hub.humans.list().length, 1);
    hub.remove(a.ws);
  } finally { await store.flush(); await rm(dir, { recursive: true, force: true }); }
});
