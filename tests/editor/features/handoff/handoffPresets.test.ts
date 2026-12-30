import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JavDocument, JavNode } from '../../../../src/core/model/types.ts';
import {
  PRESET_LIMITS, fitsLimit, mappingKey, roundTrips, presetFromCurrent, readPresetStore, removePreset, reviewPreset, savePreset, writePresetStore,
} from '../../../../src/editor/features/handoff/handoffPresets.ts';

const frame: JavNode = {
  id: 'f', type: 'frame', name: 'Checkout',
  devRequirements: [{ id: 'r1', text: 'CTA visible', layer: 'cta' }],
  children: [{ id: 'cta', type: 'instance', ref: 'btn' }, { id: 'btn', type: 'frame', reusable: true, codeConnect: { module: '@/ui/button', export: 'Button', props: {}, slots: {} } }],
};
const doc = { version: 2, pages: [{ id: 'p', name: 'P', children: [frame] }], variables: {} } as unknown as JavDocument;

test('guarda solo valores sugeridos acotados: sin rutas, recibos, aceptaciones ni proveedor', () => {
  const p = presetFromCurrent({ name: '  Checkout\nweb ', docId: 'd1', frame, format: 'react-tailwind', id: 'x1' });
  assert.deepEqual(Object.keys(p).sort(), ['checklist', 'format', 'id', 'mappingKey', 'name', 'root'].sort());
  assert.equal(p.name, 'Checkout web');
  assert.deepEqual(p.checklist, ['CTA visible']);
  assert.deepEqual(p.root, { docId: 'd1', frameId: 'f' });
  const raw = writePresetStore(savePreset({ presets: [], corrupt: false }, p)!);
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
  for (let i = 0; i < PRESET_LIMITS.presets + 3; i++) s = savePreset(s, presetFromCurrent({ name: `P${i}`, docId: 'd', frame, format: 'html-css', id: `i${i}` }))!;
  assert.equal(s.presets.length, PRESET_LIMITS.presets);
  s = savePreset(s, presetFromCurrent({ name: 'p11', docId: 'd', frame, format: 'react-tailwind', id: 'nuevo' }))!;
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

test('representación canónica: espacios exteriores válidos en el documento se recortan y la ida y vuelta es exacta', () => {
  const spaced: JavNode = { ...frame, devRequirements: [{ id: 'r1', text: '  CTA visible ' }] };
  const p = presetFromCurrent({ name: 'Esp', docId: 'd', frame: spaced, format: 'html-css', id: 'e' });
  assert.deepEqual(p.checklist, ['CTA visible']);
  const s = savePreset({ presets: [], corrupt: false }, p)!;
  assert.ok(s && roundTrips(s));
  assert.deepEqual(readPresetStore(writePresetStore(s)), s);
  assert.equal(reviewPreset(p, { docId: 'd', frame: spaced, format: 'html-css', doc }).checklistOps, null, 'el recorte no cuenta como cambio');
});

test('tope serializado real (UTF-8 y escapes): guardar que no cabe falla sin perder lo guardado', () => {
  const big = (i: number, ch: string) => ({ ...presetFromCurrent({ name: `G${i}`, docId: 'd', frame, format: 'html-css', id: `g${i}` }), checklist: Array.from({ length: 5 }, () => ch.repeat(240)) });
  let s = { presets: [] as ReturnType<typeof presetFromCurrent>[], corrupt: false };
  let refused = 0;
  for (let i = 0; i < PRESET_LIMITS.presets; i++) { const next = savePreset(s, big(i, '"')); if (next) s = next; else refused++; }
  assert.ok(refused > 0, 'comillas escapadas superan 16 KiB y se rechazan');
  assert.ok(fitsLimit(writePresetStore(s)) && !readPresetStore(writePresetStore(s)).corrupt, 'lo aceptado se vuelve a leer');
  const before = writePresetStore(s);
  assert.equal(savePreset(s, big(99, 'ñ')), null);
  assert.equal(writePresetStore(s), before, 'el almacén previo queda intacto');
  assert.equal(readPresetStore(JSON.stringify({ version: 1, presets: [{ id: 'u', name: 'ñ', format: 'html-css', checklist: ['ü'.repeat(240)], mappingKey: '0' }] })).corrupt, false);
});

test('huella: sigue instancias anidadas (raíz → exterior → interior) y tolera ciclos', () => {
  const inner: JavNode = { id: 'inner', type: 'frame', reusable: true, codeConnect: { module: '@/a', export: 'A', props: {}, slots: {} } };
  const outer: JavNode = { id: 'outer', type: 'frame', reusable: true, children: [{ id: 'oi', type: 'instance', ref: 'inner' }] };
  const root: JavNode = { id: 'root', type: 'frame', children: [{ id: 'ro', type: 'instance', ref: 'outer' }] };
  const mk = (inn: JavNode) => ({ version: 2, pages: [{ id: 'p', name: 'P', children: [root, outer, inn] }], variables: {} } as unknown as JavDocument);
  const a = mappingKey(root, mk(inner));
  const b = mappingKey(root, mk({ ...inner, codeConnect: { module: '@/b', export: 'A', props: {}, slots: {} } }));
  assert.notEqual(a, b, 'cambiar la conexión del componente interior cambia la huella');
  const cyc: JavNode = { id: 'c', type: 'frame', reusable: true, children: [{ id: 'ci', type: 'instance', ref: 'c' }] };
  const r2: JavNode = { id: 'r2', type: 'frame', children: [{ id: 'x', type: 'instance', ref: 'c' }] };
  assert.match(mappingKey(r2, { version: 2, pages: [{ id: 'p', name: 'P', children: [r2, cyc] }], variables: {} } as unknown as JavDocument), /^[0-9a-f]+$/);
});

test('puerta de formato: solo aplica con el mismo destino y sin elección manual posterior (también ABA)', async () => {
  const { createFormatGate } = await import('../../../../src/editor/features/handoff/formatGate.ts');
  const g = createFormatGate();
  g.setTarget('d1:f');
  const t1 = g.ticket();
  assert.equal(g.accept(t1), true, 'mismo destino y sin cambios: aplica');
  assert.equal(g.accept(t1), false, 'un ticket se consume una sola vez');
  const t2 = g.ticket(); g.manual(); assert.equal(g.accept(t2), false, 'elección manual mientras espera');
  const t3 = g.ticket(); g.manual(); g.manual(); assert.equal(g.accept(t3), false, 'ABA: volver al mismo valor sigue contando');
  const t4 = g.ticket(); g.setTarget('d1:g'); assert.equal(g.accept(t4), false, 'otro destino');
  const t5 = g.ticket(); g.setTarget('d1:f'); g.setTarget('d1:g'); assert.equal(g.accept(t5), false, 'ABA de destino');
  g.setTarget('d1:g'); const t6 = g.ticket(); g.setTarget('d1:g'); assert.equal(g.accept(t6), true, 'reafirmar el mismo destino no invalida');
});

test('puerta de formato: la última petición manda y desmontar invalida lo pendiente', async () => {
  const { createFormatGate } = await import('../../../../src/editor/features/handoff/formatGate.ts');
  const g = createFormatGate();
  g.setTarget('d:f');
  const older = g.ticket(), newer = g.ticket();
  assert.equal(g.accept(older), false, 'un ticket más reciente invalida al anterior');
  assert.equal(g.accept(newer), true);
  const a = g.ticket(), b = g.ticket();
  assert.equal(g.accept(b), true); assert.equal(g.accept(a), false, 'orden inverso: el antiguo tampoco entra');
  const pending = g.ticket(); g.invalidate();
  assert.equal(g.accept(pending), false, 'desmontar la sección invalida su petición pendiente');
});
