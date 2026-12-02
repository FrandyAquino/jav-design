import { createHash, randomUUID } from 'node:crypto';
import type { AgentProvider, AgentRole, ChatThread, SessionTokens } from '../../core/agents/chat.ts';
import { DESIGN_CRITERIA_VERSION } from '../../core/agents/contextualDesign.ts';
import { MAX_TURN_DIAGNOSTICS, type TurnDiagnostic } from '../../core/agents/deliveryVerification.ts';
import type { AgentSettings } from '../../core/agents/settings.ts';

const object = (value: unknown): Record<string, unknown> | undefined => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const number = (value: unknown): number | undefined => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
const label = (value: unknown): string | undefined => typeof value === 'string' && /^[A-Za-z0-9_.:/+\[\]-]{1,100}$/.test(value) ? value : undefined;
const sessionId = (value: unknown): string | undefined => typeof value === 'string' && /^[A-Za-z0-9.:-]{1,128}$/.test(value) ? value : undefined;

interface Active {
  record: TurnDiagnostic;
  started: number;
  initialSession?: string;
  session?: string;
  baseline: Record<string, SessionTokens>;
  calls: Set<string>;
  errors: Set<string>;
  reset?: boolean;
  completedSession?: string;
  mixedSessions?: boolean;
}

/** Una resta solo es válida con acumulados completos y una base conocida de esa sesión. */
export function cumulativeTokenDelta(before: SessionTokens | undefined, after: SessionTokens): Pick<TurnDiagnostic, 'tokens' | 'tokenStatus'> {
  if (!before || (['input', 'cached', 'output'] as const).some(key => number(before[key]) === undefined || number(after[key]) === undefined)) return { tokenStatus: 'unknown' };
  if (after.input < before.input || after.cached < before.cached || after.output < before.output) return { tokenStatus: 'reset' };
  return { tokenStatus: 'delta', tokens: { input: after.input - before.input, cached: after.cached - before.cached, output: after.output - before.output } };
}

/** Metadatos locales del turno real lanzado; los cuerpos solo se usan para la huella y no se guardan aquí. */
export class TurnDiagnostics {
  private active = new WeakMap<ChatThread, Active>();
  constructor(private clock = () => performance.now()) {}

  begin(thread: ChatThread, role: AgentRole, provider: AgentProvider, settings: AgentSettings, promptParts: readonly string[], timing?: { sendRef: string; preparationMs: number; queueWaitMs: number }) {
    const started = this.clock();
    const record: TurnDiagnostic = {
      id: randomUUID(), role, provider,
      promptHash: createHash('sha256').update(JSON.stringify(promptParts)).digest('hex'),
      criteriaVersion: DESIGN_CRITERIA_VERSION,
      requestedModel: settings.model.slice(0, 100), requestedEffort: settings.effort,
      startedAt: new Date().toISOString(), outcome: 'running', toolCalls: 0, toolErrors: 0, tokenStatus: 'unknown',
      providerStartupMs: null, firstResponseMs: null,
      ...(timing ? { sendRef: timing.sendRef, preparationMs: Math.round(timing.preparationMs), queueWaitMs: Math.round(timing.queueWaitMs) } : {}),
    };
    thread.turnDiagnostics = [...(thread.turnDiagnostics ?? []).slice(-(MAX_TURN_DIAGNOSTICS - 1)), record];
    const initialSession = sessionId(thread.sessions[role]);
    const baseline = Object.fromEntries(Object.entries(thread.usage?.bySession ?? {}).map(([id, tokens]) => [id, { ...tokens }]));
    this.active.set(thread, { record, started, initialSession, session: initialSession, baseline, calls: new Set(), errors: new Set() });
  }

