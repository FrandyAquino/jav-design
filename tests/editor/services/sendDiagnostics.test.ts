import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSendDiagnostics } from '../../../src/editor/services/sendDiagnostics.ts';
import type { ChatThread } from '../../../src/core/agents/chat.ts';
import { parseSettings } from '../../../src/core/agents/settings.ts';
import { TurnDiagnostics } from '../../../src/server/agents/turnDiagnostics.ts';

test('etapas locales: captura, subida, WS y recibo pertenecen al ref exacto', () => {
  let now = 0;
  const d = createSendDiagnostics(() => now);
  d.begin('uno'); now = 2; d.stage('uno', 'capture'); now = 12; d.stage('uno', 'upload');
  now = 20; d.stage('uno', 'preparation'); now = 25; d.sent('uno');
  d.begin('dos'); d.sent('dos'); now = 30; d.ack('dos', 'queued', 'hilo');
  now = 40; d.ack('uno', 'accepted', 'hilo');
  const [one, two] = d.snapshot();
  assert.equal(one!.captureMs, 10); assert.equal(one!.uploadMs, 8);
  assert.equal(one!.preparationMs, 7); assert.equal(one!.ackMs, 40);
  assert.equal(two!.captureMs, null); assert.equal(two!.status, 'queued');
  d.reject('uno'); assert.equal(d.snapshot()[0]!.status, 'accepted');
});

test('cancelación, rechazo y desconexión no inventan etapas ni retienen contenido', () => {
  let now = 0; const d = createSendDiagnostics(() => now);
  d.begin('cancel'); now = 3; d.cancel('cancel');
  d.begin('reject'); d.sent('reject'); d.reject('reject');
  d.begin('lost'); d.sent('lost'); d.connectionLost();
  assert.deepEqual(d.snapshot().map(x => x.status), ['cancelled', 'rejected', 'unknown']);
  assert.ok(d.snapshot().every(x => x.captureMs === null && x.uploadMs === null));
  for (let i = 0; i < 60; i++) d.begin(String(i));
  assert.equal(d.snapshot().length, 50);
  const copy = d.snapshot(); copy[0]!.status = 'rejected';
  assert.equal(d.snapshot()[0]!.status, 'preparing');
});

test('recepción: los turnos viejos y otros refs no satisfacen la respuesta de la cola', () => {
  let now = 0; const d = createSendDiagnostics(() => now);
  d.begin('first'); d.sent('first'); d.ack('first', 'accepted', 'thread');
  d.begin('queued'); d.sent('queued'); d.ack('queued', 'queued', 'thread');
  const turn = { id: 'turn', sendRef: 'first', firstResponseMs: 2 } as NonNullable<import('../../../src/core/agents/chat.ts').ChatThread['turnDiagnostics']>[number];
  now = 10; d.observe({ id: 'thread', turnDiagnostics: [turn] });
  assert.equal(d.snapshot()[0]!.responseObservedMs, 10);
  assert.equal(d.snapshot()[1]!.responseObservedMs, null);
  now = 20; d.observe({ id: 'wrong-thread', turnDiagnostics: [{ ...turn, sendRef: 'queued' }] });
  assert.equal(d.snapshot()[1]!.server, undefined);
  now = 30; d.observe({ id: 'thread', turnDiagnostics: [{ ...turn, sendRef: 'queued', id: 'next' }] });
  assert.equal(d.snapshot()[1]!.server!.turnId, 'next');
  assert.equal(d.snapshot()[1]!.responseObservedMs, 30);
});

test('plazo desde el envío y ACK limitado al destino, sin inventar aceptación', () => {
  let now = 0; const d = createSendDiagnostics(() => now);
  d.begin('one', 'thread'); now = 4_000; d.sent('one');
  now = 23_000; assert.equal(d.snapshot()[0]!.status, 'pending');
  d.ack('one', 'accepted', 'wrong'); assert.equal(d.snapshot()[0]!.status, 'pending');
  now = 25_000; assert.equal(d.snapshot()[0]!.status, 'unknown');
  d.ack('one', 'accepted', 'thread'); assert.equal(d.snapshot()[0]!.status, 'accepted');
});

const ref = '00000000-0000-4000-8000-000000000001';
const documentKey = '00000000-0000-4000-8000-000000000002';

