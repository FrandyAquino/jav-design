import assert from 'node:assert/strict';
import test from 'node:test';
import { performanceFixture } from '../../../scripts/benchmark/performanceFixture.ts';
import { expandInstance, findResolved } from '../../../src/core/render/resolve.ts';
import { walk } from '../../../src/core/model/tree.ts';

test('fixture independiente de archivos personales mantiene 20 raíces y 600 instancias expandibles', () => {
  const doc = performanceFixture(), roots = doc.pages[1]!.children;
  assert.equal(roots.length, 20);
  let instances = 0, expanded = 0;
  walk(roots, node => {
    assert.equal(node.locked, undefined);
    if (node.type === 'instance') {
      instances++;
      const subtree = expandInstance(doc, node);
      assert.ok(subtree);
      walk([subtree], () => { expanded++; });
    }
  });
  assert.equal(instances, 600);
  assert.equal(expanded, 2400);
  for (const count of [5, 10, 20]) assert.equal(new Set(roots.slice(0, count).map(node => node.id)).size, count);
  assert.equal(findResolved(doc, 'perf-instance-19-29/perf-text')?.text, 'Dato 30');
  assert.equal(/https?:|attachment:|data:/.test(JSON.stringify(doc)), false);
});
test('fixture repetible y documentos independientes entre ejecuciones', () => {
  const first = performanceFixture(), second = performanceFixture();
  assert.deepEqual(first, second);
  first.pages[1]!.children[0]!.name = 'Cambio';
  assert.equal(second.pages[1]!.children[0]!.name, 'Pantalla 1');
});