  observe(thread: ChatThread, raw: unknown) {
    const active = this.active.get(thread), ev = object(raw);
    if (!active || !ev) return;
    const record = active.record, item = object(ev.item), message = object(ev.message);
    const elapsed = () => Math.max(0, Math.round(this.clock() - active.started));
    // session de API es identidad local, no confirma que el proveedor esté listo.
    if (record.providerStartupMs === null && (ev.type === 'thread.started' || (ev.type === 'system' && ev.subtype === 'init'))) record.providerStartupMs = elapsed();
    const text = (value: unknown) => typeof value === 'string' && value.trim().length > 0;
    const blocks = ev.type === 'assistant' && Array.isArray(message?.content) ? message.content : [];
    const content = (ev.type === 'text' && text(ev.text)) || ev.type === 'tool_start'
      || ((ev.type === 'item.started' || ev.type === 'item.updated' || ev.type === 'item.completed') && (item?.type === 'mcp_tool_call' || (item?.type === 'agent_message' && text(item.text))))
      || blocks.some(raw => { const block = object(raw); return block?.type === 'tool_use' || (block?.type === 'text' && text(block.text)); });
    if (record.firstResponseMs === null && content) record.firstResponseMs = elapsed();
    if (ev.type === 'thread.started') active.session = sessionId(ev.thread_id);
    if (ev.type === 'system' && ev.subtype === 'init') active.session = sessionId(ev.session_id);
    if (ev.type === 'session') active.session = sessionId(ev.id);
    const observedModel = label(ev.type === 'system' ? ev.model : message?.model ?? (ev.type === 'usage' ? ev.model : undefined));
    if (observedModel) record.observedModel = observedModel;
    const observedEffort = label(ev.type === 'system' ? ev.reasoning_effort ?? ev.effort : undefined);
    if (observedEffort) record.observedEffort = observedEffort;
    const count = (set: Set<string>, id: unknown, field: 'toolCalls' | 'toolErrors') => {
      if (typeof id !== 'string' || id.length > 200 || set.has(id)) return;
      if (set.size >= 4096) { record.toolCountsTruncated = true; return; }
      set.add(id); record[field]++;
    };
    if (ev.type === 'item.started' && item?.type === 'mcp_tool_call') count(active.calls, item.id, 'toolCalls');
    if (ev.type === 'item.completed' && item?.type === 'mcp_tool_call') {
      count(active.calls, item.id, 'toolCalls');
      if (item.status === 'failed' || item.error || object(item.result)?.isError === true) count(active.errors, item.id, 'toolErrors');
    }
    if (ev.type === 'assistant' && Array.isArray(message?.content)) for (const rawBlock of message.content) {
      const block = object(rawBlock);
      if (block?.type === 'tool_use' && block.name !== 'ToolSearch') count(active.calls, block.id, 'toolCalls');
    }
    if (ev.type === 'user' && Array.isArray(message?.content)) for (const rawBlock of message.content) {
      const block = object(rawBlock);
      if (block?.type === 'tool_result' && block.is_error) count(active.errors, block.tool_use_id, 'toolErrors');
    }
    if (ev.type === 'tool_start') count(active.calls, ev.ref, 'toolCalls');
    if (ev.type === 'tool_end' && ev.ok === false) count(active.errors, ev.ref, 'toolErrors');

    let totals: SessionTokens | undefined;
    if (ev.type === 'turn.completed' && record.provider === 'codex') {
      const usage = object(ev.usage), input = number(usage?.input_tokens), cached = number(usage?.cached_input_tokens), output = number(usage?.output_tokens);
      if (input !== undefined && cached !== undefined && output !== undefined && input >= cached) totals = { input: input - cached, cached, output };
    }
    if (ev.type === 'result' && record.provider === 'claude') {
      active.session = sessionId(ev.session_id) ?? active.session;
      const models = object(ev.modelUsage);
      if (models && Object.keys(models).length) {
        totals = { input: 0, cached: 0, output: 0 };
        for (const rawUsage of Object.values(models)) {
          const usage = object(rawUsage), input = number(usage?.inputTokens), output = number(usage?.outputTokens);
          const read = number(usage?.cacheReadInputTokens ?? 0), write = number(usage?.cacheCreationInputTokens ?? 0);
          if (input === undefined || output === undefined || read === undefined || write === undefined) { totals = undefined; break; }
          totals.input += input; totals.cached += read + write; totals.output += output;
        }
        if (Object.keys(models).length === 1) record.observedModel ??= label(Object.keys(models)[0]);
      }
    }
    if (totals && active.session) {
      if (active.completedSession && active.completedSession !== active.session) active.mixedSessions = true;
      active.completedSession = active.session;
      const known = Object.hasOwn(active.baseline, active.session) ? active.baseline[active.session] : undefined;
      const baseline = known ?? (active.initialSession !== active.session ? { input: 0, cached: 0, output: 0 } : undefined);
      delete record.tokens;
      const delta = cumulativeTokenDelta(baseline, totals);
      if (delta.tokenStatus === 'reset') active.reset = true;
      Object.assign(record, active.reset ? { tokenStatus: 'reset' } : active.mixedSessions ? { tokenStatus: 'unknown' } : delta);
    }
  }