test('fixture Codex local: conserva el recibo y solo atribuye un cambio editable de la revisión exacta', () => {
  let editorTime = 10_000, serverTime = 900_000;
  const editor = createSendDiagnostics(() => editorTime, { trace: true });
  const server = new TurnDiagnostics(() => serverTime, { trace: true });
  const thread: ChatThread = { id: 't1', provider: 'codex', title: '', model: '', status: 'running', items: [], sessions: {}, createdAt: '', updatedAt: '' };
  editor.begin(ref, thread.id); editor.sent(ref);
  server.begin(thread, 'designer', 'codex', parseSettings('codex', {}), [], { sendRef: ref, preparationMs: 0, queueWaitMs: 0 });
  const turnId = thread.turnDiagnostics![0].id;
  serverTime += 20;
  server.observe(thread, { type: 'item.started', item: { id: 'call-0', type: 'mcp_tool_call' } });
  serverTime += 7;
  const commit = server.commit(thread, turnId, 'call-0', { documentKey, revision: 7 })!;
  assert.equal(commit.elapsedMs, 27);
  const visible = { documentKey, revision: 7, editableToolCallId: commit.toolCallId };
  editorTime += 35;
  editor.frame(commit, visible);
  editor.received(commit, { ...visible, revision: 8 });
  editor.received(commit, { ...visible, documentKey: ref });
  assert.deepEqual(editor.traceSnapshot(), []);

  // La publicación del hilo y el ACK pueden llegar después del documento.
  editor.received({ ...commit, ...{ prompt: 'SECRETO' } }, visible);
  editorTime += 2;
  editor.observe(thread); editor.ack(ref, 'accepted', thread.id);
  editor.frame(commit, { ...visible, revision: 8 });
  editor.frame(commit, { ...visible, editableToolCallId: 'otra' });
  editor.received({ ...commit, participantId: 'ajeno' }, visible);
  editor.received({ ...commit, turnId: documentKey }, visible);
  assert.deepEqual(editor.traceSnapshot().map(e => e.phase), ['received', 'response-observed']);
  editorTime += 4;
  editor.frame(commit, visible);
  editorTime += 100; editor.received(commit, visible); editor.frame(commit, visible);
  const trace = editor.traceSnapshot();
  assert.deepEqual(trace.map(e => [e.phase, e.clock, e.elapsedMs]), [
    ['received', 'editor', 35], ['response-observed', 'editor', 37], ['frame', 'editor', 41],
  ]);
  assert.equal(editor.snapshot()[0].ackMs, 37);
  assert.equal(editor.snapshot()[0].firstEditableFrameMs, 41);
  assert.doesNotMatch(JSON.stringify(trace), /SECRETO|call-0/);
});

test('un commit anterior al ACK fija la identidad y no admite la respuesta de otro hilo o turno', () => {
  const d = createSendDiagnostics(() => 5, { trace: true });
  d.begin(ref); d.sent(ref);
  const server = new TurnDiagnostics(() => 60, { trace: true });
  const thread: ChatThread = { id: 't', provider: 'codex', title: '', model: '', status: 'running', items: [], sessions: {}, createdAt: '', updatedAt: '' };
  server.begin(thread, 'designer', 'codex', parseSettings('codex', {}), [], { sendRef: ref, preparationMs: 1, queueWaitMs: 0 });
  const turn = thread.turnDiagnostics![0];
  const commit = server.commit(thread, turn.id, 'call', { documentKey, revision: 3 })!;
  d.received(commit, commit);
  d.frame(commit, { ...commit, editableToolCallId: commit.toolCallId });
  d.ack(ref, 'accepted', 'otro');
  d.observe({ ...thread, id: 'otro' });
  assert.equal(d.snapshot()[0].ackMs, null);
  assert.equal(d.snapshot()[0].server, undefined);
  d.ack(ref, 'accepted', thread.id);
  d.observe(thread);
  d.observe({ ...thread, turnDiagnostics: [{ ...turn, id: documentKey, firstResponseMs: 1 }] });
  assert.equal(d.snapshot()[0].threadId, thread.id);
  assert.equal(d.snapshot()[0].server?.turnId, turn.id);
  assert.equal(d.snapshot()[0].responseObservedMs, null);
  assert.equal(d.snapshot()[0].firstEditableFrameMs, 0);
});

test('envíos Codex con y sin captura intercalados: solo el turno que modifica el documento tiene primer frame', () => {
  let time = 0;
  const editor = createSendDiagnostics(() => time, { trace: true });
  const server = new TurnDiagnostics(() => 500 + time, { trace: true });
  const settings = parseSettings('codex', {});
  const refs = [ref, '00000000-0000-4000-8000-000000000003'];
  const threads = refs.map((sendRef, i) => {
    const thread: ChatThread = { id: 't' + i, provider: 'codex', title: '', model: '', status: 'running', items: [], sessions: {}, createdAt: '', updatedAt: '' };
    editor.begin(sendRef, thread.id);
    if (i === 0) { editor.stage(sendRef, 'capture'); time += 15; }
    editor.sent(sendRef);
    server.begin(thread, 'designer', 'codex', settings, [], { sendRef, preparationMs: 0, queueWaitMs: 0 });
    return thread;
  });
  for (const t of [...threads].reverse()) {
    server.observe(t, { type: 'item.started', item: { type: 'mcp_tool_call', id: 'item_0' } });
    editor.observe(t);
  }
  const id = threads[1].turnDiagnostics![0].id;
  const revision = { documentKey, revision: 2 };
  const commit = server.commit(threads[1], id, 'item_0', revision)!;
  time += 4;
  editor.received(commit, revision);
  editor.frame({ ...commit, ref }, { ...revision, editableToolCallId: commit.toolCallId });
  editor.frame(commit, { ...revision, editableToolCallId: commit.toolCallId });
  time += 10;
  const next = { ...revision, revision: 3 };
  const later = server.commit(threads[1], id, 'item_0', next)!;
  editor.received(later, next); editor.frame(later, { ...next, editableToolCallId: later.toolCallId });
  assert.deepEqual(editor.snapshot().map(e => [e.captureMs, e.firstEditableFrameMs]), [[15, undefined], [null, 4]]);
  assert.equal(editor.traceSnapshot().filter(e => e.phase === 'frame').length, 1);
});

