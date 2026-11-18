import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DocStore } from '../../../src/server/storage/documents.ts';
import { AttachmentStore } from '../../../src/server/storage/attachments.ts';
import { BranchStore } from '../../../src/server/branches/store.ts';
import { createBranchesRpc, defaultBranchesDir } from '../../../src/server/api/branchesRpc.ts';
import { createPluginsRpc } from '../../../src/server/api/pluginsRpc.ts';
import { createRpc } from '../../../src/server/api/rpc.ts';
import { createDocLocks } from '../../../src/server/api/docLocks.ts';
import { locate } from '../../../src/core/model/tree.ts';
import { dataValueToken } from '../../../src/core/model/dataRead.ts';
import type { PluginInfo } from '../../../src/core/plugins/plugin.ts';
const table = { columns: [1], rows: [['Original']], header: true };
const chart = { format: 'csv', source: 'Mes,Total\nA,1', label: 'Mes', values: ['Total'], kind: 'bar' };
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'jav-integrated-'));
  const store = new DocStore(dir); await store.init(); await store.activate(await store.create('Integración', 'blank'));
  const exclusive = createDocLocks();
  const rpc = createRpc(store, { connected: () => false, request: async () => null }, new AttachmentStore(dir), { exclusive });
  await rpc.batch!({ ops: [
    { op: 'insert', node: { id: 'table', type: 'table', table } },
    { op: 'insert', node: { id: 'chart', type: 'frame', chart } },
    { op: 'insert', node: { id: 'path', type: 'path', paths: 'M0 0 L100 50', pathText: { text: 'Original', size: 20, font: 'Inter', color: '#112233', offset: 0 } } },
  ] });
  const branches = new BranchStore({ dir: defaultBranchesDir(dir) }); await branches.init();
  return { dir, store, rpc, exclusive, branches: createBranchesRpc({ store, branches, exclusive }), async close() { await store.flush(); await rm(dir, { recursive: true, force: true }); } };
}
test('rama fusiona datos nuevos y conserva cambios ajenos, guarda obsoleta y undo', async () => {
  const f = await setup(); try {
    const id = f.store.active, { branch } = await f.branches.create({ id, name: 'Datos alternativos' });
    await f.rpc.batch!({ docId: branch.branchId, ops: [
      { op: 'update', id: 'table', props: { table: { ...table, rows: [['En rama']] } }, expectedTable: dataValueToken(table) },
      { op: 'update', id: 'chart', props: { chart: { ...chart, source: 'Mes,Total\nB,42' } } },
      { op: 'update', id: 'path', props: { pathText: { text: 'En rama', size: 24, font: 'Inter', color: '#112233', offset: 5 } } },
    ] });
    await f.rpc.batch!({ docId: id, ops: [{ op: 'update', id: 'chart', props: { name: 'Cambio del original' } }] });
    const { review } = await f.branches.review({ id, branchId: branch.id }); assert.equal(review.conflicts.length, 0); assert.ok(review.token);
    await f.branches.merge({ id, branchId: branch.id, reviewToken: review.token });
    const doc = await f.store.get(id);
    assert.equal(locate(doc, 'table')!.node.table!.rows[0]![0], 'En rama');
    assert.equal(locate(doc, 'chart')!.node.name, 'Cambio del original');
    assert.equal(locate(doc, 'chart')!.node.chart!.source, 'Mes,Total\nB,42');
    assert.equal(locate(doc, 'path')!.node.pathText!.text, 'En rama');
    await assert.rejects(f.rpc.batch!({ docId: id, ops: [{ op: 'update', id: 'table', props: { table }, expectedTable: dataValueToken(table) }] }), /cambió/);
    f.store.undo(id, 'Tú'); assert.deepEqual(locate(await f.store.get(id), 'table')!.node.table, table);
  } finally { await f.close(); }
});
test('ramas rechazan combinación chart/code válida por separado', async () => {
  const f = await setup(); try {
    const id = f.store.active;
    await f.rpc.batch!({ docId: id, ops: [{ op: 'insert', node: { id: 'empty', type: 'frame', width: 100, height: 100 } }] });
    const { branch } = await f.branches.create({ id, name: 'Código' });
    await f.rpc.batch!({ docId: id, ops: [{ op: 'update', id: 'empty', props: { chart } }] });
    await f.rpc.batch!({ docId: branch.branchId, ops: [{ op: 'update', id: 'empty', props: { code: { kind: 'react', source: 'export default()=>null' } } }] });
    const { review } = await f.branches.review({ id, branchId: branch.id });
    assert.equal(review.token, null); assert.ok(review.conflicts.length);
    assert.equal(locate(await f.store.get(id), 'empty')!.node.code, undefined);
  } finally { await f.close(); }
});
test('plugins usan guardas de datos nuevas y rechazan escritura sin permiso o configuración incompatible', async () => {
  const f = await setup(); let output: unknown;
  const plugins = await createPluginsRpc({ store: f.store, exclusive: f.exclusive, batch: f.rpc.batch!, directory: join(f.dir, 'plugins'), runtime: { run: async () => output, dispose: async () => {} } });
  try {
    const owner = {}, installed = await plugins.request(owner, { action: 'install', plugin: { id: 'data', name: 'Datos', apiVersion: 1, permissions: ['document:read', 'design:write'], source: 'return {}' } });
    const info = (installed.plugins as PluginInfo[])[0]!;
    const params = { action: 'run', docId: f.store.active, pluginId: info.id, hash: info.hash, grants: ['document:read', 'design:write'] };
    output = { ops: [{ op: 'update', id: 'table', props: { table: { ...table, rows: [['Plugin']] } }, expectedTable: dataValueToken(table) }] };
    assert.equal((await plugins.request(owner, { ...params, grants: ['document:read'] })).ok, false);
    assert.equal((await plugins.request(owner, params)).ok, true);
    assert.equal((await plugins.request(owner, params)).ok, false);
    assert.equal(locate(await f.store.get(), 'table')!.node.table!.rows[0]![0], 'Plugin');
    output = { ops: [{ op: 'insert', parent: 'chart', node: { type: 'text', text: 'Oculto' } }] };
    assert.equal((await plugins.request(owner, params)).ok, false);
    assert.equal(locate(await f.store.get(), 'chart')!.node.children?.length ?? 0, 0);
    f.store.undo(f.store.active, 'Tú'); assert.deepEqual(locate(await f.store.get(), 'table')!.node.table, table);
  } finally { await plugins.dispose(); await f.close(); }
});
test('revisión de 1200 celdas exige recorrer todas las páginas antes de fusionar', async () => {
  const f = await setup(); try {
    const id = f.store.active, data = { columns: Array(30).fill(1), rows: Array.from({length:40},()=>Array(30).fill('100')), header:false };
    await f.rpc.batch!({ docId:id, ops:[{op:'update',id:'table',props:{table:data}}] });
    const { branch } = await f.branches.create({id,name:'Todas las celdas'});
    await f.rpc.batch!({docId:branch.branchId,ops:[{op:'update',id:'table',props:{table:{...data,rows:data.rows.map(row=>row.map(()=>'999'))}}}]});
    const first = (await f.branches.review({id,branchId:branch.id})).review;
    assert.equal(first.totalChanges,1200); assert.equal(first.details.length,1000); assert.equal(first.token,null); assert.ok(first.nextCursor);
    assert.ok(first.details.every(d=>d.before==='100'&&d.after==='999'));
    const next = (await f.branches.review({id,branchId:branch.id,cursor:first.nextCursor})).review;
    assert.equal(next.details.length,200); assert.equal(next.nextCursor,null); assert.ok(next.token);
    await f.branches.merge({id,branchId:branch.id,reviewToken:next.token});
    assert.equal(locate(await f.store.get(id),'table')!.node.table!.rows[39]![29],'999');
  } finally { await f.close(); }
});
