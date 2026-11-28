import { blankDocument } from '../../src/core/library/starter.ts';
import type { JavDocument, JavNode } from '../../src/core/model/types.ts';
import { walk } from '../../src/core/model/tree.ts';

/**
 * Forma de los documentos de trabajo reales (solo recuentos y estructura, ningún texto ni diseño de la persona):
 * raíces de 1280 de ancho con auto layout vertical y alto hug, secciones y filas de tarjetas con flex anidado
 * fill/hug y sombras ocasionales. Los fixtures de `fixtures.ts` y `renderEditFixture.ts` usan hijos absolutos en
 * raíces fijas con recorte, y por eso no ejercitan el culling de raíces hug (plan 2026-11-28 · C2).
 */
export interface PagesFixtureOptions {
  roots?: number;
  sectionsPerRoot?: number;
  /** Nodos con `backdropBlur` repartidos por las tarjetas (los documentos reales tienen 0 o 18). */
  backdropBlur?: number;
}

export function pagesFixture(opts: PagesFixtureOptions = {}): { doc: JavDocument; nodes: number; largestRoot: number } {
  const roots = opts.roots ?? 7;
  const sectionsPerRoot = opts.sectionsPerRoot ?? 28;
  let blurLeft = opts.backdropBlur ?? 0;
  const doc = blankDocument('Páginas sintéticas');
  let n = 0;
  const id = (prefix: string) => `${prefix}-${n++}`;
  const text = (value: string, extra: Partial<JavNode> = {}): JavNode =>
    ({ id: id('text'), type: 'text', text: value, fontSize: 14, color: '#1f2937', ...extra }) as JavNode;
  const card = (shadow: boolean): JavNode => {
    const blur = blurLeft > 0 && shadow;
    if (blur) blurLeft--;
    return {
      id: id('card'), type: 'frame', width: 'fill', layout: 'vertical', gap: 8, padding: 12, fill: '#ffffff', radius: 8,
      stroke: { color: '#e5e7eb', width: 1 },
      ...(shadow ? { shadow: { x: 0, y: 2, blur: 8, color: '#00000022' } } : {}),
      ...(blur ? { backdropBlur: 8 } : {}),
      children: [
        { id: id('icon'), type: 'icon', icon: 'check', width: 16, height: 16, color: '#4f46e5' },
        text('Título de la tarjeta sintética', { width: 'fill', fontSize: 16 }),
        { id: id('row'), type: 'frame', layout: 'horizontal', gap: 6, children: [
          text('Etiqueta'), { id: id('dot'), type: 'frame', width: 8, height: 8, fill: '#22c55e', radius: 4 }, text('Estado'),
        ] },
        text('Texto sintético que ocupa varias líneas dentro de la tarjeta para forzar el ajuste de línea del navegador.', { width: 'fill' }),
      ],
    } as JavNode;
  };
  const section = (i: number): JavNode => ({
    id: id('section'), type: 'frame', width: 'fill', layout: 'vertical', gap: 12, padding: 24, fill: i % 2 ? '#f8fafc' : '#ffffff',
    children: [
      text('Sección sintética', { width: 'fill', fontSize: 24 }),
      ...[0, 1].map((r): JavNode => ({
        id: id('cards'), type: 'frame', width: 'fill', layout: 'horizontal', gap: 12,
        children: [0, 1, 2, 3].map((c) => card((i + r + c) % 9 === 0)),
      }) as JavNode),
    ],
  }) as JavNode;
  doc.pages[0]!.children = Array.from({ length: roots }, (_, r): JavNode => ({
    id: `root-${r}`, type: 'frame', name: `Página ${r + 1}`, x: r * 1400, y: 0, width: 1280, layout: 'vertical', fill: '#ffffff',
    children: Array.from({ length: sectionsPerRoot }, (_, i) => section(i)),
  }) as JavNode);
  let nodes = 0;
  let largestRoot = 0;
  for (const root of doc.pages[0]!.children) {
    let inRoot = 0;
    walk([root], () => { inRoot++; });
    nodes += inRoot;
    largestRoot = Math.max(largestRoot, inRoot);
  }
  return { doc, nodes, largestRoot };
}
