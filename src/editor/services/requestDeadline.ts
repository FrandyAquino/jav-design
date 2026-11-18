export class RequestTimeoutError extends Error {
  constructor() { super("El servidor no confirmó la petición en 30 segundos."); this.name = "RequestTimeoutError"; }
}

/** Bounds the full operation, including response-body reads, without replaying an uncertain write. */
export async function withRequestDeadline<T>(work: (signal: AbortSignal) => Promise<T>, owner?: AbortSignal): Promise<T> {
  owner?.throwIfAborted();
  const controller = new AbortController();
  let interrupt!: (reason: unknown) => void;
  const interrupted = new Promise<never>((_, reject) => { interrupt = reject; });
  const abort = () => { controller.abort(owner?.reason); interrupt(owner?.reason ?? new DOMException("Cancelado", "AbortError")); };
  owner?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => { const error = new RequestTimeoutError(); controller.abort(error); interrupt(error); }, 30_000);
  try { return await Promise.race([work(controller.signal), interrupted]); }
  finally { clearTimeout(timer); owner?.removeEventListener("abort", abort); }
}
