import { isDeepStrictEqual } from 'node:util';
import { libraryUnits } from '../../core/library/shared.ts';
import { addsRemote, findLibraryLink, type LibraryActionResult } from '../api/libraryRpc.ts';
import type { LibrarySource } from '../../core/library/sync.ts';
import { signatureOf } from '../../core/agents/signature.ts';
import { createHash, randomUUID } from 'node:crypto';
import { cloneDocumentData } from '../../core/model/clone.ts';
import { planUse, validateSynced } from '../../core/library/sync.ts';
import { registryDocumentsEqual } from '../../core/registries/sync.ts';
import { mergeRegistryKit, mergeRegistryConsumer } from '../../core/registries/sync.ts';
import type { JavDocument } from '../../core/model/types.ts';
import type { RegistryGraph, RegistryConvertedKit, RegistryOrigin, RegistryResolution, RegistryMergeResult } from '../../core/registries/types.ts';
import type { RegistryPreviewView, RegistrySubscriptionView } from '../../core/registries/protocol.ts';
import type { DocStore } from '../storage/documents.ts';
import type { Exclusive } from '../api/docLocks.ts';
import type { RegistryStore, RegistrySubscription, RegistryStoredRevision } from './store.ts';
import { assertWebFrameOrigin } from '../api/editorOrigin.ts';
import { WEB_FRAME_AGENT_MESSAGE } from '../../core/model/webFrame.ts';

/** C12: el contenido de un registry (red, conversión, sincronización automática) nunca pone ni cambia un frame web. */
const NO_EDITOR_ORIGIN = Object.freeze({});

