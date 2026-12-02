import type { ChatThread } from '../../core/agents/chat.ts';

type Stage = 'preparation' | 'capture' | 'upload';
type Status = 'preparing' | 'pending' | 'accepted' | 'queued' | 'rejected' | 'cancelled' | 'unknown';
export interface SendDiagnostic {
  ref: string;
  status: Status;
  threadId?: string;
  captureMs: number | null;
  uploadMs: number | null;
  preparationMs: number;
  sentMs: number | null;
  ackMs: number | null;
  responseObservedMs: number | null;
  server?: { turnId: string; preparationMs: number | null; queueWaitMs: number | null; providerStartupMs: number | null; firstResponseMs: number | null };
}

/** Solo memoria local; nunca guarda texto, nombres, imágenes ni errores del proveedor. */
export function createSendDiagnostics(clock = () => performance.now()) {
  const records = new Map<string, { value: SendDiagnostic; start: number; last: number; stage: Stage | null }>();
  const safe = <A extends unknown[]>(fn: (...args: A) => void) => (...args: A) => { try { fn(...args); } catch { /* La observación nunca bloquea el envío. */ } };
  const elapsed = (a: number, b: number) => Math.max(0, Math.round(b - a));
  const close = (entry: NonNullable<ReturnType<typeof records.get>>, now: number) => {
    if (entry.stage) {
      const key = `${entry.stage}Ms` as const;
      entry.value[key] = (entry.value[key] ?? 0) + elapsed(entry.last, now);
    }
    entry.last = now;
  };
  return {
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
    observe: safe((thread: Pick<ChatThread, 'id' | 'turnDiagnostics'>) => {
      for (const turn of thread.turnDiagnostics ?? []) {
        const entry = turn.sendRef ? records.get(turn.sendRef) : undefined;
        if (!entry || (entry.value.threadId && entry.value.threadId !== thread.id)) continue;
        entry.value.threadId = thread.id;
        entry.value.server = { turnId: turn.id, preparationMs: turn.preparationMs ?? null, queueWaitMs: turn.queueWaitMs ?? null, providerStartupMs: turn.providerStartupMs ?? null, firstResponseMs: turn.firstResponseMs ?? null };
        if (turn.firstResponseMs != null && entry.value.responseObservedMs === null) entry.value.responseObservedMs = elapsed(entry.start, clock());
      }
    }),
    snapshot: (): SendDiagnostic[] => {
      try {
        const now = clock();
        return [...records.values()].map(({ value, start }) => ({ ...value, ...(value.server ? { server: { ...value.server } } : {}), status: value.status === 'pending' && now - start - (value.sentMs ?? 0) > 20_000 ? 'unknown' : value.status }));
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
