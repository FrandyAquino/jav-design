import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseChartData, chartSeries } from '../../../src/core/model/chart.ts';

test('CSV conserva campos entrecomillados y saltos', () => {
  assert.deepEqual(parseChartData('csv', 'nombre,valor\r\n"a,b",-2\r\n"dos\nlineas",0'), { columns: ['nombre', 'valor'], rows: [['a,b', '-2'], ['dos\nlineas', '0']] });
});
test('JSON y CSV producen series numéricas equivalentes', () => {
  const chart = { format: 'json' as const, source: '[{"mes":"Enero","total":-2},{"mes":"Febrero","total":0}]', label: 'mes', values: ['total'], kind: 'bar' as const };
  assert.deepEqual(chartSeries(chart), { labels: ['Enero', 'Febrero'], series: [{ name: 'total', values: [-2, 0] }] });
});
test('rechaza números vacíos, filas irregulares y cabeceras duplicadas', () => {
  assert.throws(() => parseChartData('csv', 'a,a\n1,2'), /columnas/);
  assert.throws(() => parseChartData('csv', 'a,b\n1'), /columnas/);
  assert.throws(() => chartSeries({ format: 'csv', source: 'a,b\nx,', label: 'a', values: ['b'], kind: 'line' }), /numérico/);
});

test('fuente con cero, un punto y extremos finitos se proyecta sin geometría NaN', async () => {
  const { projectChart } = await import('../../../src/core/render/chart.ts');
  for (const source of ['a,b\nx,0', 'a,b\nx,1e308\ny,-1e308']) {
    const node = projectChart({ id: 'c', type: 'frame', chart: { format: 'csv', source, label: 'a', values: ['b'], kind: 'bar' } });
    const visit = (value: unknown): void => {
      if (typeof value === 'number') assert.ok(Number.isFinite(value));
      else if (value && typeof value === 'object') Object.values(value).forEach(visit);
    };
    visit(node);
  }
});
