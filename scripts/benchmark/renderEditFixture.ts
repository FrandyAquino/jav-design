import assert from 'node:assert/strict';
import { blankDocument } from '../../src/core/library/starter.ts';
import type { JavDocument, JavNode } from '../../src/core/model/types.ts';
import { walk } from '../../src/core/model/tree.ts';

/** Solo cantidades de la carga local: ningún texto, diseño o asset de la persona. */
export function mixedRenderEditFixture(): { doc: JavDocument; renderedNodes: number; sourceNodes: number } {
  const doc = blankDocument('Carga mixta sintética');
  doc.themes = [{ id: 'mode', name: 'Modo', modes: [{ id: 'light', name: 'Claro' }, { id: 'dark', name: 'Oscuro' }] }];
  doc.variables = { tone: { type: 'color', value: '#123456', axis: 'mode', values: { dark: '#abcdef' } } };
  const text = (id: string): JavNode => ({ id, type: 'text', text: 'Texto sintético del diseño', width: 160, height: 20, fontSize: 12, fontFamily: 'Roboto', color: '$tone' });
  const icon = (id: string): JavNode => ({ id, type: 'icon', icon: 'check', width: 16, height: 16, color: '$tone' });
  const components: JavNode[] = Array.from({ length: 425 }, (_, i) => ({
    id: `component-${i}`, type: 'frame', reusable: true, width: 180, height: 28, layout: 'horizontal', gap: 2,
    children: [text(`part-${i}-0`), icon(`part-${i}-1`)],
  }));
  const leaves: JavNode[] = [];
  const ordinary: JavNode[] = [
    ...Array.from({ length: 4373 }, (_, i) => text(`text-${i}`)),
    ...Array.from({ length: 670 }, (_, i) => icon(`icon-${i}`)),
    ...Array.from({ length: 427 }, (_, i): JavNode => ({ id: `rect-${i}`, type: 'rect', width: 16, height: 16, fill: '$tone' })),
    ...Array.from({ length: 381 }, (_, i): JavNode => ({ id: `ellipse-${i}`, type: 'ellipse', width: 16, height: 16, fill: '$tone' })),
  ];
  let instance = 0;
  for (let i = 0; i < ordinary.length; i++) {
    if (i % 11 === 0 && instance < 496) {
      leaves.push({ id: `item-${instance}`, type: 'instance', ref: `component-${instance % 425}` });
      instance++;
    }
    leaves.push(ordinary[i]!);
  }
  assert.equal(instance, 496);
  let frames = 0;
  const wrap = (child: JavNode): JavNode => {
    const i = frames++;
    return { id: `container-${i}`, type: 'frame', width: 180, height: 28, fill: '#f8fafc',
      ...(i < 5327 ? { layout: 'horizontal' as const, gap: 2 } : {}),
      ...(i < 387 ? { shadow: { x: 0, y: 1, blur: 2, color: '#00000022' } } : {}),
      ...(i < 17 ? { blur: 1 } : {}), ...(i < 18 ? { backdropBlur: 1 } : {}), children: [child] };
  };
  const branches = leaves.map((leaf, i) => i < 784 ? wrap(wrap(leaf)) : wrap(leaf));
  assert.equal(frames, 7131);
  // Primera raíz: 642 ramas de tres nodos + dos de dos = 1931 contando la raíz.
  const first = [...branches.splice(0, 642), ...branches.splice(142, 2)];
  const groups = [first, ...Array.from({ length: 15 }, () => [] as JavNode[])];
  branches.forEach((branch, i) => groups[1 + i % 15]!.push(branch));
  doc.pages[0]!.children = groups.map((children, i) => ({ id: i ? `root-${i}` : 'root', type: 'frame', x: i % 4 * 620, y: Math.floor(i / 4) * 760, width: 600, height: 720, clip: true,
    children: children.map((node, j) => ({ ...node, x: j % 3 * 190, y: Math.floor(j / 3) * 32 })) }));
  doc.pages.push({ id: 'other', name: 'Componentes', children: [
    { id: 'foreign', type: 'frame', width: 10, height: 10 },
    { id: 'library', type: 'frame', width: 1200, height: 800, clip: true, children: components },
  ] });
  let sourceNodes = 0;
  for (const page of doc.pages) walk(page.children, () => { sourceNodes++; });
  assert.equal(sourceNodes, 14771);
  return { doc, sourceNodes, renderedNodes: 14486 };
}
