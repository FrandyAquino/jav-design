import { randomUUID } from 'node:crypto';

interface Job {
  owner: object | string; controller: AbortController; expires: number;
  state: 'running' | 'done' | 'error' | 'cancelled'; result?: unknown; error?: string; settled?: Promise<void>;
}
/** Las operaciones largas se consultan por recibo; nunca se repite una escritura por timeout del cliente. */
export class RegistryJobs {
  private jobs = new Map<string, Job>();
  private active = new Set<string>();
  busy(): boolean { return this.active.size > 0; }
  start(owner: object | string, work: (signal: AbortSignal) => Promise<unknown>): string {
    for (const [id, job] of this.jobs) if (job.expires < Date.now() && job.state !== 'running') this.jobs.delete(id);
    if (this.busy()) throw new Error('Ya hay un trabajo de registry activo.');
    if (this.jobs.size >= 16) throw new Error('Demasiados trabajos recientes de registry.');
    const id = randomUUID(), controller = new AbortController();
    const job: Job = { owner, controller, expires: Date.now() + 600_000, state: 'running' };
    this.jobs.set(id, job); this.active.add(id);
    const timer = setTimeout(() => controller.abort(), 180_000);
    const aborted = new Promise<never>((_, reject) => controller.signal.addEventListener('abort', () => reject(new Error('Cancelado')), { once: true }));
    const execution = Promise.resolve().then(() => { controller.signal.throwIfAborted(); return work(controller.signal); }).finally(() => this.active.delete(id));
    job.settled = execution.then(() => {}, () => {});
    void Promise.race([execution, aborted]).then(result => {
      if (controller.signal.aborted) job.state = 'cancelled';
      else { job.result = result; job.state = 'done'; }
    }, () => { job.state = controller.signal.aborted ? 'cancelled' : 'error'; job.error = 'No se pudo completar el trabajo. Comprueba compatibilidad, conexión y límites antes de reintentar.'; })
      .finally(() => clearTimeout(timer));
    return id;
  }
  read(owner: object | string, id: string) {
    const job = this.jobs.get(id);
    if (!job || job.owner !== owner) throw new Error('No se encuentra el trabajo de registry.');
    return { jobId: id, state: job.state, ...(job.result !== undefined ? { result: job.result } : {}), ...(job.error ? { error: job.error } : {}) };
  }
  async cancelAndWait(owner: object | string) {
    this.cancel(owner);
    await Promise.all([...this.jobs.values()].filter(job => job.owner === owner).map(job => job.settled));
  }
  async waitCancelled(owner: object | string) {
    await Promise.all([...this.jobs.values()].filter(job => job.owner === owner && job.controller.signal.aborted).map(job => job.settled));
  }
  cancel(owner: object | string) { for (const job of this.jobs.values()) if (job.owner === owner && job.state === 'running') job.controller.abort(); }
  dispose() { for (const job of this.jobs.values()) job.controller.abort(); this.jobs.clear(); }
}
