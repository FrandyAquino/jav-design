import type { ChatThread } from '../../core/agents/chat.ts';
import { DiagnosticEvents, isDiagnosticTurn, projectDiagnosticEvent, type DiagnosticStage, type FrameObservation, type DiagnosticCommit, type DiagnosticFrame, type DiagnosticRevision, type DiagnosticTurn } from '../../core/agents/diagnosticEvents.ts';

type Stage = 'preparation' | 'capture' | 'upload';
type Status = 'preparing' | 'pending' | 'accepted' | 'queued' | 'rejected' | 'cancelled' | 'unknown';
export interface CaptureTimings {
  prepareMs: number;
  resourcesMs: number;
  rasterMs: number;
  encodeMs: number;
  reused: boolean;
  fallback: boolean;
}
export interface SendDiagnostic {
  ref: string;
  status: Status;
  threadId?: string;
  captureMs: number | null;
  capture?: CaptureTimings;
  uploadMs: number | null;
  preparationMs: number;
  sentMs: number | null;
  ackMs: number | null;
  responseObservedMs: number | null;
  /** Solo con traza y una comprobación de contenido editable para el commit exacto. */
  firstEditableFrameMs?: number;
  visual?: {
    status: FrameObservation;
    processSpawnedMs: number | null;
    runtimeStartedMs: number | null;
    mcpConnectedMs: number | null;
    mcpListedMs: number | null;
    firstRpcMs: number | null;
    writeRpcStartedMs: number | null;
    committedMs: number | null;
    publishedMs: number | null;
    receivedMs: number | null;
    appliedMs: number | null;
    pageKey: string | null;
    documentKey: string | null;
    revision: number | null;
    headRevision: string | null;
    toolCallId: string | null;
  };
  server?: { turnId: string; preparationMs: number | null; queueWaitMs: number | null; providerStartupMs: number | null; firstResponseMs: number | null };
}

