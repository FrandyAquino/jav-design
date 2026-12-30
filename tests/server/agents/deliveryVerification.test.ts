import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChatThread } from '../../../src/core/agents/chat.ts';
import { DeliveryRecorder, deliverySnapshot, type DeliverySnapshot } from '../../../src/server/agents/deliveryVerification.ts';
import type { JavDocument } from '../../../src/core/model/types.ts';
import { applyCodexEvent } from '../../../src/server/agents/transcript.ts';

const thread = (): ChatThread => ({ id: 'test', provider: 'codex', model: '', title: '', status: 'running', items: [], sessions: {}, createdAt: '', updatedAt: '' });
const snapshot = (revision: string, roots: Record<string, string> = { frame: revision }): DeliverySnapshot => ({ docId: 'doc', revision, roots });
const begin = () => { const t = thread(), recorder = new DeliveryRecorder(); recorder.begin(t, { enabled: true, exempt: false, chain: false, critic: false }); return { t, recorder }; };
const read = (recorder: DeliveryRecorder, t: ChatThread, snap: DeliverySnapshot, kind: 'screenshot' | 'audit', extra = {}) => recorder.read(t, { agent: 'a', kind, rootIds: ['frame'], before: snap, after: snap, ok: true, objectiveDefects: 0, ...extra });

test('entrega: mutación, captura y auditoría de raíz actuales; cambio posterior invalida', () => {
  const { t, recorder } = begin();
  recorder.mutation([t], t, { agent: 'a', before: snapshot('0'), after: snapshot('1') });
  read(recorder, t, snapshot('1'), 'screenshot');
  assert.equal(t.deliveryVerification?.status, 'unverified');
  read(recorder, t, snapshot('1'), 'audit');
  assert.equal(t.deliveryVerification?.status, 'verified');
  recorder.mutation([t], undefined, { agent: 'humano', before: snapshot('1'), after: snapshot('2') });
  assert.equal(t.deliveryVerification?.status, 'stale');
  read(recorder, t, snapshot('1'), 'screenshot');
  read(recorder, t, snapshot('1'), 'audit');
  assert.equal(t.deliveryVerification?.status, 'stale');
  read(recorder, t, snapshot('2'), 'screenshot');
  read(recorder, t, snapshot('2'), 'audit');
  assert.equal(t.deliveryVerification?.status, 'verified');
});

test('entrega: frame equivocado, preview, documento distinto y captura fallida no certifican', () => {
  for (const extra of [{ rootIds: ['other'] }, { preview: true }, { before: { ...snapshot('1'), docId: 'otro' } }, { ok: false }]) {
    const { t, recorder } = begin();
    recorder.mutation([t], t, { agent: 'a', before: snapshot('0'), after: snapshot('1') });
    read(recorder, t, snapshot('1'), 'screenshot', extra);
    read(recorder, t, snapshot('1'), 'audit');
    assert.notEqual(t.deliveryVerification?.status, 'verified');
  }
});

test('entrega: no-op/plan sin penalizar; defecto objetivo bloquea, advertencia contextual no', () => {
  const { t, recorder } = begin();
  assert.equal(t.deliveryVerification?.status, 'not-required');
  recorder.mutation([t], t, { agent: 'a', before: snapshot('0'), after: snapshot('1') });
  read(recorder, t, snapshot('1'), 'screenshot');
  read(recorder, t, snapshot('1'), 'audit', { objectiveDefects: 2 });
  assert.equal(t.deliveryVerification?.status, 'unverified');
  read(recorder, t, snapshot('1'), 'audit', { objectiveDefects: 0 });
  assert.equal(t.deliveryVerification?.status, 'verified');
  recorder.begin(t, { enabled: true, exempt: true, chain: false, critic: false });
  assert.equal(t.deliveryVerification?.status, 'not-required');
});

test('entrega: captura en vuelo, auditoría truncada y eliminación quedan sin verificar', () => {
  const { t, recorder } = begin();
  recorder.mutation([t], t, { agent: 'a', before: snapshot('0'), after: snapshot('1') });
  read(recorder, t, snapshot('1'), 'screenshot', { after: snapshot('2') });
  assert.equal(t.deliveryVerification?.status, 'stale');
  read(recorder, t, snapshot('1'), 'screenshot');
  read(recorder, t, snapshot('1'), 'audit', { truncated: true });
  assert.notEqual(t.deliveryVerification?.status, 'verified');
  recorder.mutation([t], t, { agent: 'a', before: snapshot('1'), after: snapshot('2', {}) });
  read(recorder, t, snapshot('2', {}), 'screenshot');
  read(recorder, t, snapshot('2', {}), 'audit');
  assert.notEqual(t.deliveryVerification?.status, 'verified');
});

