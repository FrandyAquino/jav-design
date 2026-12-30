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

test('vigencia: un cambio de snapshot la invalida al instante y un fallo o respuesta antigua no la recupera', async () => {
  const { isStatusFresh } = await import('../../../../src/editor/features/handoff/requirementsModel.ts');
  const d1 = {}, d2 = {};
  let requestedFor: unknown = d1;
  assert.equal(isStatusFresh(requestedFor, d1, false), true);
  // Edición del diseño con la misma lista de requisitos: otro snapshot.
  assert.equal(isStatusFresh(requestedFor, d2, false), false);
  // Petición en curso: no vigente aunque coincida.
  assert.equal(isStatusFresh(d2, d2, true), false);
  // Falló la recarga: `requestedFor` no cambia y sigue inválido.
  assert.equal(isStatusFresh(requestedFor, d2, false), false);
  // Respuesta de una petición enviada con d1 que llega tarde: sigue inválido.
  requestedFor = d1;
  assert.equal(isStatusFresh(requestedFor, d2, false), false);
  requestedFor = d2;
  assert.equal(isStatusFresh(requestedFor, d2, false), true);
  assert.equal(isStatusFresh(null, null, false), false);
});