/** Solo memoria local; nunca guarda texto, nombres, imágenes ni errores del proveedor. */
export function createSendDiagnostics(clock = () => performance.now(), options?: { trace?: boolean; batchTrace?: boolean }) {
  const events = options?.trace ? new DiagnosticEvents() : undefined;
  const records = new Map<string, { value: SendDiagnostic; start: number; last: number; stage: Stage | null; traceTurn?: DiagnosticTurn }>();
  const safe = <A extends unknown[]>(fn: (...args: A) => void) => (...args: A) => { try { fn(...args); } catch { /* La observación nunca bloquea el envío. */ } };
  const elapsed = (a: number, b: number) => Math.max(0, Math.round(b - a));
  const close = (entry: NonNullable<ReturnType<typeof records.get>>, now: number) => {
    if (entry.stage) {
      const key = `${entry.stage}Ms` as const;
      entry.value[key] = (entry.value[key] ?? 0) + elapsed(entry.last, now);
    }
    entry.last = now;
  };
  const sameTurn = (known: DiagnosticTurn | undefined, turn: DiagnosticTurn) => !known ||
    (known.turnId === turn.turnId && known.threadId === turn.threadId && known.participantId === turn.participantId && known.ref === turn.ref);
  const traceEntry = (turn: DiagnosticTurn) => {
    const entry = records.get(turn.ref);
    if (!entry || entry.value.sentMs === null || entry.value.status === 'rejected' || !isDiagnosticTurn(turn) ||
        (entry.value.threadId && entry.value.threadId !== turn.threadId) || !sameTurn(entry.traceTurn, turn)) return;
    entry.traceTurn = { ref: turn.ref, threadId: turn.threadId, turnId: turn.turnId, participantId: turn.participantId };
    entry.value.threadId = turn.threadId;
    return entry;
  };
  // El transporte debe aportar el commit autoritativo y la revisión recibida o comprobada en el lienzo.
  const revisionObserved = (phase: 'received' | 'frame', commit: DiagnosticCommit, observed: DiagnosticRevision) => {
    if (!events || commit?.phase !== 'commit' || commit.clock !== 'server' || !Number.isSafeInteger(commit.elapsedMs) || commit.elapsedMs < 0 ||
        commit.documentKey !== observed.documentKey || commit.revision !== observed.revision) return;
    const entry = records.get(commit.ref);
    if (!entry || entry.value.sentMs === null || entry.value.status === 'rejected' ||
        (entry.value.threadId && entry.value.threadId !== commit.threadId) || !sameTurn(entry.traceTurn, commit)) return;
    const visual = entry.value.visual;
    // El recibo de un lote posterior puede acreditar la primera capa editable sin reescribir la medición inicial.
    const laterBatch = options?.batchTrace && visual && visual.revision !== null && commit.revision > visual.revision &&
      commit.toolCallId !== visual.toolCallId && ['unobserved', 'hidden', 'outside-view', 'other-page', 'superseded', 'pending'].includes(visual.status);
    if (phase === 'frame' && (entry.value.firstEditableFrameMs !== undefined || (!laterBatch && visual?.status !== 'pending'))) return;
    const { ref, threadId, turnId, participantId } = commit;
    const turn = { ref, threadId, turnId, participantId };
    const event = events.record({ ...turn, phase, clock: 'editor', toolCallId: commit.toolCallId, documentKey: commit.documentKey,
      revision: commit.revision, elapsedMs: elapsed(entry.start, clock()) });
    if (event) {
      entry.traceTurn = turn;
      entry.value.threadId = threadId;
      if (event.phase === 'received' && visual && !laterBatch) visual.receivedMs ??= event.elapsedMs;
      if (event.phase === 'frame') {
        entry.value.firstEditableFrameMs = event.elapsedMs;
        if (visual && !laterBatch) visual.status = 'observed';
      }
    }
  };
  return {
    observeStage: safe((event: DiagnosticStage) => {
      const valid = projectDiagnosticEvent(event);
      if (!valid || valid.clock !== 'server') return;
      const visual = traceEntry(valid)?.value.visual;
      if (!visual) return;
      switch (valid.phase) {
        case 'process-spawned': visual.processSpawnedMs ??= valid.elapsedMs; return;
        case 'runtime-started': visual.runtimeStartedMs ??= valid.elapsedMs; return;
        case 'mcp-connected': visual.mcpConnectedMs ??= valid.elapsedMs; return;
        case 'mcp-listed': visual.mcpListedMs ??= valid.elapsedMs; return;
        case 'first-rpc': visual.firstRpcMs ??= valid.elapsedMs; return;
        case 'no-change': if (visual.status === 'pending' && visual.committedMs === null) visual.status = 'no-change'; return;
        case 'turn-error': if (visual.status === 'pending' && visual.committedMs === null) visual.status = 'turn-error'; return;
        case 'stopped': if (visual.status === 'pending') visual.status = 'cancelled'; return;
      }
    }),
    observeCommit: safe((commit: DiagnosticCommit, pageKey: string, status: FrameObservation, publishedMs?: number, headRevision?: string) => {
      const valid = projectDiagnosticEvent(commit);
      if (valid?.phase !== 'commit' || !/^[a-f0-9-]{36}$/.test(pageKey)) return;
      const visual = traceEntry(valid)?.value.visual;
      if (!visual || visual.status !== 'pending') return;
      if (visual.committedMs !== null && (visual.revision !== valid.revision || visual.documentKey !== valid.documentKey ||
          visual.toolCallId !== valid.toolCallId || visual.pageKey !== pageKey)) return;
      visual.status = status;
      visual.committedMs = valid.elapsedMs;
      visual.writeRpcStartedMs = valid.rpcStartedMs ?? null;
      visual.pageKey = pageKey;
      visual.documentKey = valid.documentKey;
      // Un commit en otro documento no tiene secuencia de delta en este editor.
      visual.revision = status === 'other-page' && publishedMs === undefined ? null : valid.revision;
      if (typeof headRevision === 'string' && /^[a-f0-9]{1,64}-[0-9]{1,16}$/.test(headRevision)) visual.headRevision = headRevision;
      visual.toolCallId = valid.toolCallId;
      if (publishedMs !== undefined && Number.isSafeInteger(publishedMs) && publishedMs >= valid.elapsedMs) visual.publishedMs = publishedMs;
    }),
    applied: safe((commit: DiagnosticCommit) => {
      const entry = traceEntry(commit);
      const visual = entry?.value.visual;
      if (entry && visual?.status === 'pending' && visual.receivedMs !== null && visual.revision === commit.revision && visual.toolCallId === commit.toolCallId) {
        visual.appliedMs ??= elapsed(entry.start, clock());
      }
    }),
    received: safe((commit: DiagnosticCommit, received: DiagnosticRevision) => revisionObserved('received', commit, received)),
    frame: safe((commit: DiagnosticCommit, visible: DiagnosticFrame) => {
      if (visible.editableToolCallId === commit.toolCallId) revisionObserved('frame', commit, visible);
    }),
    traceSnapshot: () => events?.snapshot() ?? [],
    capture: safe((ref: string, timing: CaptureTimings) => {
      const entry = records.get(ref);
      if (!entry || entry.stage !== 'capture' || entry.value.status !== 'preparing') return;
      const { prepareMs, resourcesMs, rasterMs, encodeMs, reused, fallback } = timing;
      if (![prepareMs, resourcesMs, rasterMs, encodeMs].every(n => Number.isFinite(n) && n >= 0)) return;
      entry.value.capture = { prepareMs, resourcesMs, rasterMs, encodeMs, reused: reused === true, fallback: fallback === true };
    }),
    begin: safe((ref: string, threadId?: string | null) => {
      const existing = records.get(ref);
      if (existing) { if (threadId && !existing.value.threadId) existing.value.threadId = threadId; return; }
      const start = clock();
      records.set(ref, { start, last: start, stage: 'preparation', value: { ref, ...(threadId ? { threadId } : {}), status: 'preparing', captureMs: null, uploadMs: null, preparationMs: 0, sentMs: null, ackMs: null, responseObservedMs: null } });
      if (records.size > 50) records.delete(records.keys().next().value!);
    }),
    stage: safe((ref: string, stage: Stage) => {
      const entry = records.get(ref); if (!entry || entry.value.status !== 'preparing') return;
      close(entry, clock()); entry.stage = stage;
    }),
    sent: safe((ref: string) => {
      const entry = records.get(ref); if (!entry || entry.value.status !== 'preparing') return;
      const now = clock(); close(entry, now); entry.stage = null;
      entry.value.sentMs = elapsed(entry.start, now); entry.value.status = 'pending';
      if (events) entry.value.visual = {
        status: 'pending', processSpawnedMs: null, runtimeStartedMs: null, mcpConnectedMs: null, mcpListedMs: null,
        firstRpcMs: null, writeRpcStartedMs: null, committedMs: null, publishedMs: null, receivedMs: null, appliedMs: null, pageKey: null, documentKey: null, revision: null, headRevision: null, toolCallId: null,
      };
    }),
    ack: safe((ref: string, status: 'accepted' | 'queued', threadId: string) => {
      const entry = records.get(ref); if (!entry || !['pending', 'unknown'].includes(entry.value.status)) return;
      if (entry.value.threadId && entry.value.threadId !== threadId) return;
      entry.value.ackMs = elapsed(entry.start, clock()); entry.value.status = status; entry.value.threadId = threadId;
    }),
    cancel: safe((ref: string) => {
      const entry = records.get(ref); if (!entry || entry.value.status !== 'preparing') return;
      close(entry, clock()); entry.stage = null; entry.value.status = 'cancelled';
    }),
    reject: safe((ref: string) => {
      const entry = records.get(ref); if (entry && ['pending', 'unknown'].includes(entry.value.status)) entry.value.status = 'rejected';
    }),
    connectionLost: safe(() => {
      for (const { value } of records.values()) {
        if (value.status === 'pending') value.status = 'unknown';
        if (value.visual?.status === 'pending') value.visual.status = 'disconnected';
      }
    }),
    observe: safe((thread: Pick<ChatThread, 'id' | 'turnDiagnostics' | 'team'>) => {
      for (const turn of thread.turnDiagnostics ?? []) {
        const entry = turn.sendRef ? records.get(turn.sendRef) : undefined;
        if (!entry || (entry.value.threadId && entry.value.threadId !== thread.id)) continue;
        const key = { ref: entry.value.ref, threadId: thread.id, turnId: turn.id, participantId: thread.team?.participantId ?? thread.id };
        if (events && (!sameTurn(entry.traceTurn, key) || entry.value.status === 'rejected' || entry.value.status === 'cancelled')) continue;
        entry.value.threadId = thread.id;
        entry.value.server = { turnId: turn.id, preparationMs: turn.preparationMs ?? null, queueWaitMs: turn.queueWaitMs ?? null, providerStartupMs: turn.providerStartupMs ?? null, firstResponseMs: turn.firstResponseMs ?? null };
        if (events && !entry.traceTurn && entry.value.sentMs !== null && entry.value.status !== 'rejected') {
          if (isDiagnosticTurn(key)) entry.traceTurn = key;
        }
        if (turn.firstResponseMs != null && entry.value.responseObservedMs === null) {
          entry.value.responseObservedMs = elapsed(entry.start, clock());
          if (entry.traceTurn?.turnId === turn.id && entry.traceTurn.participantId === (thread.team?.participantId ?? thread.id)) {
            events?.record({ ...entry.traceTurn, phase: 'response-observed', clock: 'editor', elapsedMs: entry.value.responseObservedMs });
          }
        }
      }
    }),
    snapshot: (): SendDiagnostic[] => {
      try {
        const now = clock();
        return [...records.values()].map(({ value, start }) => ({ ...value, ...(value.capture && { capture: { ...value.capture } }), ...(value.visual && { visual: { ...value.visual } }), ...(value.server ? { server: { ...value.server } } : {}), status: value.status === 'pending' && now - start - (value.sentMs ?? 0) > 20_000 ? 'unknown' : value.status }));
      } catch { return []; }
    },
  };
}

function traceEnabled() {
  try { return globalThis.localStorage?.getItem("jav.agentTrace") === "1"; }
  catch { return false; }
}
export const batchTraceEnabled = traceEnabled();
export const sendDiagnostics = createSendDiagnostics(undefined, { trace: true, batchTrace: batchTraceEnabled });

declare global { interface Window { readonly javSendDiagnostics: { snapshot: () => SendDiagnostic[] } } }
if (typeof window !== 'undefined') {
  try { Object.defineProperty(window, 'javSendDiagnostics', { value: Object.freeze({ snapshot: sendDiagnostics.snapshot }), configurable: true }); }
  catch { /* El diagnóstico es opcional, también en hosts que sellan window. */ }
}
