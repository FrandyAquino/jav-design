import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createPresenceReporter, type PresenceEntry } from '../../../src/server/agents/presence.ts';
import { DocStore } from '../../../src/server/storage/documents.ts';
import { cloneDocumentData } from '../../../src/core/model/clone.ts';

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