  finish(thread: ChatThread, outcome: Exclude<TurnDiagnostic['outcome'], 'running' | 'unknown'>) {
    const active = this.active.get(thread);
    if (!active) return;
    active.record.durationMs = Math.max(0, Math.round(this.clock() - active.started));
    active.record.outcome = outcome;
    active.record.verification = thread.deliveryVerification?.status;
    this.active.delete(thread);
  }
}

/** El historial es dato hostil: solo conserva campos conocidos y nunca restaura una certificación vigente. */
export function restoreDeliveryMetadata(thread: ChatThread) {
  if (thread.deliveryVerification !== undefined) thread.deliveryVerification = { status: 'stale', reason: 'La evidencia anterior debe renovarse tras reiniciar el servidor', roots: [] };
  if (!Array.isArray(thread.turnDiagnostics)) { delete thread.turnDiagnostics; return; }
  thread.turnDiagnostics = thread.turnDiagnostics.slice(-MAX_TURN_DIAGNOSTICS).flatMap(raw => {
    const value = object(raw);
    if (!value || typeof value.promptHash !== 'string' || !/^[a-f0-9]{64}$/.test(value.promptHash) ||
      !['designer', 'ui', 'ux', 'critic'].includes(String(value.role)) || !['claude', 'codex', 'api'].includes(String(value.provider)) ||
      typeof value.startedAt !== 'string' || !Number.isFinite(Date.parse(value.startedAt))) return [];
    const record: TurnDiagnostic = {
      id: typeof value.id === 'string' ? value.id.slice(0, 80) : '', role: value.role as AgentRole, provider: value.provider as AgentProvider,
      promptHash: value.promptHash, criteriaVersion: label(value.criteriaVersion) ?? 'unknown',
      requestedModel: label(value.requestedModel) ?? '', requestedEffort: label(value.requestedEffort) ?? null,
      startedAt: value.startedAt.slice(0, 40), outcome: ['success', 'error', 'stopped'].includes(String(value.outcome)) ? value.outcome as TurnDiagnostic['outcome'] : 'unknown',
      toolCalls: Math.min(number(value.toolCalls) ?? 0, 4096), toolErrors: Math.min(number(value.toolErrors) ?? 0, 4096),
      tokenStatus: value.tokenStatus === 'reset' ? 'reset' : 'unknown',
    };
    if (number(value.durationMs) !== undefined) record.durationMs = value.durationMs as number;
    for (const key of ['preparationMs', 'queueWaitMs', 'providerStartupMs', 'firstResponseMs'] as const) {
      if (number(value[key]) !== undefined) record[key] = value[key] as number;
      else if ((key === 'providerStartupMs' || key === 'firstResponseMs') && value[key] === null) record[key] = null;
    }
    if (value.toolCountsTruncated === true) record.toolCountsTruncated = true;
    const model = label(value.observedModel), effort = label(value.observedEffort);
    if (model) record.observedModel = model;
    if (effort) record.observedEffort = effort;
    const tokens = object(value.tokens);
    if (value.tokenStatus === 'delta' && tokens && ['input', 'cached', 'output'].every(key => number(tokens[key]) !== undefined)) {
      record.tokens = { input: tokens.input as number, cached: tokens.cached as number, output: tokens.output as number }; record.tokenStatus = 'delta';
    }
    if (['verified', 'unverified', 'stale', 'not-required'].includes(String(value.verification))) record.verification = value.verification as TurnDiagnostic['verification'];
    return [record];
  });
}
