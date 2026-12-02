import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChatThread } from '../../../src/core/agents/chat.ts';
import { MAX_TURN_DIAGNOSTICS } from '../../../src/core/agents/deliveryVerification.ts';
import { parseSettings } from '../../../src/core/agents/settings.ts';
import { cumulativeTokenDelta, restoreDeliveryMetadata, TurnDiagnostics } from '../../../src/server/agents/turnDiagnostics.ts';

const thread = (): ChatThread => ({ id: 'test', provider: 'codex', model: '', title: '', status: 'running', items: [], sessions: {}, createdAt: '', updatedAt: '' });
const settings = parseSettings('codex', { model: 'gpt-6.1-sol', effort: 'medium' });
const done = (input: number, cached: number, output: number) => ({ type: 'turn.completed', usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: output } });

test('un tipo de evento JSON malformado no interrumpe el diagnóstico ni inventa una respuesta', () => {
  const recorder = new TurnDiagnostics(), t = thread();
  recorder.begin(t, 'designer', 'codex', settings, []);
  assert.doesNotThrow(() => recorder.observe(t, JSON.parse('{"type":{"toString":0,"valueOf":0}}')));
  assert.equal(t.turnDiagnostics![0]!.firstResponseMs, null);
  recorder.observe(t, { type: 'item.completed', item: { type: 'agent_message', text: 'Listo' } });
  assert.equal(typeof t.turnDiagnostics![0]!.firstResponseMs, 'number');
});

test('etapas: init no es respuesta; texto y herramientas sí, con reloj monotónico', () => {
  let now = 10; const recorder = new TurnDiagnostics(() => now), t = thread();
  recorder.begin(t, 'designer', 'codex', settings, ['texto'], { sendRef: 'send-1', preparationMs: 8, queueWaitMs: 0 });
  now = 20; recorder.observe(t, { type: 'thread.started', thread_id: 'session' });
  assert.equal(t.turnDiagnostics![0]!.firstResponseMs, null);
  now = 40; recorder.observe(t, { type: 'item.completed', item: { type: 'agent_message', text: 'respuesta' } });
  now = 60; recorder.finish(t, 'success');
  assert.equal(t.turnDiagnostics![0]!.providerStartupMs, 10);
  assert.equal(t.turnDiagnostics![0]!.firstResponseMs, 30);
  assert.equal(t.turnDiagnostics![0]!.durationMs, 50);
  assert.equal(t.turnDiagnostics![0]!.sendRef, 'send-1');
  recorder.begin(t, 'designer', 'codex', settings, ['texto']); recorder.finish(t, 'error');
  assert.equal(t.turnDiagnostics![1]!.firstResponseMs, null);
  assert.equal(t.turnDiagnostics![1]!.sendRef, undefined);
});

