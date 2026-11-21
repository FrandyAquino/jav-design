export type RegistryRequest = (action: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>;
const cancelled = () => new Error('Trabajo de registry cancelado.');
/** Inicia una sola vez; los sondeos consultan el recibo y nunca reproducen la operación. */
export async function runRegistryJob(request: RegistryRequest, action: string, params: Record<string, unknown>, signal: AbortSignal, timing: { interval?: number; timeout?: number } = {}): Promise<unknown> {
  signal.throwIfAborted();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let rejectAbort!: (reason: unknown) => void;
  const aborted = new Promise<never>((_, reject) => { rejectAbort = reject; });
  const abort = () => { clearTimeout(timer); void request('cancel').catch(() => {}); rejectAbort(cancelled()); };
  signal.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, timing.timeout ?? 185_000);
  try {
    const start = await Promise.race([request(action, params), aborted]);
    signal.throwIfAborted();
    if (typeof start.jobId !== 'string') throw new Error('El servidor no confirmó el trabajo del registry.');
    while (true) {
      const state = await Promise.race([request('job', { jobId: start.jobId }), aborted]);
      signal.throwIfAborted();
      if (state.state === 'done') return state.result;
      if (state.state === 'cancelled') throw cancelled();
      if (state.state === 'error') throw new Error(typeof state.error === 'string' ? state.error : 'No se pudo completar la conversión.');
      if (state.state !== 'running') throw new Error('Estado de registry desconocido.');
      await Promise.race([new Promise<void>(resolve => { timer = setTimeout(resolve, timing.interval ?? 650); }), aborted]);
    }
  } finally { clearTimeout(timer); clearTimeout(timeout); signal.removeEventListener('abort', abort); }
}
