import assert from 'node:assert/strict';
import { test } from 'node:test';
import { starterDocument } from '../../../src/core/library/starter.ts';
import { exportHtml } from '../../../src/core/export/exportHtml.ts';
import { validateDocument } from '../../../src/core/model/schema.ts';
import {
  cellRoot, classifyOverflow, COMPARE_LIMITS, compareModes, contrastRatio, defaultCompareModes, evaluateContrast,
  parseCssColor, planComparison, thumbScale,
} from '../../../src/core/model/responsiveCompare.ts';
import type { JavDocument, JavNode } from '../../../src/core/model/types.ts';

function fixture(): JavDocument {
  const doc = starterDocument();
  doc.themes = [{ ...doc.themes![0]!, modes: [...doc.themes![0]!.modes, { id: 'alto', name: 'Alto contraste' }] }];
  doc.pages[0]!.children = [
    { id: 'web', type: 'frame', x: 40, y: 80, responsive: { enabled: true }, width: 1440, layout: 'horizontal', gap: 24,
      breakpoints: { tablet: { layout: 'vertical' }, mobile: { padding: 0 } },
      children: [{ id: 'banda', type: 'frame', width: 600, height: 40, breakpoints: { tablet: { width: 700 } } },
        { id: 'pin', type: 'frame', width: 10, height: 10, theme: { modo: 'claro' } }] },
    { id: 'fija', type: 'frame', x: 2000, y: 0, width: 1200, height: 800 },
  ];
  return validateDocument(doc);
}
const root = (doc: JavDocument, id: string) => doc.pages[0]!.children.find((n) => n.id === id)! as JavNode;

test('plan: tres anchos de perfil × hasta dos modos, nunca más de seis vistas', () => {
  const doc = fixture();
  assert.equal(compareModes(doc).length, 3);
  const modes = defaultCompareModes(doc);
  assert.deepEqual(modes.map((m) => m.modeId), ['claro', 'oscuro']);
  const cells = planComparison(doc, modes);
  assert.equal(cells.length, COMPARE_LIMITS.maxCells);
  assert.deepEqual([...new Set(cells.map((c) => c.width))], [1440, 768, 390]);
  assert.throws(() => planComparison(doc, compareModes(doc)), /como mucho 2/);
  assert.throws(() => planComparison(doc, [{ axisId: 'modo', modeId: 'borrado', label: 'x' }]), /ya no existe/);
  assert.equal(planComparison({ themes: undefined }, []).length, 3);
});

test('raíz responsive: el mismo resolver por perfil; nada nuevo ni persistente', () => {
  const doc = fixture(), before = JSON.stringify(doc), html = exportHtml(doc);
  const [desktop, , tablet, , mobile] = planComparison(doc, defaultCompareModes(doc));
  const t = cellRoot(doc, root(doc, 'web'), tablet!);
  assert.equal(t.responsive, true);
  assert.equal(t.root.width, 768);
  assert.equal(t.root.layout, 'vertical');
  assert.equal(t.root.children![0]!.width, 700);
  assert.deepEqual(t.root.theme, { modo: 'claro' });
  assert.deepEqual(t.pinnedTheme, ['pin']);
  assert.equal(cellRoot(doc, root(doc, 'web'), mobile!).root.padding, 0);
  assert.equal(cellRoot(doc, root(doc, 'web'), desktop!).root.width, 1440);
  assert.equal(t.root.x, 0);
  // Cero ops: el documento y la exportación de referencia no cambian.
  assert.equal(JSON.stringify(doc), before);
  assert.equal(exportHtml(doc), html);
});

test('raíz fija: conserva la geometría diseñada y declara el recorte del viewport', () => {
  const doc = fixture(), before = JSON.stringify(doc);
  const cells = planComparison(doc, []);
  const [desktop, tablet, mobile] = cells.map((c) => cellRoot(doc, root(doc, 'fija'), c));
  for (const c of [desktop!, tablet!, mobile!]) { assert.equal(c.root.width, 1200); assert.equal(c.responsive, false); }
  assert.deepEqual([desktop!.viewportClip, tablet!.viewportClip, mobile!.viewportClip], [0, 432, 810]);
  assert.equal(JSON.stringify(doc), before);
});

test('tope de capas antes de montar', () => {
  const doc = fixture();
  const big = { id: 'big', type: 'frame', width: 100, children: Array.from({ length: COMPARE_LIMITS.maxNodes }, (_, i) => ({ id: `n${i}`, type: 'frame' })) } as JavNode;
  assert.throws(() => cellRoot(doc, big, planComparison(doc, [])[0]!), /como mucho/);
});

test('desbordamiento estrecho sembrado: capa fuera, texto que no cabe y viewport', () => {
  const findings = classifyOverflow(390, 390, [
    { id: 'banda', name: 'Banda', left: 0, right: 700 },
    { id: 'ok', name: 'Ok', left: 0, right: 390.5 },
    { id: 'titulo', name: 'Título', left: 0, right: 300, textOverflow: true },
  ]);
  assert.deepEqual(findings, [{ kind: 'outside', id: 'banda', name: 'Banda', px: 310 }, { kind: 'text', id: 'titulo', name: 'Título' }]);
  assert.deepEqual(classifyOverflow(1200, 390, [], 810)[0], { kind: 'viewport', px: 810, source: 'diseño' });
  assert.deepEqual(classifyOverflow(500, 390, [])[0], { kind: 'viewport', px: 110, source: 'medido' });
});

test('contraste: falla en el modo alterno, pasa en el claro y no inventa con fondos no sólidos', () => {
  const base = { id: 't', name: 'Texto', fontSize: 14, fontWeight: 400 };
  assert.equal(evaluateContrast({ ...base, color: 'rgb(17, 17, 17)', backgrounds: ['rgb(255, 255, 255)'] }), null);
  const dark = evaluateContrast({ ...base, color: 'rgb(40, 40, 40)', backgrounds: ['rgb(255, 255, 255)', 'rgb(24, 24, 24)'] });
  assert.equal(dark?.kind, 'fail');
  assert.equal(dark?.kind === 'fail' && dark.required, 4.5);
  assert.equal(evaluateContrast({ ...base, fontSize: 32, color: 'rgb(118, 118, 118)', backgrounds: ['rgb(255, 255, 255)'] }), null);
  assert.equal(evaluateContrast({ ...base, color: 'rgb(0,0,0)', backgrounds: [null] })?.kind, 'unknown');
  assert.equal(evaluateContrast({ ...base, color: 'rgb(0,0,0)', backgrounds: ['rgba(255, 255, 255, 0.5)'] })?.kind, 'unknown');
  assert.equal(evaluateContrast({ ...base, color: 'oklch(0.5 0 0)', backgrounds: ['rgb(255,255,255)'] })?.kind, 'unknown');
  assert.equal(Math.round(contrastRatio(parseCssColor('rgb(0 0 0)')!, parseCssColor('rgb(255 255 255 / 100%)')!)), 21);
});

test('miniatura acotada', () => {
  assert.equal(thumbScale(1440, 900), 480 / 1440);
  assert.equal(thumbScale(200, 100), 1);
  assert.equal(thumbScale(390, 100000), 480 / COMPARE_LIMITS.maxRasterHeight);
});
