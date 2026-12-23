import type { ChatThread } from '../../core/agents/chat.ts';
import { DiagnosticEvents, isDiagnosticTurn, type DiagnosticCommit, type DiagnosticFrame, type DiagnosticRevision, type DiagnosticTurn } from '../../core/agents/diagnosticEvents.ts';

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
  server?: { turnId: string; preparationMs: number | null; queueWaitMs: number | null; providerStartupMs: number | null; firstResponseMs: number | null };
}

/** Solo memoria local; nunca guarda texto, nombres, imágenes ni errores del proveedor. */
export function createSendDiagnostics(clock = () => performance.now(), options?: { trace?: boolean }) {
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
  // El transporte debe aportar el commit autoritativo y la revisión recibida o comprobada en el lienzo.
  const revisionObserved = (phase: 'received' | 'frame', commit: DiagnosticCommit, observed: DiagnosticRevision) => {
    if (!events || commit?.phase !== 'commit' || commit.clock !== 'server' || !Number.isSafeInteger(commit.elapsedMs) || commit.elapsedMs < 0 ||
        commit.documentKey !== observed.documentKey || commit.revision !== observed.revision) return;
    const entry = records.get(commit.ref);
    if (!entry || entry.value.sentMs === null || entry.value.status === 'rejected' ||
        (phase === 'frame' && entry.value.firstEditableFrameMs !== undefined) ||
        (entry.value.threadId && entry.value.threadId !== commit.threadId) || !sameTurn(entry.traceTurn, commit)) return;
    const { ref, threadId, turnId, participantId } = commit;
    const turn = { ref, threadId, turnId, participantId };
    const event = events.record({ ...turn, phase, clock: 'editor', toolCallId: commit.toolCallId, documentKey: commit.documentKey,
      revision: commit.revision, elapsedMs: elapsed(entry.start, clock()) });
    if (event) {
      entry.traceTurn = turn;
      entry.value.threadId = threadId;
      if (event.phase === 'frame') entry.value.firstEditableFrameMs = event.elapsedMs;
    }
  };
  return {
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
      for (const entry of records.values()) if (entry.value.status === 'pending') entry.value.status = 'unknown';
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
        return [...records.values()].map(({ value, start }) => ({ ...value, ...(value.capture && { capture: { ...value.capture } }), ...(value.server ? { server: { ...value.server } } : {}), status: value.status === 'pending' && now - start - (value.sentMs ?? 0) > 20_000 ? 'unknown' : value.status }));
      } catch { return []; }
    },
  };
}

export const sendDiagnostics = createSendDiagnostics();

declare global { interface Window { readonly javSendDiagnostics: { snapshot: () => SendDiagnostic[] } } }
if (typeof window !== 'undefined') {
  try { Object.defineProperty(window, 'javSendDiagnostics', { value: Object.freeze({ snapshot: sendDiagnostics.snapshot }), configurable: true }); }
  catch { /* El diagnóstico es opcional, también en hosts que sellan window. */ }
}
