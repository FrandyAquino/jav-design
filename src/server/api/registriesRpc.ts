import { z } from 'zod';
import { anyForm, isChatCaller, signatureOf } from '../../core/agents/signature.ts';
import type { RegistryResolution } from '../../core/registries/types.ts';
import type { Guards } from './guards.ts';
import type { RegistryResolver } from '../registries/resolver.ts';
import type { RegistrySettings } from '../registries/settings.ts';
import type { RegistryService } from '../registries/service.ts';
import { RegistryJobs } from '../registries/jobs.ts';

const id = z.string().min(1).max(100);
const resolutionsSchema = z.record(z.string().max(1000), z.enum(['local', 'remote', 'both'])).refine(value => Object.keys(value).length <= 500);
export function createRegistriesRpc(deps: { service: RegistryService; resolver: RegistryResolver; settings: RegistrySettings; guards: Guards; isChatAgent: (agent: string) => boolean }) {
  const jobs = new RegistryJobs();
  const attempts = new Map<string, { at: number; failures: number }>();
  let disposed = false, polling = false, pollOwner: string | undefined;
  async function poll() {
    if (disposed || polling || jobs.busy()) return;
    polling = true;
    try {
      const subscriptions = await deps.service.list();
      const s = subscriptions.find(s => {
        const a = attempts.get(s.id), interval = Math.min(7_200_000, 900_000 * 2 ** (a?.failures ?? 0));
        return s.policy !== 'paused' && !s.pinnedHash && Date.now() - Math.max(a?.at ?? 0, Date.parse(s.lastCheckedAt ?? '') || 0) >= interval;
      });
      if (!s || disposed || jobs.busy()) return;
      const owner = 'registry-poll:' + s.id; pollOwner = owner;
      attempts.set(s.id, { at: Date.now(), failures: attempts.get(s.id)?.failures ?? 0 });
      jobs.start(owner, async signal => {
        try {
          const view = await deps.service.check(owner, s.id, signal);
          if (s.policy === 'automatic' && (view.changed || view.consumers.some(c => c.changed)) && !view.conflicts.length && !view.warnings.length && view.items.every(i => i.compatibility === 'compatible') && view.consumers.every(c => !c.error && !c.conflicts.length)) {
            const now = (await deps.service.list()).find(item => item.id === s.id);
            if (now?.policy === 'automatic' && !now.pinnedHash) await deps.service.install(owner, view.token, 'Jav Design', false, () => signal.throwIfAborted());
          }
          attempts.set(s.id, { at: Date.now(), failures: 0 });
          return { ok: true };
        } catch (error) {
          attempts.set(s.id, { at: Date.now(), failures: Math.min(3, (attempts.get(s.id)?.failures ?? 0) + 1) });
          if (!signal.aborted) await deps.service.recordError(s.id).catch(() => {});
          throw error;
        } finally { deps.service.forget(owner); if (pollOwner === owner) pollOwner = undefined; }
      });
    } finally { polling = false; }
  }
  const timer = setInterval(() => { void poll().catch(() => {}); }, 60_000); timer.unref();
  function guard(params: Record<string, unknown>) {
    deps.guards.refuseReadOnly(params);
    const agent = signatureOf(params);
    deps.guards.refuseDocuments(agent);
    if (isChatCaller(params, deps.isChatAgent)) throw new Error('Los registries con red solo están disponibles desde el editor o un agente externo autorizado.');
    if (anyForm(agent, a => deps.guards.groupDocFor(a) !== null)) throw new Error('Un equipo no puede administrar registries.');
  }
  async function request(owner: object | string, p: Record<string, unknown>, editor = false): Promise<unknown> {
    if (p.action === 'list') return { subscriptions: await deps.service.list(), origins: deps.settings.getView() };
    if (p.action === 'history') return { revisions: await deps.service.history(id.parse(p.id)) };
    // Incluye comprobaciones/compilación: también consumen red y recursos, aunque no escriban documentos.
    guard(p);
    if (p.action === 'poll') { await poll(); return { ok: true }; }
    if (p.action === 'settings') {
      if (!editor) throw new Error('Las credenciales se configuran solo desde Ajustes del editor.');
      return { origins: await deps.settings.save(p.settings) };
    }
    if (p.action === 'job') return jobs.read(owner, id.parse(p.jobId));
    if (p.action === 'cancel') { jobs.cancel(owner); deps.service.forget(owner); return { ok: true }; }
    if (['catalog', 'prepare', 'check', 'rollback'].includes(String(p.action))) {
      if (pollOwner) await jobs.cancelAndWait(pollOwner);
      await jobs.waitCancelled(owner);
    }
    if (p.action === 'catalog') return { jobId: jobs.start(owner, signal => deps.resolver.catalog(z.string().max(2048).parse(p.url), signal)) };
    if (p.action === 'prepare') {
      const refs = z.array(z.string().min(1).max(2048)).min(1).max(64).parse(p.references);
      const name = z.string().trim().min(1).max(100).optional().parse(p.name);
      return { jobId: jobs.start(owner, signal => deps.service.prepare(owner, refs, signal, name)) };
    }
    if (p.action === 'check' || p.action === 'rollback') {
      const subId = id.parse(p.id), hash = p.action === 'rollback' ? z.string().regex(/^[a-f0-9]{64}$/).parse(p.hash) : undefined;
      return { jobId: jobs.start(owner, signal => deps.service.check(owner, subId, signal, hash)) };
    }
    if (p.action === 'preview') return deps.service.previewItem(owner, id.parse(p.token), z.number().int().min(0).max(63).parse(p.item));
    if (p.action === 'resolve') return deps.service.resolvePreview(owner, id.parse(p.token), resolutionsSchema.parse(p.resolutions) as Record<string, RegistryResolution>);
    if (p.action === 'install') return deps.service.install(owner, id.parse(p.token), signatureOf(p), p.acceptPartial === true, () => guard(p));
    if (p.action === 'configure') {
      const patch = z.object({ policy: z.enum(['notify', 'automatic', 'paused']).optional(), pinnedHash: z.string().regex(/^[a-f0-9]{64}$/).nullable().optional() }).strict().parse(p.patch);
      return { subscriptions: await deps.service.configure(id.parse(p.id), z.number().int().nonnegative().parse(p.revision), patch) };
    }
    if (p.action === 'disconnect') return deps.service.disconnect(id.parse(p.id), z.number().int().nonnegative().parse(p.revision));
    throw new Error('Acción de registry desconocida.');
  }
  return {
    http: {
      listRegistries: (p: Record<string, unknown>) => request(signatureOf(p), { ...p, action: 'list' }),
      registry: (p: Record<string, unknown>) => request(signatureOf(p), p),
    },
    editor: (owner: object, p: Record<string, unknown>) => request(owner, { ...p, agent: 'Tú' }, true),
    disconnect(owner: object) { jobs.cancel(owner); deps.service.forget(owner); },
    dispose() { disposed = true; clearInterval(timer); jobs.dispose(); },
  };
}
export type RegistriesRpc = ReturnType<typeof createRegistriesRpc>;
