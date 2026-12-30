import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JavDocument, JavNode } from '../../../../src/core/model/types.ts';
import {
  PRESET_LIMITS, mappingKey, presetFromCurrent, readPresetStore, removePreset, reviewPreset, savePreset, writePresetStore,
} from '../../../../src/editor/features/handoff/handoffPresets.ts';

const frame: JavNode = {
  id: 'f', type: 'frame', name: 'Checkout',
  devRequirements: [{ id: 'r1', text: 'CTA visible', layer: 'cta' }],
  children: [{ id: 'cta', type: 'instance', ref: 'btn' }, { id: 'btn', type: 'frame', codeConnect: { module: '@/ui/button', export: 'Button', props: {}, slots: {} } }],
};
const doc = { version: 2, pages: [{ id: 'p', name: 'P', children: [frame] }], variables: {} } as unknown as JavDocument;

test('guarda solo valores sugeridos acotados: sin rutas, recibos, aceptaciones ni proveedor', () => {
  const p = presetFromCurrent({ name: '  Checkout\nweb ', docId: 'd1', frame, format: 'react-tailwind', id: 'x1' });
  assert.deepEqual(Object.keys(p).sort(), ['checklist', 'format', 'id', 'mappingKey', 'name', 'root'].sort());
  assert.equal(p.name, 'Checkout web');
  assert.deepEqual(p.checklist, ['CTA visible']);
  assert.deepEqual(p.root, { docId: 'd1', frameId: 'f' });
  const raw = writePresetStore(savePreset({ presets: [], corrupt: false }, p));
  assert.ok(!/module|button|accepted|receipt|consumer|provider/i.test(raw), raw);
});

test('lectura: corrupto, otra versión o fuera de límites se descarta y se avisa, nunca se aplica', () => {
  assert.deepEqual(readPresetStore(null), { presets: [], corrupt: false });
  for (const raw of ['{', '[]', '{"version":9,"presets":[]}', JSON.stringify({ version: 1, presets: [{ id: 'a', name: 'x', format: 'rm -rf', checklist: [] }] }), 'x'.repeat(PRESET_LIMITS.bytes + 1)]) {
    const s = readPresetStore(raw);
    assert.equal(s.corrupt, true, raw.slice(0, 40));
    assert.equal(s.presets.length, 0);
  }
  const bad = readPresetStore(JSON.stringify({ version: 1, presets: [{ id: 'a', name: 'ok', format: 'html-css', checklist: ['a\u0007b'], mappingKey: '0' }] }));
  assert.equal(bad.corrupt, true);
  const extra = readPresetStore(JSON.stringify({ version: 1, presets: [{ id: 'a', name: 'ok', format: 'html-css', checklist: [], mappingKey: '0', token: 's3cr3t' }] }));
  assert.equal(extra.corrupt, true, 'claves desconocidas no se aceptan');
});

test('tope de presets y nombres; guardar con el mismo nombre sustituye', () => {
  let s = { presets: [] as ReturnType<typeof presetFromCurrent>[], corrupt: false };
  for (let i = 0; i < PRESET_LIMITS.presets + 3; i++) s = savePreset(s, presetFromCurrent({ name: `P${i}`, docId: 'd', frame, format: 'html-css', id: `i${i}` }));
  assert.equal(s.presets.length, PRESET_LIMITS.presets);
  s = savePreset(s, presetFromCurrent({ name: 'p11', docId: 'd', frame, format: 'react-tailwind', id: 'nuevo' }));
  assert.equal(s.presets.filter((p) => p.name.toLowerCase() === 'p11').length, 1);
  assert.equal(removePreset(s, 'nuevo').presets.some((p) => p.id === 'nuevo'), false);
  assert.deepEqual(readPresetStore(writePresetStore(s)).presets, s.presets);
});

test('revisión: misma raíz y mapeos vigentes; checklist igual no propone ops', () => {
  const p = presetFromCurrent({ name: 'A', docId: 'd1', frame, format: 'react-tailwind', id: 'a' });
  const r = reviewPreset(p, { docId: 'd1', frame, format: 'html-css', doc });
  assert.equal(r.root, 'same');
  assert.equal(r.mappings, 'same');
  assert.equal(r.formatChange, true);
  assert.equal(r.checklistOps, null);
});

test('revisión: raíz/documento/mapeos obsoletos se señalan y la raíz actual prevalece', () => {
  const p = presetFromCurrent({ name: 'A', docId: 'd1', frame, format: 'html-css', id: 'a' });
  const other: JavNode = { ...frame, id: 'g', children: [], devRequirements: undefined };
  const r = reviewPreset(p, { docId: 'd2', frame: other, format: 'html-css', doc });
  assert.equal(r.root, 'other');
  assert.equal(r.mappings, 'changed');
  assert.ok(r.checklistOps, 'propone escribir el checklist solo tras confirmar');
  assert.equal(r.checklistOps!.id, 'g', 'el destino es siempre la raíz actual, nunca la guardada');
  assert.equal(r.checklistOps!.expectedRequirements, 'null');
  assert.deepEqual(r.checklistOps!.props.devRequirements, [{ id: 'r1', text: 'CTA visible' }], 'sin capas: los ids de capa no viajan');
  assert.equal(r.invalidatesChecks, false);
});

test('aplicar checklist sobre requisitos distintos invalida las comprobaciones humanas y lo dice', () => {
  const p = { ...presetFromCurrent({ name: 'A', docId: 'd1', frame, format: 'html-css', id: 'a' }), checklist: ['Otro'] };
  const r = reviewPreset(p, { docId: 'd1', frame, format: 'html-css', doc });
  assert.equal(r.invalidatesChecks, true);
  assert.equal(r.checklistOps!.expectedRequirements, JSON.stringify(frame.devRequirements));
  const empty = reviewPreset({ ...p, checklist: [] }, { docId: 'd1', frame, format: 'html-css', doc });
  assert.equal(empty.checklistOps, null, 'un preset sin checklist nunca borra los requisitos');
});

test('mappingKey depende de las conexiones alcanzables del frame', () => {
  assert.notEqual(mappingKey(frame, doc), mappingKey({ ...frame, children: [] }, doc));
});