test('primera respuesta: herramientas Claude/API cuentan; sesión, uso y errores no', () => {
  let now = 0; const recorder = new TurnDiagnostics(() => now), t = thread();
  for (const provider of ['claude', 'api', 'codex'] as const) {
    recorder.begin(t, 'designer', provider, settings, ['texto']);
    now += 10;
    for (const ev of [{ type: 'session', id: 'local' }, { type: 'usage' }, { type: 'error' }, { type: 'text', text: '   ' }, { type: 'item.completed', item: { type: 'agent_message', text: '' } }]) recorder.observe(t, ev);
    assert.equal(t.turnDiagnostics!.at(-1)!.firstResponseMs, null);
    recorder.observe(t, provider === 'claude' ? { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a' }] } } : provider === 'api' ? { type: 'tool_start', ref: 'a' } : { type: 'item.started', item: { type: 'mcp_tool_call', id: 'a' } });
    assert.equal(t.turnDiagnostics!.at(-1)!.firstResponseMs, 10);
    assert.equal(t.turnDiagnostics!.at(-1)!.providerStartupMs, null);
    recorder.finish(t, 'stopped');
  }
});

test('diagnóstico: hash del prompt real, modelo pedido separado del observado, coste desconocido', () => {
  const t = thread(), recorder = new TurnDiagnostics();
  recorder.begin(t, 'designer', 'codex', settings, ['sistema', 'PROMPT SECRETO']);
  recorder.observe(t, { type: 'thread.started', thread_id: 'new-session' });
  recorder.observe(t, done(100, 20, 15));
  recorder.finish(t, 'success');
  const record = t.turnDiagnostics![0]!;
  assert.equal(record.requestedModel, 'gpt-6.1-sol');
  assert.equal(record.observedModel, undefined);
  assert.match(record.promptHash, /^[a-f0-9]{64}$/);
  assert.deepEqual(record.tokens, { input: 80, cached: 20, output: 15 });
  assert.equal(record.tokenStatus, 'delta');
  assert.equal(record.outcome, 'success');
  assert.ok(record.durationMs! >= 0);
  assert.doesNotMatch(JSON.stringify(record), /PROMPT SECRETO|sistema|costUsd/);
});

test('diagnóstico: acumulados reanudados se restan, nunca se suman; reset queda desconocido', () => {
  const t = thread(), recorder = new TurnDiagnostics();
  t.sessions.designer = 'existing';
  t.usage = { inputTokens: 80, cachedTokens: 20, outputTokens: 15, bySession: { existing: { input: 80, cached: 20, output: 15 } } };
  recorder.begin(t, 'designer', 'codex', settings, ['uno']);
  recorder.observe(t, done(150, 30, 25));
  recorder.observe(t, done(150, 30, 25));
  recorder.finish(t, 'success');
  assert.deepEqual(t.turnDiagnostics![0]!.tokens, { input: 40, cached: 10, output: 10 });
  recorder.begin(t, 'designer', 'codex', settings, ['dos']);
  recorder.observe(t, done(10, 2, 3));
  recorder.finish(t, 'success');
  assert.equal(t.turnDiagnostics![1]!.tokenStatus, 'reset');
  assert.equal(t.turnDiagnostics![1]!.tokens, undefined);
  assert.deepEqual(cumulativeTokenDelta(undefined, { input: 1, cached: 0, output: 1 }), { tokenStatus: 'unknown' });
});

test('diagnóstico: sesión antigua sin base no inventa un delta', () => {
  const t = thread(), recorder = new TurnDiagnostics(); t.sessions.designer = 'legacy';
  recorder.begin(t, 'designer', 'codex', settings, ['texto']);
  recorder.observe(t, done(1000, 30, 500)); recorder.finish(t, 'success');
  assert.equal(t.turnDiagnostics![0]!.tokenStatus, 'unknown');
  assert.equal(t.turnDiagnostics![0]!.tokens, undefined);
});

test('diagnóstico: eventos Claude observados y fallos isError duplicados contados una vez', () => {
  const t = thread(), recorder = new TurnDiagnostics();
  recorder.begin(t, 'critic', 'claude', parseSettings('claude', {}), ['texto']);
  recorder.observe(t, { type: 'system', subtype: 'init', session_id: 'claude-session', model: 'claude-opus-5-5', effort: 'high' });
  recorder.observe(t, { type: 'result', session_id: 'claude-session', modelUsage: { 'claude-opus-5-5': { inputTokens: 30, outputTokens: 40, cacheReadInputTokens: 10 } } });
  for (let i = 0; i < 2; i++) recorder.observe(t, { type: 'item.completed', item: { id: 'call', type: 'mcp_tool_call', result: { isError: true } } });
  recorder.finish(t, 'error');
  const record = t.turnDiagnostics![0]!;
  assert.equal(record.observedModel, 'claude-opus-5-5'); assert.equal(record.observedEffort, 'high');
  assert.deepEqual(record.tokens, { input: 30, cached: 10, output: 40 });
  assert.equal(record.toolCalls, 1); assert.equal(record.toolErrors, 1);
});

test('diagnóstico: 20 turnos como máximo, restaura metadatos hostiles sin certificar ni relanzar', () => {
  const t = thread(), recorder = new TurnDiagnostics();
  for (let i = 0; i < 25; i++) { recorder.begin(t, 'designer', 'codex', settings, [String(i)]); recorder.finish(t, 'success'); }
  assert.equal(t.turnDiagnostics!.length, MAX_TURN_DIAGNOSTICS);
  t.deliveryVerification = { status: 'verified', reason: 'texto arbitrario', roots: [] };
  Object.assign(t.turnDiagnostics![0]!, { prompt: 'SECRETO', observedModel: 'nombre\nSECRETO', outcome: 'running' });
  restoreDeliveryMetadata(t);
  assert.equal(t.deliveryVerification.status, 'stale');
  assert.equal(t.turnDiagnostics![0]!.outcome, 'unknown');
  assert.doesNotMatch(JSON.stringify(t.turnDiagnostics), /SECRETO|prompt"/);
  const legacy = thread(); restoreDeliveryMetadata(legacy);
  assert.equal(legacy.turnDiagnostics, undefined); assert.equal(legacy.deliveryVerification, undefined);
});

test('diagnóstico: claves heredadas y un acumulado que desborda no producen deltas ficticios', () => {
  const t = thread(), recorder = new TurnDiagnostics();
  recorder.begin(t, 'designer', 'codex', settings, ['texto']);
  recorder.observe(t, { type: 'thread.started', thread_id: 'constructor' });
  recorder.observe(t, done(30, 10, 5)); recorder.finish(t, 'success');
  assert.deepEqual(t.turnDiagnostics![0]!.tokens, { input: 20, cached: 10, output: 5 });
  assert.deepEqual(cumulativeTokenDelta({ input: 0, cached: 0, output: 0 }, { input: Infinity, cached: 0, output: 0 }), { tokenStatus: 'unknown' });
});

test('diagnóstico: tope de llamadas explícito sin crecer los ids del turno', () => {
  const t = thread(), recorder = new TurnDiagnostics(); recorder.begin(t, 'designer', 'codex', settings, ['texto']);
  for (let id = 0; id < 4100; id++) recorder.observe(t, { type: 'item.started', item: { type: 'mcp_tool_call', id: String(id) } });
  recorder.finish(t, 'success');
  assert.equal(t.turnDiagnostics![0]!.toolCalls, 4096);
  assert.equal(t.turnDiagnostics![0]!.toolCountsTruncated, true);
});