test('entrega: cambios ajenos fuera de la raíz conservan evidencia; crítico debe releer', () => {
  const { t, recorder } = begin();
  recorder.mutation([t], t, { agent: 'a', before: snapshot('0'), after: snapshot('1') });
  read(recorder, t, snapshot('1'), 'screenshot'); read(recorder, t, snapshot('1'), 'audit');
  recorder.mutation([t], undefined, { agent: 'otro', before: snapshot('1', { frame: '1', other: 'a' }), after: snapshot('2', { frame: '1', other: 'b' }) });
  assert.equal(t.deliveryVerification?.status, 'verified');
  recorder.begin(t, { enabled: true, exempt: true, chain: true, critic: true });
  assert.equal(t.deliveryVerification?.status, 'unverified');
});

test('entrega: la captura de una revisión y la auditoría de otra no se combinan aunque la raíz tenga la misma huella', () => {
  const { t, recorder } = begin();
  const first = snapshot('1', { frame: 'A', other: 'B' });
  const second = snapshot('2', { frame: 'A', other: 'C' });
  recorder.mutation([t], t, { agent: 'a', before: snapshot('0', { other: 'B' }), after: first });
  read(recorder, t, first, 'screenshot');
  recorder.mutation([t], undefined, { agent: 'humano', before: first, after: second });
  read(recorder, t, second, 'audit');
  assert.equal(t.deliveryVerification?.status, 'unverified');
  assert.equal(t.deliveryVerification?.roots[0]?.captured, false);
  read(recorder, t, second, 'screenshot');
  assert.equal(t.deliveryVerification?.status, 'verified');
});

test('Codex: isError en resultado completado conserva error acotado de content', () => {
  const t = thread();
  applyCodexEvent(t, { type: 'item.started', item: { id: 'call', type: 'mcp_tool_call', tool: 'jav_screenshot' } });
  applyCodexEvent(t, { type: 'item.completed', item: { id: 'call', type: 'mcp_tool_call', status: 'completed', result: { isError: true, content: [{ type: 'text', text: 'Error: el editor no respondió a tiempo ' + 'x'.repeat(1000) }] } } });
  assert.equal(t.items[0]?.status, 'error');
  assert.match(t.items[0]!.text, /editor no respondió a tiempo/);
  assert.ok(t.items[0]!.text.length <= 160);
});

test('entrega: eliminación propia confirmada, eliminación humana posterior obsoleta', () => {
  const { t, recorder } = begin();
  recorder.mutation([t], t, { agent: 'a', before: snapshot('0'), after: snapshot('1', {}) });
  assert.equal(t.deliveryVerification?.status, 'not-required');
  assert.equal(t.deliveryVerification?.roots[0]?.removed, true);
  recorder.mutation([t], t, { agent: 'a', before: snapshot('1', {}), after: snapshot('2') });
  read(recorder, t, snapshot('2'), 'screenshot'); read(recorder, t, snapshot('2'), 'audit');
  assert.equal(t.deliveryVerification?.status, 'verified');
  recorder.mutation([t], undefined, { agent: 'Tú', before: snapshot('2'), after: snapshot('3', {}) });
  assert.equal(t.deliveryVerification?.status, 'stale');
});

