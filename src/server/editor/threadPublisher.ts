import type { ChatThread } from '../../core/agents/chat.ts';
import { createThreadDelta, snapshotThread } from '../../core/agents/threadDelta.ts';

interface PublishedThread { revision: number; snapshot: ChatThread }
interface Client { incremental: boolean; revisions: WeakMap<ChatThread, number> }

/** Una base por hilo, no por ventana; claves débiles para no retener hilos podados por el runner. */
export class ThreadPublisher<ClientId extends object> {
  private clients = new Map<ClientId, Client>();
  private published = new WeakMap<ChatThread, PublishedThread>();
  constructor(private send: (client: ClientId, data: string) => boolean) {}
  add(client: ClientId) { this.clients.set(client, { incremental: false, revisions: new WeakMap() }); }
  remove(client: ClientId) {
    this.clients.delete(client);
    if (!this.clients.size) this.published = new WeakMap();
  }
  subscribe(client: ClientId, protocol: number) { const state = this.clients.get(client); if (state && protocol === 1) state.incremental = true; }

  private capture(thread: ChatThread, reuseUnchanged = false) {
    const previous = this.published.get(thread);
    const snapshot = snapshotThread(thread);
    if (reuseUnchanged && previous) {
      const delta = createThreadDelta(previous.snapshot, snapshot);
      if (!delta.items.length && !delta.order && !delta.removedHeader?.length && !Object.keys(delta.header).length) return { previous, next: previous };
    }
    const next = { revision: (previous?.revision ?? -1) + 1, snapshot };
    this.published.set(thread, next);
    return { previous, next };
  }

  initial(client: ClientId, message: { threads: ChatThread[] } & Record<string, unknown>) {
    const state = this.clients.get(client);
    if (!state) return;
    const versions = message.threads.map(thread => ({ thread, ...this.capture(thread, true).next }));
    const data = JSON.stringify({ ...message, type: 'agents', threadRevisions: Object.fromEntries(versions.map(v => [v.thread.id, v.revision])) });
    if (this.send(client, data)) for (const v of versions) state.revisions.set(v.thread, v.revision);
  }

  publish(thread: ChatThread) {
    if (!this.clients.size) return;
    const { previous, next } = this.capture(thread);
    let full: string | undefined, delta: string | undefined;
    for (const [client, state] of this.clients) {
      let data: string;
      if (state.incremental && previous && state.revisions.get(thread) === previous.revision) {
        delta ??= JSON.stringify({ type: 'agent:thread-delta', id: thread.id, baseRevision: previous.revision, revision: next.revision,
          delta: createThreadDelta(previous.snapshot, next.snapshot) });
        data = delta;
      } else {
        full ??= JSON.stringify({ type: 'agent:thread', thread: next.snapshot, revision: next.revision });
        data = full;
      }
      if (this.send(client, data)) state.revisions.set(thread, next.revision);
    }
  }

  resync(client: ClientId, thread: ChatThread) {
    const state = this.clients.get(client);
    if (!state) return;
    const { next } = this.capture(thread, true);
    if (this.send(client, JSON.stringify({ type: 'agent:thread', thread: next.snapshot, revision: next.revision }))) state.revisions.set(thread, next.revision);
  }
}
