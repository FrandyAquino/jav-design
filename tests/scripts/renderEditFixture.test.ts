import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mixedRenderEditFixture } from '../../scripts/benchmark/renderEditFixture.ts';
import { validateDocument } from '../../src/core/model/schema.ts';
import { walk } from '../../src/core/model/tree.ts';

test('fixture mixta reproduce cantidades estructurales con datos sintéticos válidos', () => {
  const { doc, sourceNodes } = mixedRenderEditFixture();
  validateDocument(doc);
  const counts: Record<string, number> = {};
  let components = 0, layout = 0, shadows = 0, blur = 0, backdrop = 0, largest = 0;
  for (const page of doc.pages) for (const root of page.children) {
    let size = 0;
    walk([root], node => {
      size++;
      counts[node.type] = (counts[node.type] ?? 0) + 1;
      if (node.reusable) components++;
      if (node.layout) layout++;
      if (node.shadow) shadows++;
      if (node.blur) blur++;
      if (node.backdropBlur) backdrop++;
    });
    largest = Math.max(largest, size);
  }
  assert.equal(sourceNodes, 14771);
  assert.deepEqual(counts, { frame: 7574, instance: 496, text: 4798, icon: 1095, rect: 427, ellipse: 381 });
  assert.equal(doc.pages.length, 2);
  assert.equal(doc.pages.reduce((sum, p) => sum + p.children.length, 0), 18);
  assert.deepEqual({ components, layout, shadows, blur, backdrop, largest }, { components: 425, layout: 5752, shadows: 387, blur: 17, backdrop: 18, largest: 1931 });
});