test('huellas: COW mantiene raíz ajena; tokens, página y componentes invalidan dependientes', () => {
  const doc: JavDocument = {
    format: 'jav', version: 2, name: 'Documento', variables: {},
    pages: [{ id: 'page', name: 'Página', children: [
      { id: 'one', type: 'frame', width: 100, height: 100 },
      { id: 'two', type: 'frame', width: 100, height: 100 },
      { id: 'component', type: 'frame', width: 20, height: 20, reusable: true },
    ] }], meta: { createdWith: 'Jav Design', createdAt: '', updatedAt: '' },
  };
  const initial = deliverySnapshot('doc', doc, 'r0');
  assert.equal(initial.roots, deliverySnapshot('doc', doc, 'r0').roots);
  const edit: JavDocument = { ...doc, pages: [{ ...doc.pages[0]!, children: doc.pages[0]!.children.map(node => node.id === 'one' ? { ...node, width: 200 } : node) }] };
  const changed = deliverySnapshot('doc', edit, 'r1');
  assert.notEqual(changed.roots.one, initial.roots.one);
  assert.equal(changed.roots.two, initial.roots.two);
  const tokens: JavDocument = { ...doc, variables: { accent: { type: 'color', value: '#ff0000' } } };
  assert.notEqual(deliverySnapshot('doc', tokens, 'r2').roots.two, initial.roots.two);
  const component: JavDocument = { ...doc, pages: [{ ...doc.pages[0]!, children: doc.pages[0]!.children.map(node => node.id === 'component' ? { ...node, width: 30 } : node) }] };
  assert.notEqual(deliverySnapshot('doc', component, 'r3').roots.two, initial.roots.two);
  const page: JavDocument = { ...doc, pages: [{ ...doc.pages[0]!, name: 'Otra página' }] };
  assert.notEqual(deliverySnapshot('doc', page, 'r4').roots.two, initial.roots.two);
  assert.doesNotMatch(JSON.stringify(initial), /Documento|Página|reusable|width|#ff0000/);
});

test('entrega: las huellas cacheadas por raíz son iguales a las de un documento recién copiado', () => {
  // Caché por identidad (docs/perf/HISTORY.md): cada snapshot comparte raíces con el anterior; una copia profunda no
  // comparte nada y se firma desde cero. Ambas deben coincidir en cada paso.
  let doc: JavDocument = {
    format: 'jav', version: 2, name: 'Documento', variables: {},
    pages: [
      { id: 'p1', name: 'Uno', children: [
        { id: 'one', type: 'frame', width: 100, height: 100, children: [{ id: 'inner', type: 'frame', width: 5, height: 5, reusable: true }] },
        { id: 'two', type: 'instance', ref: 'inner' },
      ] },
      { id: 'p2', name: 'Dos', children: [{ id: 'three', type: 'frame', width: 10, height: 10 }] },
    ], meta: { createdWith: 'Jav Design', createdAt: '', updatedAt: '' },
  } as JavDocument;
  const mapRoot = (d: JavDocument, id: string, fn: (n: JavDocument['pages'][number]['children'][number]) => typeof n) =>
    ({ ...d, pages: d.pages.map(p => ({ ...p, children: p.children.map(n => n.id === id ? fn(n) : n) })) });
  const steps: ((d: JavDocument) => JavDocument)[] = [
    d => mapRoot(d, 'two', n => ({ ...n, x: 4 })),
    // Componente anidado en otra raíz: cambia el contexto de todas.
    d => mapRoot(d, 'one', n => ({ ...n, children: [{ ...n.children![0]!, width: 7 }] })),
    d => ({ ...d, variables: { a: { type: 'color', value: '#000000' } } }),
    d => ({ ...d, pages: [{ ...d.pages[0]!, name: 'Uno bis' }, d.pages[1]!] }),
    d => ({ ...d, pages: [d.pages[0]!, { ...d.pages[1]!, children: [] }] }),
  ];
  const history: JavDocument[] = [doc];
  for (const step of steps) {
    doc = step(doc);
    history.push(doc);
    assert.deepEqual(deliverySnapshot('doc', doc, 'r').roots, deliverySnapshot('doc', structuredClone(doc), 'r').roots);
  }
  // Volver a un snapshot anterior (deshacer) da sus huellas de entonces.
  for (const old of history) assert.deepEqual(deliverySnapshot('doc', old, 'r').roots, deliverySnapshot('doc', structuredClone(old), 'r').roots);
});

test('entrega: volver al mismo contenido no resucita evidencia anterior ni lectura en vuelo', () => {
  const { t, recorder } = begin();
  const a = snapshot('1', { frame: 'A' }), b = snapshot('2', { frame: 'B' }), back = snapshot('3', { frame: 'A' });
  recorder.mutation([t], t, { agent: 'a', before: snapshot('0'), after: a });
  read(recorder, t, a, 'screenshot'); read(recorder, t, a, 'audit');
  recorder.mutation([t], undefined, { agent: 'Tú', before: a, after: b });
  recorder.mutation([t], undefined, { agent: 'Tú', before: b, after: back });
  assert.equal(t.deliveryVerification?.status, 'stale');
  read(recorder, t, a, 'screenshot', { after: back });
  assert.equal(t.deliveryVerification?.status, 'stale');
});

test('entrega: más de 256 raíces publica scopeIncomplete y nunca verifica; una entrega normal no lo lleva', () => {
  const { t, recorder } = begin();
  const many = (rev: string) => Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`r${i}`, `${rev}-${i}`]));
  recorder.mutation([t], t, { agent: 'a', before: snapshot('0', many('0')), after: snapshot('1', many('1')) });
  assert.equal(t.deliveryVerification?.scopeIncomplete, true);
  assert.equal(t.deliveryVerification?.roots.length, 256);
  assert.notEqual(t.deliveryVerification?.status, 'verified');
  const normal = begin();
  normal.recorder.mutation([normal.t], normal.t, { agent: 'a', before: snapshot('0'), after: snapshot('1') });
  assert.equal(normal.t.deliveryVerification?.scopeIncomplete, undefined);
});
