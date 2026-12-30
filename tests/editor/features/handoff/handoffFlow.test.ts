import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flowModel, handoffTarget, mappedComponents, scoreLabel } from '../../../../src/editor/features/handoff/handoffFlow.ts';
import type { HandoffReceipt, HandoffStatus } from '../../../../src/core/handoff/receipts.ts';
import type { JavDocument } from '../../../../src/core/model/types.ts';

const receipt = (extra: Partial<HandoffReceipt & { current: boolean }> = {}): HandoffReceipt & { current: boolean } => ({
  version: 1, id: '00000000-0000-4000-8000-000000000001', contextId: '00000000-0000-4000-8000-000000000002', docId: 'd', frameId: 'f',
  revision: 'e-2', consumer: 'codex:user', check: 'visual', status: 'match', viewportWidth: 820, artifact: 'a'.repeat(64), at: 1, current: true, ...extra,
});
const base = (extra: Partial<HandoffStatus> = {}): HandoffStatus => ({ docId: 'd', frameId: 'f', revision: 'e-2', contexts: [], receipts: [], requirementsKey: null, checks: [], ...extra });

test('recorrido: sin contexto ni recibo espera, sin éxito genérico', () => {
  const model = flowModel(base(), 0);
  assert.deepEqual(model.steps.map((s) => s.tone), ['waiting', 'waiting', 'waiting', 'unchecked', 'waiting']);
  assert.match(model.steps[1]!.detail, /Esperando implementación externa/);
  assert.equal(model.canAccept, false);
});

test('recorrido: contexto capturado no implica implementación ni comparación', () => {
  const model = flowModel(base({ contexts: [{ format: 'react', revision: 'e-2', expires: 10_000, referenceGranted: false, consumer: 'codex:user' }] }), 0);
  assert.equal(model.steps[0]!.tone, 'done');
  assert.equal(model.steps[1]!.tone, 'waiting');
  assert.equal(model.steps[2]!.tone, 'waiting');
  // Caducado u otra revisión: histórico.
  assert.equal(flowModel(base({ contexts: [{ format: 'react', revision: 'e-2', expires: 10 }] as never }), 20).steps[0]!.tone, 'historical');
  assert.equal(flowModel(base({ contexts: [{ format: 'react', revision: 'e-1', expires: 10_000, referenceGranted: true, consumer: 'codex:user' }] }), 0).steps[0]!.tone, 'historical');
  assert.equal(flowModel(base({ contexts: [{ format: 'react', revision: 'e-2', expires: 10_000, referenceGranted: false, consumer: null }] }), 0).steps[0]!.tone, 'warning');
});

test('recorrido: solo un recibo vigente y completo se puede aceptar; el comportamiento nunca se da por comprobado', () => {
  assert.equal(flowModel(base({ receipts: [receipt()] }), 0).canAccept, true);
  // Ningún recibo (coincida o no) marca la implementación como hecha.
  for (const status of ['match', 'different', 'unverified', 'stale', 'incomparable'] as const)
    assert.equal(flowModel(base({ receipts: [receipt({ status })] }), 0).steps[1]!.tone, 'unchecked', status);
  assert.equal(flowModel(base({ receipts: [receipt({ status: 'different' })] }), 0).steps[2]!.tone, 'warning');
  assert.equal(flowModel(base({ receipts: [receipt({ status: 'unverified' })] }), 0).canAccept, false);
  const old = flowModel(base({ receipts: [receipt({ current: false, accepted: { at: 1, withDifferences: false } })] }), 0);
  assert.equal(old.canAccept, false);
  assert.equal(old.steps[2]!.tone, 'historical');
  assert.equal(old.steps[4]!.tone, 'waiting');
  assert.equal(old.history.length, 1);
  const done = flowModel(base({ receipts: [receipt({ accepted: { at: 1, withDifferences: false } })] }), 0);
  assert.equal(done.steps[4]!.tone, 'done');
  assert.equal(done.steps[3]!.tone, 'unchecked');
  assert.equal(done.canAccept, false);
});

test('destino de entrega: explícito, sin ampliarse a un antepasado y estable al revisar capas interiores', () => {
  const doc = {
    version: 2, pages: [{ id: 'p', name: 'P', children: [
      { id: 'f', type: 'frame', children: [{ id: 'btn', type: 'frame', codeConnect: { import: 'x' }, children: [{ id: 't', type: 'text', text: 'a' }] }] },
      { id: 'suelto', type: 'text', text: 'b' },
    ] }],
  } as unknown as JavDocument;
  // Sin confirmar no hay destino: solo se ofrece el frame seleccionado exacto, nunca un antepasado.
  assert.deepEqual(handoffTarget(doc, 'd', ['t'], null), { target: null, candidate: null, missing: false });
  assert.equal(handoffTarget(doc, 'd', ['btn'], null).candidate?.id, 'btn');
  assert.equal(handoffTarget(doc, 'd', ['btn'], null).target, null);
  // Confirmado «f»: revisar una capa interior lo conserva; otro frame solo se ofrece.
  const pinned = { docId: 'd', frameId: 'f' };
  assert.equal(handoffTarget(doc, 'd', ['t'], pinned).target?.id, 'f');
  assert.equal(handoffTarget(doc, 'd', ['btn'], pinned).candidate, null);
  assert.equal(handoffTarget(doc, 'd', ['suelto'], pinned).candidate, null);
  assert.equal(handoffTarget(doc, 'otro', ['f'], pinned).target, null);
  assert.equal(handoffTarget(doc, 'd', [], { docId: 'd', frameId: 'nada' }).missing, true);
  assert.equal(mappedComponents(handoffTarget(doc, 'd', [], pinned).target!), 1);
  assert.equal(scoreLabel(99.93), '99,9');
  assert.equal(scoreLabel(100), '100,0');
});
