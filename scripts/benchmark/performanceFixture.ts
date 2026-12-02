import { blankDocument } from '../../src/core/library/starter.ts';
import type { JavDocument, JavNode } from '../../src/core/model/types.ts';
import { validateDocument } from '../../src/core/model/schema.ts';

/** Carga determinista: 20 raíces editables, 600 instancias y 2400 nodos expandidos, sin recursos externos. */
export function performanceFixture(): JavDocument {
  const doc = blankDocument('Rendimiento interactivo sintético');
  doc.meta = { createdWith: 'Jav Design', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
  doc.pages[0]!.children = [{ id: 'perf-component', type: 'frame', reusable: true, width: 68, height: 24, layout: 'horizontal', gap: 3, children: [
    { id: 'perf-dot', type: 'rect', width: 8, height: 8, fill: '#5483aa' },
    { id: 'perf-copy', type: 'frame', width: 54, height: 20, children: [{ id: 'perf-text', type: 'text', text: 'Dato', width: 50, height: 18, fontSize: 10, color: '#222222' }] },
  ] }];
  // La página previa impide abaratar las consultas adelantando el contenido seleccionado.
  doc.pages.push({ id: 'perf-page', name: 'Carga editable', children: Array.from({ length: 20 }, (_, i): JavNode => ({
    id: `perf-root-${i}`, type: 'frame', name: `Pantalla ${i + 1}`, x: i % 5 * 280, y: Math.floor(i / 5) * 340,
    width: 240, height: 300, fill: '#f5f3ee', children: Array.from({ length: 30 }, (_, j): JavNode => ({
      id: `perf-instance-${i}-${j}`, type: 'instance', ref: 'perf-component', x: 10 + j % 3 * 74, y: 10 + Math.floor(j / 3) * 28,
      overrides: { 'perf-text': { text: `Dato ${j + 1}` } },
    })),
  })) });
  return validateDocument(doc);
}
