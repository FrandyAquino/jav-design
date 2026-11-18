import assert from 'node:assert/strict';
import { test } from 'node:test';
import { transformSync } from 'esbuild';
import { blankDocument } from '../../../src/core/library/starter.ts';
import type { JavNode } from '../../../src/core/model/types.ts';
import { chartSvg } from '../../../src/core/render/chart.ts';
import { exportCode } from '../../../src/core/export/code.ts';

function chart(kind: 'bar' | 'line' = 'bar'): JavNode {
  const values = Array.from({ length: 8 }, (_, i) => `s${i}`);
  return { id: 'chart', type: 'frame', width: 'fill', height: 320, chart: { kind, format: 'csv', label: 'label', values,
    source: ['label,' + values.join(','), ...Array.from({ length: 500 }, (_, i) => [i, ...values.map((_, s) => (i - 250) * (s + 1))].join(','))].join('\n') } };
}
test('500 rows and eight series retain every mark in eight bounded SVG paths', () => {
  for (const kind of ['bar', 'line'] as const) {
    const svg = chartSvg(chart(kind));
    assert.equal((svg.match(/data-series=/g) ?? []).length, 8);
    assert.ok((svg.match(/<(?:path|text|line|svg)\b/g) ?? []).length < 40);
    if (kind === 'bar') assert.equal((svg.match(/Z/g) ?? []).length, 4000);
    else assert.equal((svg.match(/ L/g) ?? []).length, 8 * 499);
    assert.match(svg, /width="100%" height="100%"/);
    assert.match(svg, /preserveAspectRatio="none"/);
    assert.doesNotMatch(svg, /NaN|Infinity/);
  }
});
test('responsive charts and linked tables preserve SVG and href in all code formats', () => {
  const doc = blankDocument('charts');
  const c = chart(); c.chart!.source = 'label,s0\n"<script>{name}</script>",1'; c.chart!.values = ['s0'];
  doc.pages[0]!.children.push({ id: 'root', type: 'frame', width: 800, height: 600, layout: 'vertical', responsive: { enabled: true }, children: [c,
    { id: 'table', type: 'table', href: 'https://example.com/table', table: { columns: [1], rows: [['A']], header: false } }] });
  for (const format of ['html-css', 'html-tailwind', 'react-tailwind'] as const) {
    const out = exportCode(doc, { ids: ['root'] }, format);
    assert.match(out.code, /https:\/\/example.com\/table/);
    assert.match(out.code, /preserveAspectRatio="none"/);
    assert.match(out.code, /width="100%" height="100%"/);
    if (format === 'react-tailwind') assert.doesNotThrow(() => transformSync(out.code, { loader: 'tsx' }));
    else { assert.doesNotMatch(out.code, /<script>\{name\}/); assert.match(out.code, /&lt;script&gt;/); }
  }
});

test('chart labels request the font used by the compact SVG', async () => {
  const { documentFontUsage } = await import('../../../src/core/export/fonts.ts');
  const { usedFonts } = await import('../../../src/core/render/typography.ts');
  const doc = blankDocument('fonts'); doc.pages[0]!.children.push(chart());
  assert.ok(documentFontUsage(doc).get('Inter')?.normal.has(400));
  assert.ok(usedFonts(doc).get('Inter')?.weights.has(400));
});

test('zero and extreme finite values produce finite SVG coordinates and a visible single line point', () => {
  const node = chart('line'); node.chart!.values = ['value'];
  for (const source of ['label,value\nZero,0', 'label,value\nHigh,1e308\nLow,-1e308']) {
    node.chart!.source = source;
    const svg = chartSvg(node);
    assert.doesNotMatch(svg, /NaN|Infinity/);
    if (source.includes('Zero')) assert.match(svg, /h4 v4 h-4 Z/);
  }
});
