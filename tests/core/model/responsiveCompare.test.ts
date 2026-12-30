import assert from 'node:assert/strict';
import { test } from 'node:test';
import { starterDocument } from '../../../src/core/library/starter.ts';
import { exportHtml } from '../../../src/core/export/exportHtml.ts';
import { validateDocument } from '../../../src/core/model/schema.ts';
import {
  cellRoot, classifyOverflow, FALLBACK_FONT, COMPARE_LIMITS, compareModes, contrastRatio, defaultCompareModes, evaluateContrast,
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
  assert.throws(() => cellRoot(doc, big, planComparison(doc, [])[0]!), /más de 3000/);
});

test('el tope cuenta las instancias expandidas antes de montar (fija y responsive) y tolera referencias cíclicas', () => {
  const doc = fixture();
  const comp = { id: 'mil', type: 'frame', reusable: true, x: 9000, width: 10, children: Array.from({ length: 1000 }, (_, i) => ({ id: `m${i}`, type: 'frame' })) } as JavNode;
  const fixed = { id: 'muchas', type: 'frame', x: 0, y: 2000, width: 800, height: 600, children: [0, 1, 2, 3].map((i) => ({ id: `i${i}`, type: 'instance', ref: 'mil' })) } as JavNode;
  doc.pages[0]!.children.push(comp, fixed, { ...fixed, id: 'muchas-web', y: 4000, responsive: { enabled: true }, children: fixed.children!.map((c) => ({ ...c, id: `w${c.id}` })) });
  const [cell] = planComparison(doc, []);
  assert.throws(() => cellRoot(doc, fixed, cell!), /más de 3000 capas/);
  assert.throws(() => cellRoot(doc, root(doc, 'muchas-web'), cell!), /más de 3000 capas/);
  // Dos instancias (2003 capas) sí caben y la fija conserva su geometría y sus instancias sin expandir.
  const two = { ...fixed, id: 'dos', children: fixed.children!.slice(0, 2) } as JavNode;
  const ok = cellRoot(doc, two, cell!);
  assert.equal(ok.nodes, 2003);
  assert.equal(ok.root.width, 800);
  assert.equal(ok.root.children![0]!.children!.length, 1000);
  assert.equal(two.children![0]!.type, 'instance');
  // Ciclo A → B → A: el expansor corta la cadena y el recuento termina.
  doc.pages[0]!.children.push({ id: 'ca', type: 'frame', reusable: true, children: [{ id: 'ca-b', type: 'instance', ref: 'cb' }] } as JavNode, { id: 'cb', type: 'frame', reusable: true, children: [{ id: 'cb-a', type: 'instance', ref: 'ca' }] } as JavNode);
  const loop = { id: 'loop', type: 'frame', width: 100, children: [{ id: 'l1', type: 'instance', ref: 'ca' }] } as JavNode;
  assert.ok(cellRoot(doc, loop, cell!).nodes < 10);
});

test('sin peticiones nuevas: fuentes no cargadas pasan a la reserva por modo e imágenes no inline se omiten', () => {
  const doc = fixture();
  doc.variables!.letra = { type: 'string', value: 'Arial', axis: 'modo', values: { oscuro: 'Lobster' } } as never;
  const data = 'data:image/png;base64,iVBORw0KGgo=';
  const src = { id: 'rec', type: 'frame', width: 400, children: [
    { id: 'rec-t', type: 'text', text: 'Ω', fontFamily: '$letra' },
    { id: 'rec-img', type: 'image', src: 'attachment:abc', width: 10, height: 10 },
    { id: 'rec-ok', type: 'image', src: data, width: 10, height: 10 },
    { id: 'rec-fill', type: 'frame', width: 10, height: 10, fill: [{ type: 'image', src: 'https://x.test/a.png' }, { type: 'solid', color: '#fff' }] },
  ] } as unknown as JavNode;
  const [claro, oscuro] = planComparison(doc, defaultCompareModes(doc));
  const usable = (font: string) => !font.includes('"Lobster"');
  const light = cellRoot(doc, src, claro!, usable), dark = cellRoot(doc, src, oscuro!, usable);
  assert.deepEqual(light.fontFallbacks, []);
  assert.equal(light.root.children![0]!.fontFamily, '$letra');
  assert.deepEqual(dark.fontFallbacks, ['Lobster']);
  assert.equal(dark.root.children![0]!.fontFamily, FALLBACK_FONT);
  assert.equal(dark.imagesOmitted, 2);
  assert.equal(dark.root.children![1]!.src, undefined);
  assert.equal(dark.root.children![2]!.src, data);
  assert.equal(dark.root.children![3]!.fill, '#fff');
  assert.equal((src.children![1] as JavNode).src, 'attachment:abc');
  const hidden = cellRoot(doc, { ...src, children: [{ ...src.children![0]!, visible: false }] }, oscuro!, usable);
  assert.deepEqual(hidden.fontFallbacks, []);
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
  // Negro al 10 % sobre blanco no es 21:1: la opacidad (y la fusión, filtros o capas encima) quedan no evaluables.
  const faded = evaluateContrast({ ...base, color: 'rgb(0, 0, 0)', backgrounds: ['rgb(255, 255, 255)'], unsupported: 'opacidad o fusión en la capa o un antepasado' });
  assert.deepEqual(faded && { kind: faded.kind, reason: faded.kind === 'unknown' && faded.reason }, { kind: 'unknown', reason: 'opacidad o fusión en la capa o un antepasado' });
  assert.equal(Math.round(contrastRatio(parseCssColor('rgb(0 0 0)')!, parseCssColor('rgb(255 255 255 / 100%)')!)), 21);
});

