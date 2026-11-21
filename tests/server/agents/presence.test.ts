import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createPresenceReporter, type PresenceEntry } from '../../../src/server/agents/presence.ts';
import { DocStore } from '../../../src/server/storage/documents.ts';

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