export function registryDocumentHash(doc: JavDocument): string {
  const copy = cloneDocumentData(doc); copy.meta.updatedAt = ''; copy.meta.createdAt = ''; if (copy.library) copy.library.publishedAt = '';
  return createHash('sha256').update(JSON.stringify(copy)).digest('hex');
}
interface ConsumerPlan { docId: string; before: JavDocument; revision: string; plan: RegistryMergeResult }
interface Preview {
  owner: object | string; expires: number; graph: RegistryGraph; kit: RegistryConvertedKit;
  origin: RegistryOrigin; subscription?: RegistrySubscription; before?: JavDocument; revision?: string;
  consumers: ConsumerPlan[]; view: RegistryPreviewView; resolutions: Record<string, RegistryResolution>;
}
export interface RegistryServiceDeps {
  documents: DocStore; storage: RegistryStore; exclusive: Exclusive;
  resolve: (references: string[], signal: AbortSignal) => Promise<RegistryGraph>;
  convert: (graph: RegistryGraph, options: { signal: AbortSignal; name?: string }) => Promise<RegistryConvertedKit>;
}
export class RegistryService {
  private previews = new Map<string, Preview>();
  private writing = false;
  constructor(private deps: RegistryServiceDeps) {}
  async list(): Promise<RegistrySubscriptionView[]> {
    return (await this.deps.storage.list()).map(s => ({ id: s.id, name: s.origin.name, url: s.origin.url, docId: s.docId, libraryId: s.libraryId, policy: s.policy, installedHash: s.installedHash, availableHash: s.availableHash, pinnedHash: s.pinnedHash, lastCheckedAt: s.lastCheckedAt, error: s.error, revision: s.revision }));
  }
  async prepare(owner: object | string, refs: string[], signal: AbortSignal, name?: string): Promise<RegistryPreviewView> {
    const graph = await this.deps.resolve(refs, signal);
    const key = createHash('sha256').update([...graph.roots].sort().join('\n')).digest('hex').slice(0, 24);
    const existing = (await this.deps.storage.list()).find(s => s.id === key);
    const prior = existing ? await this.deps.storage.getRevision(key, existing.installedHash) : null;
    const kit = await this.convertChanged(graph, signal, name, prior); signal.throwIfAborted();
    validateSynced(kit.document);
    if (!kit.items.some(item => item.nodes.length && item.compatibility !== 'unsupported')) throw new Error('Ningún elemento produjo capas editables compatibles.');
    if (existing) return this.prepareUpdate(owner, existing, graph, kit, signal);
    const origin: RegistryOrigin = { id: key, name: name || kit.document.name, url: graph.roots[0]!, namespace: graph.items.find(i => i.url === graph.roots[0])?.namespace };
    kit.document.library = { id: `lib-${key.slice(0, 10)}`, name: origin.name, publishedAt: new Date().toISOString() };
    return this.cache({ owner, graph, kit, origin, consumers: [], resolutions: {} });
  }
  async check(owner: object | string, id: string, signal: AbortSignal, rollbackHash?: string): Promise<RegistryPreviewView> {
    const s = await this.reconcileSubscription(await this.requireSubscription(id));
    const old = await this.deps.storage.getRevision(id, s.installedHash);
    if (!old) throw new Error('Falta la revisión base del registry.');
    if (rollbackHash) {
      const target = await this.deps.storage.getRevision(id, rollbackHash);
      if (!target) throw new Error('No se encuentra esa revisión.');
      return this.prepareUpdate(owner, s, target.graph, target.kit, signal);
    }
    const graph = await this.deps.resolve(old.graph.roots, signal); signal.throwIfAborted();
    const kit = await this.convertChanged(graph, signal, s.origin.name, old);
    return this.prepareUpdate(owner, s, graph, kit, signal);
  }
  private async convertChanged(graph: RegistryGraph, signal: AbortSignal, name?: string, prior?: RegistryStoredRevision | null): Promise<RegistryConvertedKit> {
    if (prior?.graph.hash === graph.hash) return structuredClone(prior.kit);
    if (!prior) return this.deps.convert(graph, { signal, name });
    const changed = graph.roots.filter(url => {
      const before = prior.graph.items.find(i => i.url === url), next = graph.items.find(i => i.url === url);
      return !before || !next || before.hash !== next.hash || before.dependencyHash !== next.dependencyHash;
    });
    // Conserva la identidad de página del kit aunque cambie el subconjunto que necesita renderizarse.
    const converted = changed.length ? await this.deps.convert({ ...graph, roots: changed }, { signal, name }) : structuredClone(prior.kit);
    const items = graph.roots.flatMap(url => { const item = (changed.includes(url) ? converted.items : prior.kit.items).find(i => i.url === url); return item ? [structuredClone(item)] : []; });
    if (converted.items.some(item => item.compatibility === 'unsupported' && prior.kit.items.some(old => old.url === item.url && old.nodes.length))) throw new Error('La nueva conversión falló. Se conserva la versión anterior del kit.');
    const document = cloneDocumentData(converted.document);
    document.pages = [{ ...prior.kit.document.pages[0]!, children: items.flatMap(i => i.nodes) }];
    document.variables = Object.assign({}, ...items.map(i => i.variables));
    const themes = new Map(items.flatMap(i => i.themes).map(t => [t.id, t]));
    if (themes.size) document.themes = [...themes.values()]; else delete document.themes;
    document.meta.createdAt = prior.kit.document.meta.createdAt;
    return { ...converted, items, document, hash: createHash('sha256').update(graph.hash + converted.converterVersion).digest('hex') };
  }
  private async prepareUpdate(owner: object | string, s: RegistrySubscription, graph: RegistryGraph, raw: RegistryConvertedKit, signal: AbortSignal) {
    const kit = structuredClone(raw);
    const current = await this.deps.documents.getVersioned(s.docId); signal.throwIfAborted();
    if (current.doc.library?.id !== s.libraryId) throw new Error('El kit dejó de estar publicado o cambió de identidad.');
    kit.document.library = structuredClone(current.doc.library);
    kit.document.name = current.doc.name;
    const installed = await this.deps.storage.getRevision(s.id, s.installedHash);
    if (!installed) throw new Error('Falta la base de sincronización.');
    const base = cloneDocumentData(installed.kit.document); base.library = structuredClone(current.doc.library);
    const plan = mergeRegistryKit(base, current.doc, kit.document, {}, true);
    const p: Omit<Preview, 'view' | 'expires'> = { owner, graph, kit, origin: s.origin, subscription: s, before: current.doc, revision: current.revision, consumers: [], resolutions: {} };
    const view = this.cache(p, plan);
    if (graph.items.some(i => !installed.graph.items.some(old => old.url === i.url))) view.warnings.push('El origen añadió dependencias; revisa la actualización antes de aplicarla.');
    await this.deps.storage.save({ ...s, lastCheckedAt: new Date().toISOString(), availableHash: kit.hash !== s.installedHash ? kit.hash : undefined, error: undefined }, s.revision);
    // La consulta actualiza solo metadata privada; la revisión de la vista se fija después de ese CAS.
    const cached = this.previews.get(view.token)!; cached.subscription = await this.requireSubscription(s.id);
    await this.planConsumers(cached, plan.document);
    return cached.view;
  }
  private cache(p: Omit<Preview, 'view' | 'expires'>, plan?: RegistryMergeResult): RegistryPreviewView {
    for (const [key, prior] of this.previews) if (prior.expires < Date.now()) this.previews.delete(key);
    if (this.previews.size >= 8) throw new Error('Cierra una vista previa antes de preparar otra.');
    const token = randomUUID();
    const view: RegistryPreviewView = { token, subscriptionId: p.subscription?.id, hash: p.kit.hash, name: p.origin.name,
      document: plan?.document ?? p.kit.document, conflicts: plan?.conflicts ?? [], warnings: [...p.graph.warnings, ...(plan?.warnings ?? [])], changed: plan?.changed ?? true, consumers: [],
      items: p.kit.items.map(item => ({ name: item.name, url: item.url, compatibility: item.compatibility, reasons: item.reasons, preview: item.samples[0]?.originalPreview, componentId: item.samples[0]?.componentId, author: p.graph.items.find(i => i.url === item.url)?.item.author, license: p.graph.items.find(i => i.url === item.url)?.item.license, dependencies: p.graph.items.find(i => i.url === item.url)?.item.dependencies, nodes: item.coverage.nativeNodes })) };
    this.previews.set(token, { ...p, view, expires: Date.now() + 600_000 }); return view;
  }
  private async planConsumers(p: Preview, source: JavDocument) {
    if (!p.subscription) return;
    const { documents, storage } = this.deps;
    let versions: RegistryStoredRevision[] | undefined;
    const effectiveHash = registryDocumentHash(source);
    p.consumers = []; p.view.consumers = [];
    for (const info of await documents.list()) {
      if (info.id === p.subscription.docId) continue;
      const current = await documents.getVersioned(info.id);
      const link = current.doc.libraries?.find(l => l.id === p.subscription!.libraryId);
      if (!link) continue;
      // Una revisión candidata solo es base si reproduce todas las huellas de las copias vinculadas.
      const { findRegistryConsumerBase } = await import('../../core/registries/sync.ts');
      const savedBase = link.registryBase ? await storage.getRevision(p.subscription.id + '-effective', link.registryBase) : null;
      if (!savedBase && !link.registryBase && !versions) {
        versions = [];
        for (const h of await storage.history(p.subscription.id)) { const v = await storage.getRevision(p.subscription.id, h.hash); if (v) versions.push(v); }
      }
      const base = savedBase ? { docId: p.subscription.docId, doc: savedBase.kit.document } : !link.registryBase ? findRegistryConsumerBase(current.doc, link.id, (versions ?? []).map(v => ({ docId: p.subscription!.docId, doc: v.kit.document }))) : null;
      if (!base) { p.view.consumers.push({ docId: info.id, name: info.name, conflicts: [], changed: false, error: 'La base del vínculo es ambigua; revisa el documento antes de sincronizar.' }); continue; }
      try {
        const plan = mergeRegistryConsumer(base, current.doc, { docId: p.subscription.docId, doc: source }, link.id, Object.fromEntries(Object.entries(p.resolutions).filter(([key]) => key.startsWith(info.id + ':')).map(([key, value]) => [key.slice(info.id.length + 1), value])));
        const nextLink = plan.document.libraries?.find(l => l.id === link.id);
        if (nextLink && effectiveHash && (plan.changed || !plan.conflicts.length)) { nextLink.registryBase = effectiveHash; if (link.registryBase !== effectiveHash) plan.changed = true; }
        p.consumers.push({ docId: info.id, before: current.doc, revision: current.revision, plan });
        p.view.consumers.push({ docId: info.id, name: info.name, conflicts: plan.conflicts.map(c => ({ ...c, id: info.id + ":" + c.id })), changed: plan.changed });
      } catch { p.view.consumers.push({ docId: info.id, name: info.name, conflicts: [], changed: false, error: 'El vínculo requiere revisión manual; se conserva el documento.' }); }
    }
  }
  private preview(owner: object | string, token: string): Preview {
    const p = this.previews.get(token);
    if (!p || p.owner !== owner || p.expires < Date.now()) throw new Error('La vista previa venció. Comprueba los cambios otra vez.');
    return p;
  }
  previewItem(owner: object | string, token: string, index: number) {
    const view = this.preview(owner, token).view;
    if (!view.items[index]) throw new Error('Elemento de vista previa inexistente.');
    return { ...view, items: [{ ...view.items[index]!, previewIndex: index }] };
  }
  async resolvePreview(owner: object | string, token: string, resolutions: Record<string, RegistryResolution>) {
    const p = this.preview(owner, token);
    p.resolutions = { ...resolutions };
    if (p.subscription && p.before) {
      const base = await this.deps.storage.getRevision(p.subscription.id, p.subscription.installedHash);
      if (!base) throw new Error('Falta la revisión base.');
      const plan = mergeRegistryKit(base.kit.document, p.before, p.kit.document, resolutions, true);
      p.view.document = plan.document; p.view.conflicts = plan.conflicts; p.view.changed = plan.changed;
      await this.planConsumers(p, plan.document);
    }
    return p.view;
  }
  async install(owner: object | string, token: string, agent: string, acceptPartial: boolean, guard: () => void): Promise<Record<string, unknown>> {
    if (this.writing) throw new Error('Espera la escritura anterior del registry.');
    this.writing = true;
    try {
      guard(); const p = this.preview(owner, token);
      if (!acceptPartial && p.kit.items.some(i => i.compatibility !== 'compatible')) throw new Error('Revisa y acepta los elementos parciales u omitidos antes de importar.');
      if (p.view.conflicts.length) throw new Error('Resuelve los conflictos del kit antes de aplicar.');
      validateSynced(p.view.document);
      // Primera instalación: un kit de un registry es dato remoto y nunca trae direcciones de frame web (C12).
      if (!p.subscription) assertWebFrameOrigin(NO_EDITOR_ORIGIN, { pages: [] }, p.view.document);
      const { storage, documents, exclusive } = this.deps;
      const now = new Date().toISOString();
      let s = p.subscription;
      if (!s) {
        if (await storage.get(p.origin.id)) throw new Error('El origen ya está instalado. Comprueba su revisión.');
        await storage.saveRevision(p.origin.id, { hash: p.kit.hash, createdAt: now, graph: p.graph, kit: p.kit });
        guard();
        const matching = (await documents.list()).filter(d => d.library?.id === p.view.document.library!.id);
        if (matching.length > 1) throw new Error('Identidad de librería duplicada; resuelve la ambigüedad antes de importar.');
        if (matching[0] && registryDocumentHash(await documents.get(matching[0].id)) !== registryDocumentHash(p.view.document)) throw new Error('Ya existe una librería con esta identidad y otro contenido. Se conserva intacta.');
        const docId = matching[0]?.id ?? await documents.createPublishedLibrary(p.view.document);
        s = { id: p.origin.id, origin: p.origin, docId, libraryId: p.view.document.library!.id, policy: 'notify', installedHash: p.kit.hash, revision: 0, createdAt: now, updatedAt: now };
        // El token se consume antes de persistir: un fallo posterior no vuelve a crear el documento.
        this.previews.delete(token);
        await storage.save(s);
        return { ok: true, subscriptionId: s.id, docId, libraryId: s.libraryId, consumers: [] };
      }
      const fresh = await this.requireSubscription(s.id);
      if (fresh.revision !== s.revision) throw new Error('La suscripción cambió; vuelve a comprobar.');
      if (fresh.pinnedHash && fresh.pinnedHash !== p.kit.hash) throw new Error('La revisión está fijada. Quita el pin antes de aplicar otra.');
      await storage.saveRevision(s.id, { hash: p.kit.hash, createdAt: now, graph: p.graph, kit: p.kit }, [s.installedHash, ...(s.pinnedHash ? [s.pinnedHash] : [])]);
      await exclusive(s.docId, async () => {
        guard(); const current = await documents.getVersioned(s!.docId);
        if (current.revision !== p.revision || current.doc !== p.before) throw new Error('El kit cambió después de la vista previa.');
        if (p.view.changed && registryDocumentHash(current.doc) !== registryDocumentHash(p.view.document)) {
          const intent = { id: randomUUID(), subscriptionId: s!.id, docId: s!.docId, beforeHash: registryDocumentHash(current.doc), afterHash: registryDocumentHash(p.view.document), revisionHash: p.kit.hash, beforeRevisionHash: s!.installedHash, createdAt: now };
          await storage.prepareIntent(intent); guard();
          assertWebFrameOrigin(NO_EDITOR_ORIGIN, current.doc, p.view.document);
          if (!await documents.commitIf(s!.docId, current.doc, p.view.document, { agent, summary: 'Sincronizar registry', nodeIds: [] })) throw new Error('El kit cambió durante la sincronización.');
          await documents.flush(); await storage.reconcileIntent(intent.id, registryDocumentHash(await documents.get(s!.docId)));
        }
      });
      this.previews.delete(token);
      await storage.save({ ...s, installedHash: p.kit.hash, availableHash: undefined, error: undefined, updatedAt: now }, s.revision);
      if (p.consumers.some(c => c.plan.changed && !c.plan.conflicts.length)) await this.captureSource({ docId: s.docId, doc: p.view.document });
      const results: { docId: string; ok: boolean; changed?: boolean; error?: string }[] = p.view.consumers.filter(c => c.error).map(c => ({ docId: c.docId, ok: false, error: c.error }));
      for (const c of p.consumers) {
        if (c.plan.conflicts.length) { results.push({ docId: c.docId, ok: false, error: 'Conflictos pendientes; documento conservado.' }); continue; }
        try {
          await exclusive(c.docId, async () => {
            guard(); const current = await documents.getVersioned(c.docId);
            if (current.revision !== c.revision || current.doc !== c.before) throw new Error('El documento cambió.');
            if (!c.plan.changed) return;
            validateSynced(c.plan.document);
            assertWebFrameOrigin(NO_EDITOR_ORIGIN, current.doc, c.plan.document);
            if (!await documents.commitIf(c.docId, current.doc, c.plan.document, { agent, summary: 'Actualizar kit de registry', nodeIds: [] })) throw new Error('El documento cambió.');
            await documents.flush();
          }); results.push({ docId: c.docId, ok: true, changed: c.plan.changed });
        } catch (err) { results.push({ docId: c.docId, ok: false, error: err instanceof Error && err.message === WEB_FRAME_AGENT_MESSAGE ? WEB_FRAME_AGENT_MESSAGE : 'El documento cambió o no pudo guardarse; vuelve a comprobar.' }); }
      }
      return { ok: true, subscriptionId: s.id, docId: s.docId, libraryId: s.libraryId, consumers: results };
    } finally { this.writing = false; }
  }
  async captureSource(source: LibrarySource): Promise<string | undefined> {
    const s = (await this.deps.storage.list()).find(s => s.libraryId === source.doc.library?.id && s.docId === source.docId);
    if (!s) return undefined;
    const hash = registryDocumentHash(source.doc);
    const existing = await this.deps.storage.getRevision(s.id + '-effective', hash);
    if (existing) {
      if (registryDocumentHash(existing.kit.document) !== hash) throw new Error('La base efectiva no coincide con su huella.');
      return hash;
    }
    const protectedHashes: string[] = [];
    for (const info of await this.deps.documents.list()) {
      const doc = await this.deps.documents.get(info.id);
      for (const link of doc.libraries ?? []) if (link.id === s.libraryId && link.registryBase) protectedHashes.push(link.registryBase);
    }
    await this.deps.storage.saveRevision(s.id + '-effective', { hash, createdAt: new Date().toISOString(), graph: { hash, roots: [], items: [], warnings: [] }, kit: { hash, document: source.doc, items: [], converterVersion: 'registry-effective-v1' } }, protectedHashes);
    return hash;
  }
  /** jav_library actualiza el kit ya instalado sin abrir una nueva salida a red. */
  async updateConsumer(params: Record<string, unknown>, docId: string, guard: () => void): Promise<LibraryActionResult | undefined> {
    guard();
    const snapshot = await this.deps.documents.getVersioned(docId);
    const query = typeof params.library === 'string' ? params.library : '';
    const link = findLibraryLink(snapshot.doc, query);
    if (!link) return undefined;
    const sub = (await this.deps.storage.list()).find(s => s.libraryId === link.id);
    if (!sub) return undefined;
    const versions: RegistryStoredRevision[] = [];
    if (!link.registryBase) for (const h of await this.deps.storage.history(sub.id)) { const v = await this.deps.storage.getRevision(sub.id, h.hash); if (v) versions.push(v); }
    const { findRegistryConsumerBase } = await import('../../core/registries/sync.ts');
    const savedBase = link.registryBase ? await this.deps.storage.getRevision(sub.id + '-effective', link.registryBase) : null;
    const base = savedBase ? { docId: sub.docId, doc: savedBase.kit.document } : !link.registryBase ? findRegistryConsumerBase(snapshot.doc, link.id, versions.map(v => ({ docId: sub.docId, doc: v.kit.document }))) : null;
    if (!base) throw new Error('La base de este vínculo requiere revisión en Registries. No se modificó el documento.');
    const source = await this.deps.documents.getVersioned(sub.docId);
    const plan = mergeRegistryConsumer(base, snapshot.doc, { docId: sub.docId, doc: source.doc }, link.id);
    let added: LibraryActionResult['added'] = [];
    if (params.action === 'use' && !plan.conflicts.length) {
      const used = planUse(plan.document, { docId: sub.docId, doc: source.doc }, params.components as string[], { prefix: link.prefix, pageId: link.page, now: new Date().toISOString(), ...(params.variables ? { mode: params.variables as 'keep' | 'replace' | 'rename' } : {}) });
      for (const key of link.owned ?? []) { if (plan.document.variables[key]) used.doc.variables[key] = structuredClone(plan.document.variables[key]); else delete used.doc.variables[key]; }
      for (const axis of plan.document.themes ?? []) { const at = used.doc.themes?.findIndex(a => a.id === axis.id) ?? -1; if (at >= 0) used.doc.themes![at] = structuredClone(axis); }
      plan.document = used.doc; plan.changed = !registryDocumentsEqual(snapshot.doc, used.doc); added = used.added;
    }
    if (params.noRemote === true && addsRemote(snapshot.doc, plan.document)) throw new Error('La librería trae recursos remotos no permitidos.');
    if (plan.conflicts.length) throw new Error('Hay conflictos de registry. Usa Sincronizar ahora para revisarlos; se conservan tus cambios.');
    const effectiveHash = await this.captureSource({ docId: sub.docId, doc: source.doc });
    const nextLink = plan.document.libraries?.find(l => l.id === link.id);
    if (nextLink && effectiveHash) { nextLink.registryBase = effectiveHash; if (link.registryBase !== effectiveHash) plan.changed = true; }
    await this.deps.exclusive(docId, async () => {
      guard();
      if (this.deps.documents.headRevision(sub.docId) !== source.revision || this.deps.documents.headRevision(docId) !== snapshot.revision) throw new Error('La librería o el documento cambió.');
      // C12: solo `jav_library` desde el WS del editor (`EDITOR_ORIGIN` en `params`) copia o cambia un frame web.
      assertWebFrameOrigin(params, snapshot.doc, plan.document);
      if (plan.changed && !await this.deps.documents.commitIf(docId, snapshot.doc, plan.document, { agent: signatureOf(params), summary: 'Actualizar kit de registry', nodeIds: [] })) throw new Error('El documento cambió.');
      if (plan.changed) await this.deps.documents.flush();
    });
    const previous = new Map((snapshot.doc.pages.find(p => p.id === link.page)?.children ?? []).map(n => [n.id, n]));
    const nextRoots = plan.document.pages.find(p => p.id === link.page)?.children ?? [];
    const nextIds = new Set(nextRoots.map(n => n.id)), sourceUnits = new Set(libraryUnits(source.doc).map(u => u.id));
    return { ok: true, action: params.action === 'use' ? 'use' : 'update', summary: plan.changed ? 'Kit actualizado' : 'El kit ya está actualizado', added,
      updated: nextRoots.filter(n => previous.has(n.id) && !isDeepStrictEqual(previous.get(n.id), n)).map(n => n.id),
      kept: nextRoots.filter(n => n.libraryRef && !sourceUnits.has(n.libraryRef.id)).map(n => n.id),
      removed: [...previous.keys()].filter(id => !nextIds.has(id)), conflicts: [], warnings: plan.warnings, ...(!plan.changed ? { unchanged: true as const } : {}) };

  }
  async recordError(id: string) {
    const s = await this.requireSubscription(id);
    await this.deps.storage.save({ ...s, error: 'No se pudo comprobar el origen. La versión instalada se conserva.' }, s.revision);
  }
  async configure(id: string, revision: number, patch: { policy?: 'notify' | 'automatic' | 'paused'; pinnedHash?: string | null }) {
    const s = await this.requireSubscription(id);
    if (s.revision !== revision) throw new Error('La suscripción cambió.');
    if (patch.pinnedHash && !await this.deps.storage.getRevision(id, patch.pinnedHash)) throw new Error('Revisión no instalada.');
    await this.deps.storage.save({ ...s, ...(patch.policy ? { policy: patch.policy } : {}), ...('pinnedHash' in patch ? { pinnedHash: patch.pinnedHash ?? undefined } : {}), updatedAt: new Date().toISOString() }, revision);
    return this.list();
  }
  async disconnect(id: string, revision: number) { await this.deps.storage.delete(id, revision); return { ok: true }; }
  async history(id: string) { await this.requireSubscription(id); return this.deps.storage.history(id); }
  private async reconcileSubscription(s: RegistrySubscription): Promise<RegistrySubscription> {
    const current = registryDocumentHash(await this.deps.documents.get(s.docId));
    const intents = (await this.deps.storage.listIntents(s.id)).filter(i => i.docId === s.docId).reverse();
    const match = intents.find(i => i.afterHash === current || i.beforeHash === current);
    const installedHash = match?.afterHash === current ? match.revisionHash : match?.beforeRevisionHash;
    if (installedHash && installedHash !== s.installedHash) return this.deps.storage.save({ ...s, installedHash, updatedAt: new Date().toISOString() }, s.revision);
    return s;
  }
  private async requireSubscription(id: string) { const s = await this.deps.storage.get(id); if (!s) throw new Error('Registry no conectado.'); return s; }
  forget(owner: object | string) { for (const [token, p] of this.previews) if (p.owner === owner) this.previews.delete(token); }
}