test('cancelación, trazado desactivado y revisión expulsada no producen un frame', () => {
  const commit = { ref, threadId: 't1', participantId: 't1', turnId: documentKey, toolCallId: 'a'.repeat(64),
    documentKey, revision: 1, phase: 'commit', clock: 'server', elapsedMs: 5 } as const;
  const visible = { ...commit, editableToolCallId: commit.toolCallId };
  const off = createSendDiagnostics(() => 10);
  off.begin(ref); off.sent(ref); off.received(commit, visible); off.frame(commit, visible);
  assert.deepEqual(off.traceSnapshot(), []);
  const cancelled = createSendDiagnostics(() => 10, { trace: true });
  cancelled.begin(ref); cancelled.cancel(ref); cancelled.received(commit, visible); cancelled.frame(commit, visible);
  assert.deepEqual(cancelled.traceSnapshot(), []);

  const d = createSendDiagnostics(() => 10, { trace: true });
  d.begin(ref); d.sent(ref);
  for (let revision = 1; revision <= 201; revision++) d.received({ ...commit, revision }, { documentKey, revision });
  d.frame(commit, visible);
  const events = d.traceSnapshot();
  assert.equal(events.length, 200);
  assert.ok(events.every(e => e.phase === 'received' && e.revision >= 2));
  events[0].elapsedMs = 999;
  assert.equal(d.traceSnapshot()[0].elapsedMs, 0);
});

test("el desglose de captura se copia sin contenido y no acepta informes tardíos", () => {
  const d = createSendDiagnostics();
  const timing = { prepareMs: 2, resourcesMs: 4, rasterMs: 8, encodeMs: 3, reused: false, fallback: true };
  d.begin("local");
  d.stage("local", "capture");
  const extra = { ...timing, text: "privado", png: "privado" };
  d.capture("local", extra);
  d.snapshot()[0]!.capture!.encodeMs = 80;
  d.stage("local", "upload");
  d.capture("local", { ...timing, reused: true });
  assert.deepEqual(d.snapshot()[0]!.capture, timing);
});

test("una revisión recibida no acredita frame después de detener el turno, aunque el render informe el nodo", () => {
  let now = 0;
  const d = createSendDiagnostics(() => now, { trace: true });
  const commit = { ref, threadId: "t", participantId: "t", turnId: ref, toolCallId: "a".repeat(64), documentKey,
    revision: 1, phase: "commit", clock: "server", elapsedMs: 5, rpcStartedMs: 3 } as const;
  d.begin(ref);
  d.sent(ref);
  now = 12;
  d.observeCommit(commit, documentKey, "pending", 7, "deadbeef-1");
  d.received(commit, commit);
  now = 13;
  d.applied(commit);
  d.observeStage({ ...commit, phase: "stopped", elapsedMs: 8 });
  now = 30;
  d.frame(commit, { ...commit, editableToolCallId: commit.toolCallId });
  const report = d.snapshot()[0]!;
  assert.equal(report.visual?.status, "cancelled");
  assert.equal(report.visual?.receivedMs, 12);
  assert.equal(report.visual?.appliedMs, 13);
  assert.equal(report.visual?.writeRpcStartedMs, 3);
  assert.equal(report.firstEditableFrameMs, undefined);
  report.visual!.receivedMs = 500;
  assert.equal(d.snapshot()[0]!.visual?.receivedMs, 12);
});

test("una traza de lote puede medir una inserción posterior sin cambiar el resultado de la primera revisión", () => {
  let now = 0;
  const d = createSendDiagnostics(() => now, { trace: true, batchTrace: true });
  const first = { ref, threadId: "t", participantId: "t", turnId: ref, toolCallId: "a".repeat(64), documentKey,
    revision: 1, phase: "commit", clock: "server", elapsedMs: 5 } as const;
  d.begin(ref);
  d.sent(ref);
  now = 10;
  d.observeCommit(first, documentKey, "unobserved", 7, "deadbeef-1");
  d.received(first, first);
  d.frame(first, { ...first, editableToolCallId: first.toolCallId });
  assert.equal(d.snapshot()[0]!.firstEditableFrameMs, undefined);
  const later = { ...first, documentKey: ref, toolCallId: "b".repeat(64), revision: 2 };
  now = 20;
  d.received(later, later);
  now = 24;
  d.frame(later, { ...later, editableToolCallId: first.toolCallId });
  assert.equal(d.snapshot()[0]!.firstEditableFrameMs, undefined);
  d.frame(later, { ...later, editableToolCallId: later.toolCallId });
  const report = d.snapshot()[0]!;
  assert.equal(report.firstEditableFrameMs, 24);
  assert.equal(report.visual?.status, "unobserved");
  assert.equal(report.visual?.receivedMs, 10);
  assert.equal(report.visual?.revision, 1);
});
