import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HandoffStatus } from '../../../../src/core/handoff/receipts.ts';
import type { JavNode } from '../../../../src/core/model/types.ts';
import { addDraft, draftOf, draftValue, linkableLayers, requirementRows } from '../../../../src/editor/features/handoff/requirementsModel.ts';

const frame: JavNode = {
  id: 'f', type: 'frame', devRequirements: [{ id: 'r1', text: 'CTA visible', layer: 'cta' }, { id: 'r2', text: 'Sin enlace' }, { id: 'r3', text: 'Huérfano', layer: 'gone' }],
  children: [{ id: 'cta', type: 'text', name: 'Botón', text: 'Comprar' }],
};
const check = (requirementId: string, current: boolean) => ({ version: 1 as const, docId: 'd', frameId: 'f', revision: 'e-2', requirementsKey: 'a'.repeat(64), requirementId, at: 5, current });
const status = (checks: HandoffStatus['checks']): HandoffStatus => ({ docId: 'd', frameId: 'f', revision: 'e-2', contexts: [], receipts: [], requirementsKey: 'a'.repeat(64), checks });

test('filas: enlace vigente/huérfano y evidencia solo humana, vigente o histórica', () => {
  const rows = requirementRows(frame, status([check('r1', true), check('r2', false)]), true);
  assert.deepEqual(rows.map((r) => [r.req.id, r.link, r.evidence]), [['r1', 'linked', 'current'], ['r2', 'none', 'historical'], ['r3', 'orphaned', 'none']]);
  assert.equal(rows[0]!.layerName, 'Botón');
});

test('estado desfasado: nunca presenta como vigente una comprobación', () => {
  const rows = requirementRows(frame, status([check('r1', true)]), false);
  assert.equal(rows[0]!.evidence, 'historical');
  assert.deepEqual(requirementRows(frame, null, true).map((r) => r.evidence), ['none', 'none', 'none']);
});

test('un recibo visual aceptado no se traduce en comprobaciones de requisitos', () => {
  const s = status([]);
  s.receipts = [{ version: 1, id: '00000000-0000-4000-8000-000000000001', contextId: '00000000-0000-4000-8000-000000000002', docId: 'd', frameId: 'f', revision: 'e-2', consumer: 'codex:user', check: 'visual', status: 'match', viewportWidth: 820, artifact: 'a'.repeat(64), at: 1, current: true, accepted: { at: 2, withDifferences: false } }];
  assert.ok(requirementRows(frame, s, true).every((r) => r.evidence === 'none'));
});

test('borrador: tope de cinco, ids estables, texto recortado y validación en español', () => {
  let rows = draftOf(frame);
  rows = addDraft(addDraft(rows));
  assert.equal(rows.length, 5);
  assert.equal(addDraft(rows).length, 5);
  assert.deepEqual(rows.slice(3).map((r) => r.id), ['r4', 'r5']);
  assert.throws(() => draftValue(rows), /Requisito 4: el texto no puede estar vacío/);
  assert.deepEqual(draftValue([{ id: 'r1', text: '  Hola ', layer: '' }]), [{ id: 'r1', text: 'Hola' }]);
  assert.equal(draftValue([]), null);
  assert.deepEqual(linkableLayers(frame), [{ id: 'cta', label: 'Botón' }]);
});

test('vigencia: un cambio de snapshot invalida y un fallo o respuesta antigua no la recupera', async () => {
  const { createStatusTracker } = await import('../../../../src/editor/features/handoff/requirementsModel.ts');
  const t = createStatusTracker(), d1 = {}, d2 = {};
  assert.equal(t.fresh(d1, false), false);
  const a = t.begin(d1);
  assert.equal(t.confirm(a), true);
  assert.equal(t.fresh(d1, false), true);
  assert.equal(t.fresh(d1, true), false, 'con petición en curso no es vigente');
  assert.equal(t.fresh(d2, false), false, 'otro snapshot (edición sin tocar requisitos)');
  t.begin(d2); // la recarga falla: no se confirma
  assert.equal(t.fresh(d2, false), false);
  const late = t.begin(d1), fresh = t.begin(d2);
  assert.equal(t.confirm(late), false, 'respuesta antigua descartada');
  assert.equal(t.confirm(fresh), true);
  assert.equal(t.fresh(d2, false), true);
});

test('cambio privado (otra ventana retira) + recarga fallida: sigue inválido hasta una respuesta correcta', async () => {
  const { createStatusTracker } = await import('../../../../src/editor/features/handoff/requirementsModel.ts');
  const t = createStatusTracker(), d = {};
  t.confirm(t.begin(d));
  assert.equal(t.fresh(d, false), true);
  t.invalidate(); // handoff:changed con el mismo snapshot
  assert.equal(t.fresh(d, false), false);
  t.begin(d); // falla
  assert.equal(t.fresh(d, false), false);
  // Una respuesta pedida ANTES del cambio privado tampoco confirma aunque sea la última.
  const t2 = createStatusTracker();
  const before = t2.begin(d);
  t2.invalidate();
  assert.equal(t2.confirm(before), true);
  assert.equal(t2.fresh(d, false), false);
  t.confirm(t.begin(d));
  assert.equal(t.fresh(d, false), true);
});

test('lecturas y mutaciones comparten orden: la más reciente gana en ambos sentidos', async () => {
  const { createStatusTracker } = await import('../../../../src/editor/features/handoff/requirementsModel.ts');
  const d = {};
  let t = createStatusTracker();
  const read = t.begin(d), check = t.begin(d);
  assert.equal(t.confirm(check), true, 'la mutación posterior se aplica');
  assert.equal(t.confirm(read), false, 'la lectura anterior que llega tarde se descarta');
  t = createStatusTracker();
  const mutation = t.begin(d), reread = t.begin(d);
  assert.equal(t.confirm(mutation), false, 'la mutación anterior que llega tarde se descarta');
  assert.equal(t.isLatest(reread), true);
  assert.equal(t.confirm(reread), true);
});
