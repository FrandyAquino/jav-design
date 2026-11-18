import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DocStore } from '../../../src/server/storage/documents.ts';
import { AttachmentStore } from '../../../src/server/storage/attachments.ts';
import { createRpc } from '../../../src/server/api/rpc.ts';
import { locate } from '../../../src/core/model/tree.ts';

test('datos nativos: batch RPC, guardas, concurrencia, undo/redo y persistencia', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jav-s14-'));
  const store = new DocStore(dir);
  try {
    await store.init(); await store.activate(await store.create('Datos', 'blank'));
    const rpc = createRpc(store, { connected: () => false, request: async () => null }, new AttachmentStore(dir), { readOnlyOf: a => a === 'Crítico', zoneOf: a => a === 'Zona' ? { zoneId: 'other', name: 'Otra' } : null });
    const table = { columns: [1], rows: [['Original']], header: true };
    await rpc.batch!({ ops: [{ op: 'insert', node: { id: 'table', type: 'table', table } }, { op: 'insert', node: { id: 'other', type: 'frame' } }] });
    const next = { ...table, rows: [['Actualizada']] };
    const ops = [{ op: 'update', id: 'table', props: { table: next }, expectedTable: JSON.stringify(table) }];
    for (const agent of ['Crítico', 'Zona']) await assert.rejects(rpc.batch!({ agent, ops }));
    const count = store.activity.length;
    await rpc.batch!({ agent: 'Codex', ops });
    assert.equal(store.activity.length, count + 1);
    await assert.rejects(rpc.batch!({ agent: 'Codex', ops }), /cambió/);
    const data = await rpc.getNodes!({ ids: ['table'], depth: 0 }) as { nodes: { table: typeof table }[] };
    assert.deepEqual(data.nodes[0]!.table, next);
    store.undo(store.active, 'Tú'); assert.deepEqual(locate(await store.get(store.active), 'table')!.node.table, table);
    store.redo(store.active, 'Tú'); await store.flush();
    const reloaded = new DocStore(dir); await reloaded.init();
    assert.deepEqual(locate(await reloaded.get(store.active), 'table')!.node.table, next); await reloaded.flush();
  } finally { await store.flush(); await rm(dir, { recursive: true, force: true }); }
});