test('miniatura acotada', () => {
  assert.equal(thumbScale(1440, 900), 480 / 1440);
  assert.equal(thumbScale(200, 100), 1);
  assert.equal(thumbScale(390, 100000), 480 / COMPARE_LIMITS.maxRasterHeight);
});

test('el gate comprueba la fuente CSS exacta del renderer en cada superficie', () => {
  const doc = fixture();
  doc.variables!.peso = { type: 'number', value: 400, axis: 'modo', values: { oscuro: 900 } } as never;
  const src = { id: 'tip', type: 'frame', width: 400, children: [
    { id: 'tip-t', type: 'text', text: 'Peso', fontFamily: 'Roboto', fontWeight: '$peso', fontStyle: 'italic' },
    { id: 'tip-p', type: 'path', width: 100, height: 20, fontWeight: 900, fontStyle: 'italic', pathText: { text: 'Curva', size: 14, font: 'Pacifico', color: '#000', offset: 0 }, paths: [], viewBox: [0, 0, 100, 20] },
  ] } as unknown as JavNode;
  const seen: string[] = [];
  const usable = (font: string) => { seen.push(font); return !font.includes('900 16px "Roboto"') && !font.includes('"Pacifico"'); };
  const [claro, oscuro] = planComparison(doc, defaultCompareModes(doc));
  assert.equal(cellRoot(doc, src, claro!, usable).root.children![0]!.fontFamily, 'Roboto');
  const dark = cellRoot(doc, src, oscuro!, usable);
  // Texto: cursiva, peso resuelto en el modo y la cadena completa con la reserva web del renderer.
  assert.ok(seen.includes('italic 900 16px "Roboto", "Inter Variable", system-ui, sans-serif'));
  // Trazado: el SVG solo fija la familia, así que se comprueba 400 normal aunque el nodo diga 900 cursiva.
  assert.ok(seen.includes('400 16px "Pacifico", "Inter Variable", system-ui, sans-serif'));
  assert.equal(dark.root.children![0]!.fontFamily, FALLBACK_FONT);
  assert.equal(dark.root.children![1]!.pathText!.font, FALLBACK_FONT);
  assert.deepEqual(dark.fontFallbacks.sort(), ['Pacifico', 'Roboto']);
  assert.deepEqual(dark.unevaluated, [{ id: 'tip-p', name: 'tip-p', kind: 'texto en trazado' }]);
});

test('familia inexistente con un glifo de un subconjunto web sin cargar: reserva o rechazo, nunca aceptar', () => {
  const doc = fixture();
  const src = { id: 'gl', type: 'frame', width: 100, children: [{ id: 'gl-t', type: 'text', text: 'Ωmega', fontFamily: 'NoExiste' }] } as unknown as JavNode;
  // Simula el navegador: "NoExiste" no tiene caras; la cadena cae a "Inter Variable", cuyo griego no está cargado.
  const interGreekLoaded = (loaded: boolean) => (font: string, text: string) => !/[Ͱ-Ͽ]/.test(text) || !font.includes('"Inter Variable"') || loaded;
  const [cell] = planComparison(doc, []);
  assert.throws(() => cellRoot(doc, src, cell!, interGreekLoaded(false)), /necesitaría descargar fuentes/);
  assert.equal(cellRoot(doc, src, cell!, interGreekLoaded(true)).root.children![0]!.fontFamily, 'NoExiste');
  // Si la cadena original no vale pero la de reserva sí, se usa la reserva.
  const onlyFallback = (font: string) => font.includes(`"${FALLBACK_FONT}"`);
  assert.equal(cellRoot(doc, src, cell!, onlyFallback).root.children![0]!.fontFamily, FALLBACK_FONT);
});

test('tabla: se comprueban los estilos reales de las celdas (400/600 normal), no el peso del nodo', () => {
  const doc = fixture();
  const table = { id: 'tab', type: 'frame', width: 100, children: [{ id: 'tab-t', type: 'table', name: 'Precios', fontFamily: 'Roboto', fontWeight: 700, table: { header: true, rows: [['Ω']] } }] } as unknown as JavNode;
  const fonts: string[] = [];
  // Roboto 700 está cargada; 400 no: con el peso del nodo daría por buena la tabla.
  const gated = cellRoot(doc, table, planComparison(doc, [])[0]!, (font) => { fonts.push(font); return !font.startsWith('400 16px "Roboto"'); });
  assert.deepEqual(fonts.slice(0, 2), ['400 16px "Roboto", sans-serif', '400 16px "Jav Reserva", sans-serif']);
  assert.equal(gated.root.children![0]!.fontFamily, FALLBACK_FONT);
  assert.deepEqual(gated.unevaluated, [{ id: 'tab-t', name: 'Precios', kind: 'tabla' }]);
  const chart = { id: 'gr', type: 'frame', width: 100, children: [{ id: 'gr-c', type: 'frame', chart: { type: 'bar', series: [] } }] } as unknown as JavNode;
  assert.throws(() => cellRoot(doc, chart, planComparison(doc, [])[0]!, (font) => !font.includes('Inter, sans-serif')), /gráfico.*necesitaría descargar fuentes/);
});

test('una capa con imagen omitida queda marcada para no dar por bueno el contraste encima', () => {
  const doc = fixture();
  const src = { id: 'fondo-img', type: 'frame', width: 300, fill: [{ type: 'image', src: '/u6-fondo.png' }, { type: 'solid', color: '#ffffff' }], children: [{ id: 'fondo-txt', type: 'text', text: 'Negro', color: '#000' }] } as unknown as JavNode;
  const gated = cellRoot(doc, src, planComparison(doc, [])[0]!);
  assert.deepEqual(gated.imageBacked, ['fondo-img']);
  assert.equal(gated.root.fill, '#ffffff');
});
