import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import DataNodeView from '../../../../src/editor/features/data/DataNodeView.tsx';
import { blankDocument } from '../../../../src/core/library/starter.ts';
import type { JavNode } from '../../../../src/core/model/types.ts';

test('grouped tables and charts restore hit targets on the real node root', () => {
  const doc = blankDocument('Data');
  const nodes: JavNode[] = [
    { id: 'table', type: 'table', table: { columns: [1], rows: [['One']], header: false } },
    { id: 'chart', type: 'frame', chart: { kind: 'bar', format: 'csv', label: 'label', values: ['value'], source: 'label,value\nOne,1' } },
  ];
  for (const node of nodes) {
    const html = renderToStaticMarkup(createElement(DataNodeView, { node, doc, parentLayout: 'group' }));
    assert.match(html.split('>')[0]!, /pointer-events:auto/);
    assert.match(html, /data-jav-data=""/);
    if (node.chart) { assert.match(html, /<svg/); assert.ok((html.match(/<div\b/g) ?? []).length <= 2); }
  }
});
