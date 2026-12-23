import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createPresenceReporter, type PresenceEntry } from '../../../src/server/agents/presence.ts';
import { DocStore } from '../../../src/server/storage/documents.ts';
import { cloneDocumentData } from '../../../src/core/model/clone.ts';
import { MAX_PRESENCE_ENTRIES, presenceKey } from '../../../src/core/editorProtocol.ts';

test('presence targets effective changes, preserves legacy results and ignores no-op batches', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jav-presence-'));
  try {
    const store = new DocStore(dir);
    await store.init();
    const docId = await store.create('Presence', 'blank');
    const entries: PresenceEntry[] = [];
    const report = createPresenceReporter(store, entry => entries.push(entry));
    const params = { agent: 'Codex', docId };
    await report('batch', params, { changed: ['untouched', 'edited'], effectiveChanged: ['edited'] });
    assert.deepEqual(entries[0]?.nodeIds, ['edited']);
    await report('batch', params, { changed: ['legacy'] });
    assert.deepEqual(entries[1]?.nodeIds, ['legacy']);
    await report('batch', params, { changed: ['untouched'], effectiveChanged: [] });
    assert.deepEqual(entries[2]?.nodeIds, []);
    await report('batch', params, { changed: ['untouched'], effectiveChanged: [], unchanged: true });
    assert.equal(entries.length, 3);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('presence marks the outer frame of every node read and every root frame of a page capture', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jav-presence-'));
  try {
    const store = new DocStore(dir);
    await store.init();
    const docId = await store.create('Presence frames', 'blank');
    // Copia: un documento confirmado no se muta en sitio.
    const doc = cloneDocumentData(await store.get(docId));
    const page = doc.pages[0]!;
    page.children = [
      { id: 'screen-a', type: 'frame', width: 100, height: 100, children: [{ id: 'card', type: 'frame', width: 10, height: 10, children: [{ id: 'title', type: 'text', text: 'Hola' }] }] },
      { id: 'screen-b', type: 'frame', width: 100, height: 100, children: [{ id: 'button', type: 'rect', width: 10, height: 10 }] },
      { id: 'hidden', type: 'frame', visible: false, width: 10, height: 10 },
      { id: 'loose', type: 'rect', width: 10, height: 10 },
    ];
    await store.commit(docId, doc, { agent: 'Tú', summary: 'fixture', nodeIds: [] });
    const entries: PresenceEntry[] = [];
    const report = createPresenceReporter(store, entry => entries.push(entry));
    await report('getNodes', { agent: 'Codex', docId, ids: ['title', 'button', 'loose'] }, {});
    assert.deepEqual(entries[0]?.frameIds, ['screen-a', 'screen-b']);
    assert.equal(entries[0]?.frameId, 'screen-a');
    assert.equal(entries[0]?.reading, true);
    await report('screenshot', { agent: 'Codex', docId, page: page.id }, {});
    assert.deepEqual(entries[1]?.frameIds, ['screen-a', 'screen-b'], 'una captura de página mira sus raíces visibles');
    await report('batch', { agent: 'Codex', docId }, { changed: ['button'] });
    assert.deepEqual(entries[2]?.frameIds, ['screen-b']);
    assert.equal(entries[2]?.reading, false);
    assert.ok(entries[2]!.expiresAt! - entries[0]!.expiresAt! > 3000, 'una lectura caduca antes que una edición');
    await store.flush();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('la clave del proceso distingue etiquetas truncadas y conserva las firmas de equipo y antiguas', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jav-presence-'));
  try {
    const store = new DocStore(dir);
    await store.init();
    const entries: PresenceEntry[] = [];
    const report = createPresenceReporter(store, entry => entries.push(entry));
    const label = 'x'.repeat(60);
    const first = '00000000-0000-4000-8000-000000000001';
    const second = '00000000-0000-4000-8000-000000000002';
    await report('getNodes', { agent: label + 'A', presenceSessionId: first }, {});
    await report('getNodes', { agent: label + 'B', presenceSessionId: second }, {});
    assert.deepEqual(entries.map(e => e.agent), [label, label]);
    assert.deepEqual(entries.map(e => e.sessionId), [first, second]);
    const participant = 'participant-1 · Diseñador';
    await report('getNodes', { agent: participant, chat: true, presenceSessionId: first }, {});
    await report('getNodes', { agent: 'mcp:' + first }, {});
    await report('getNodes', { agent: 'Jav Agent', presenceSessionId: {} }, {});
    assert.deepEqual(entries.slice(2).map(e => [e.agent, 'sessionId' in e]), [
      [participant, false], ['mcp:' + first, false], ['Jav Agent', false],
    ]);
    assert.equal(new Set(entries.map(presenceKey)).size, 5);
    await report('batch', { agent: 'Tú', presenceSessionId: first }, { changed: ['a'] });
    assert.equal(entries.length, 5);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('el cupo de presencia admite renovaciones y libera sesiones al vencer su propio plazo', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'jav-presence-'));
  try {
    const store = new DocStore(dir);
    await store.init();
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    const entries: PresenceEntry[] = [];
    const report = createPresenceReporter(store, entry => entries.push(entry));
    const session = (n: number) => '00000000-0000-4000-8000-' + n.toString(16).padStart(12, '0');
    const read = (n: number) => report('getNodes', { agent: 'Jav Agent', presenceSessionId: session(n) }, {});
    for (let i = 0; i <= MAX_PRESENCE_ENTRIES; i++) await read(i);
    assert.deepEqual(entries.map(e => e.sessionId), Array.from({ length: MAX_PRESENCE_ENTRIES }, (_, i) => session(i)));
    now += 7000;
    await read(0);
    assert.equal(entries.length, MAX_PRESENCE_ENTRIES + 1);
    assert.equal(entries.at(-1)?.sessionId, session(0));
    now += 1000;
    await read(MAX_PRESENCE_ENTRIES);
    assert.equal(entries.at(-1)?.sessionId, session(MAX_PRESENCE_ENTRIES));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('el índice de escaneo distingue páginas, instancias, ancestros ocultos y revisiones', async () => {
  const { scanTargets } = await import('../../../src/server/agents/presence.ts');
  const { blankDocument } = await import('../../../src/core/library/starter.ts');
  const doc = blankDocument('Dos páginas');
  const first = doc.pages[0]!;
  first.children = [
    { id: 'symbol', type: 'frame', reusable: true, children: [{ id: 'label', type: 'text', text: 'Hola' }] },
    { id: 'hidden', type: 'frame', visible: false, children: [{ id: 'nested', type: 'frame' }] },
    { id: 'hidden-text', type: 'frame', children: [{ id: 'invisible', type: 'text', visible: false }] },
    { id: 'a', type: 'frame', children: [{ id: 'inner', type: 'frame' }] },
  ];
  doc.pages.push({ id: 'another', name: 'Otra', children: [{ id: 'instance', type: 'instance', ref: 'symbol' }] });
  const targets = scanTargets(doc, ['nested', 'invisible', 'inner', 'a', 'instance/label', 'instance/falso']);
  assert.deepEqual(targets.frameTargets, [{ pageId: first.id, frameId: 'a' }, { pageId: 'another', frameId: 'instance' }]);
  assert.deepEqual(targets.nodeIds, ['inner', 'a', 'instance/label']);
  const next = cloneDocumentData(doc);
  next.pages[0]!.children = Array.from({ length: 50 }, (_, i) => ({ id: 'frame' + i, type: 'frame' }));
  assert.deepEqual(scanTargets(next, ['a']).frameIds, []);
  const many = scanTargets(next, next.pages[0]!.children.map(n => n.id));
  assert.equal(many.nodeIds.length, 40);
  assert.equal(many.frameIds.length, 12);
});

test('las capturas solapadas reservan la identidad hasta el último cierre', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const { blankDocument } = await import('../../../src/core/library/starter.ts');
  const target = { doc: blankDocument('Cupo'), docId: 'd', ids: [] };
  const entries: PresenceEntry[] = [];
  const report = createPresenceReporter({} as DocStore, () => {}, { publish: e => entries.push(e) });
  const start = (agent: string) => report.beginRead('screenshot', { agent }, target);
  const a = start('A')!, b = start('A')!;
  for (let i = 1; i < MAX_PRESENCE_ENTRIES; i++) assert.ok(start(String(i)));
  t.mock.timers.tick(9000);
  assert.equal(start('Nuevo'), undefined);
  a('done');
  t.mock.timers.tick(9000);
  assert.equal(start('Nuevo'), undefined);
  b('error');
  t.mock.timers.tick(2000);
  assert.ok(start('Nuevo'));
  assert.deepEqual(entries.filter(e => e.agent === 'A').map(e => e.scan?.phase), ['start','start','done','error']);
});
