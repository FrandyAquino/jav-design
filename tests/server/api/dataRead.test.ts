import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { dataValueToken, dataValueMatches } from '../../../src/core/model/dataRead.ts';
import { createRpc } from '../../../src/server/api/rpc.ts';
import { DocStore } from '../../../src/server/storage/documents.ts';
import { AttachmentStore } from '../../../src/server/storage/attachments.ts';
import { guidelines, GUIDELINE_TOPICS } from '../../../src/server/api/guidelines.ts';

test('huellas de datos coinciden con SHA-256 UTF-8 y conservan expected JSON', () => {
  for (const value of [null, { text: 'Español 🧯\u0000' }, { rows: [['x'.repeat(1000)]] }, ...Array.from({ length: 130 }, (_, i) => 'á🧯'.repeat(i))]) {
    const json = JSON.stringify(value);
    const token = `data-sha256:${createHash('sha256').update(json).digest('hex')}`;
    assert.equal(dataValueToken(value), token);
    assert.equal(dataValueMatches(value, token), true);
    assert.equal(dataValueMatches(value, json), true);
    assert.equal(dataValueMatches({ changed: true }, token), false);
  }
});

test('getNodes pagina datos grandes con snapshot fijo y permite guardado protegido', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jav-data-read-'));
  const store = new DocStore(dir);
  try {
    await store.init(); await store.activate(await store.create('Datos', 'blank'));
    const rpc = createRpc(store, { connected: () => false, request: async () => null }, new AttachmentStore(dir));
    const table = { columns: [1, 1], rows: Array.from({ length: 40 }, () => ['\\\n"'.repeat(600), 'Encuéntrame']), header: true };
    await rpc.batch!({ ops: [{ op: 'insert', node: { type: 'table', id: 'data', table } }] });
    let text = '', offset = 0, expected: string | undefined;
    do {
      const page = await rpc.getNodes!({ ids: ['data'], dataRead: { field: 'table', offset, limit: 8192, expected } }) as { text: string; expected: string; nextOffset: number | null };
      assert.ok(JSON.stringify(page).length < 100000);
      expected ??= page.expected; assert.equal(page.expected, expected);
      text += page.text; offset = page.nextOffset ?? -1;
    } while (offset !== -1);
    assert.deepEqual(JSON.parse(text), table);
    const next = { ...table, header: false };
    await rpc.batch!({ ops: [{ op: 'update', id: 'data', props: { table: next }, expectedTable: expected }] });
    await assert.rejects(rpc.getNodes!({ ids: ['data'], dataRead: { field: 'table', offset: 8192, expected } }), /cambi/);
    await assert.rejects(rpc.batch!({ ops: [{ op: 'update', id: 'data', props: { table }, expectedTable: expected }] }), /cambi/);
    await assert.rejects(rpc.getNodes!({ ids: ['data'], dataRead: { field: 'table', offset: 1 } }), /expected/);
    await assert.rejects(rpc.getNodes!({ ids: ['data', 'other'], dataRead: { field: 'table' } }), /único/);
    await assert.rejects(rpc.getNodes!({ ids: ['data'], dataRead: { field: 'table', limit: 9000 } }), /limit/);
    const hits = await rpc.searchNodes!({ query: 'encuéntrame' }) as { results: { id: string }[] };
    assert.deepEqual(hits.results.map(n => n.id), ['data']);
  } finally { await store.flush(); await rm(dir, { recursive: true, force: true }); }
});

test('guía de datos accesible explica lectura paginada y las guardas', () => {
  assert.ok(GUIDELINE_TOPICS.includes('data'));
  const guide = guidelines('data');
  for (const word of ['dataRead', 'nextOffset', 'expectedTable', 'expectedChart', 'expectedPathText', 'pathText']) assert.ok(guide.includes(word), word);
});

test('lectura y búsqueda conservan texto de trayecto y etiquetas de gráficos sin volcar la fuente', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jav-data-search-'));
  const store = new DocStore(dir);
  try {
    await store.init(); await store.activate(await store.create('Búsqueda', 'blank'));
    const rpc = createRpc(store, { connected: () => false, request: async () => null }, new AttachmentStore(dir));
    const chart = { format: 'csv', source: 'mes,Ventas,oculto\nAbril,4,Invisible\nMayo,8,Invisible', label: 'mes', values: ['Ventas'], kind: 'bar' };
    const pathText = { text: 'Trayecto único', size: 16, font: 'Inter', color: '#000000', offset: 0 };
    await rpc.batch!({ ops: [
      { op: 'insert', node: { id: 'chart', type: 'frame', chart } },
      { op: 'insert', node: { id: 'path', type: 'path', paths: 'M 0 0 L 100 0', pathText } },
    ] });
    for (const [id, field, value, expectedKey] of [['chart', 'chart', chart, 'expectedChart'], ['path', 'pathText', pathText, 'expectedPathText']] as const) {
      const page = await rpc.getNodes!({ ids: [id], dataRead: { field } }) as { text: string; expected: string; nextOffset: number | null };
      assert.deepEqual(JSON.parse(page.text), value); assert.equal(page.nextOffset, null);
      const next = field === 'chart' ? { ...chart, kind: 'line' } : { ...pathText, text: 'Texto cambiado' };
      await rpc.batch!({ ops: [{ op: 'update', id, props: { [field]: next }, [expectedKey]: page.expected }] });
      await assert.rejects(rpc.batch!({ ops: [{ op: 'update', id, props: { [field]: value }, [expectedKey]: page.expected }] }), /cambi/);
    }
    for (const [query, ids] of [['abril', ['chart']], ['ventas', ['chart']], ['texto cambiado', ['path']], ['invisible', []]] as const) {
      const result = await rpc.searchNodes!({ query }) as { results: { id: string }[] };
      assert.deepEqual(result.results.map(n => n.id), ids);
      assert.ok(JSON.stringify(result).length < 500);
    }
  } finally { await store.flush(); await rm(dir, { recursive: true, force: true }); }
});
