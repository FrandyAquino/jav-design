import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { branchChangeDetails, mergeBranch } from "../../core/branches/merge.ts";
import { BranchError, BRANCH_ERRORS, BRANCH_LIMITS, type BranchReview } from "../../core/branches/types.ts";
import { EDITOR_SIGNATURE } from "../../core/agents/signature.ts";
import { cloneDocumentData } from "../../core/model/clone.ts";
import { documentNameProblem } from "../../core/model/documentName.ts";
import { BranchStore, branchInfo, type BranchRecord } from "../branches/store.ts";
import { docText, regularDocumentId, type DocStore } from "../storage/documents.ts";
import type { Exclusive } from "./docLocks.ts";

export const defaultBranchesDir = (docsDir: string) => join(docsDir, ".jav-branches");
interface Deps {
  store: DocStore;
  branches: BranchStore;
  exclusive: Exclusive;
  inUse?: (id: string) => string | null;
}
interface ReviewToken { branchId: string; sourceRevision: string; branchRevision: string; expires: number; baseHash: string; reviewed: number; total: number }
const fingerprint = (doc: Parameters<typeof docText>[0]) => createHash('sha256').update(docText(doc)).digest('hex');
const baseHash = (record: BranchRecord) => fingerprint(record.base);
export function createBranchesRpc({ store, branches, exclusive, inUse }: Deps) {
  const tokens = new Map<string, ReviewToken>();
  let creating = false;
  const existing = async (raw: unknown) => {
    const id = await regularDocumentId(store, raw);
    if (!id) throw new BranchError(BRANCH_ERRORS.missing);
    return id;
  };
  const record = async (id: unknown, branchId: unknown) => {
    const r = await branches.get(branchId);
    if (!r || (r.sourceId !== id && r.branchId !== id)) throw new BranchError(BRANCH_ERRORS.missing);
    await existing(r.sourceId); await existing(r.branchId);
    return r;
  };
  const both = <T>(a: string, b: string, fn: () => Promise<T>) => {
    const [first, second] = [a, b].sort() as [string, string];
    return exclusive(first, () => exclusive(second, fn));
  };
  // Recovery only classifies a prior intent. It never repeats a document mutation.
  const reconcile = async (r: BranchRecord): Promise<BranchRecord> => {
    if (!r.pendingMerge) return r;
    const current = await store.getVersioned(r.sourceId);
    const hash = fingerprint(current.doc);
    if (hash === r.pendingMerge.resultHash) {
      await store.flush();
      return branches.markMerged(r);
    }
    if (hash === r.pendingMerge.beforeHash) {
      await store.flush();
      return branches.clearPending(r);
    }
    return r;
  };
  const present = async (id: string) => await regularDocumentId(store, id) !== null;
  /** Relee el registro y clasifica su fusión pendiente si el original sigue ahí. Dentro de los candados de ambos documentos. */
  const refresh = async (id: string): Promise<BranchRecord | null> => {
    const current = await branches.get(id);
    if (!current?.pendingMerge || !await present(current.sourceId)) return current;
    return reconcile(current).catch(() => current);
  };
  const orphaned = async (r: BranchRecord) => await store.isGone(r.branchId) || await store.isGone(r.sourceId);
  /**
   * Libera las plazas de las ramas que perdieron su documento o su original. Solo al crear: listar no descarta bases,
   * así que un archivo recuperado de la Papelera vuelve a tener su rama. Una intención sin resolver se conserva.
   */
  const releaseOrphans = async () => {
    let failed: unknown = null;
    for (const r of await branches.list()) {
      if (!await orphaned(r)) continue;
      await both(r.sourceId, r.branchId, async () => {
        const current = await refresh(r.id);
        if (current && !current.pendingMerge && await orphaned(current)) await branches.remove(current.id);
      }).catch((err: unknown) => { failed = err; });
    }
    // Una sola línea aunque falle el disco entero; el límite se vuelve a contar después y sigue mandando.
    if (failed) console.error("[jav] no se pudo liberar la plaza de alguna rama borrada:", failed);
  };
  return {
    async list(p: { id: unknown }) {
      const id = await existing(p.id);
      const items: ReturnType<typeof branchInfo>[] = [];
      for (const r of (await branches.list()).filter(r => r.sourceId === id || r.branchId === id)) {
        const fresh = r.pendingMerge ? await both(r.sourceId, r.branchId, () => refresh(r.id)) : r;
        // Una fusión sin confirmar se muestra aunque falte un documento: su respaldo sigue haciendo falta.
        if (fresh && (fresh.pendingMerge || (await present(fresh.sourceId) && await present(fresh.branchId)))) items.push(branchInfo(fresh));
      }
      return { branches: items };
    },
    async create(p: { id: unknown; name: unknown }) {
      const id = await existing(p.id);
      const problem = typeof p.name === "string" ? documentNameProblem(p.name) : "Escribe un nombre para la rama.";
      if (problem) throw new BranchError(problem);
      if (creating) throw new BranchError("Ya se está creando una rama.");
      creating = true;
      try {
        // Antes del candado del original: liberar toma los de ambos documentos y no puede anidarse con él.
        await releaseOrphans();
        return await exclusive(id, async () => {
          await existing(id);
          if ((await branches.list()).length >= BRANCH_LIMITS.count) throw new BranchError("Ya hay 50 ramas guardadas.");
          const { doc } = await store.getVersioned(id);
          const base = cloneDocumentData(doc);
          if (Buffer.byteLength(JSON.stringify(base)) > BRANCH_LIMITS.bytes - 2048) throw new BranchError("La base de la rama supera 12 MiB.");
          const copy = cloneDocumentData(base);
          copy.name = (p.name as string).trim();
          const imported = await store.importDocument(JSON.stringify(copy), copy.name);
          try {
            const r = await branches.create({ sourceId: id, branchId: imported.id, name: copy.name, base });
            store.emit("documents");
            return { branch: branchInfo(r) };
          } catch (error) {
            await store.remove(imported.id).catch(() => undefined);
            throw error;
          }
        });
      } finally { creating = false; }
    },
    async review(p: { id: unknown; branchId: unknown; cursor?: unknown }): Promise<{ review: BranchReview }> {
      const r = await record(p.id, p.branchId);
      return both(r.sourceId, r.branchId, async () => {
        const fresh = await reconcile(await record(p.id, p.branchId));
        if (fresh.pendingMerge) throw new BranchError(BRANCH_ERRORS.pending);
        if (fresh.merged) throw new BranchError("Esta rama ya se fusionó. Crea otra para continuar.");
        const source = await store.getVersioned(r.sourceId);
        const branch = await store.getVersioned(r.branchId);
        const now = Date.now();
        for (const [key, value] of tokens) if (value.expires < now) tokens.delete(key);
        let session: string | null = null, offset = 0, token: ReviewToken | undefined;
        if (p.cursor !== undefined && p.cursor !== null) {
          const match = typeof p.cursor === 'string' ? /^([a-f0-9-]{36}):(\d{1,9})$/.exec(p.cursor) : null;
          if (!match) throw new BranchError(BRANCH_ERRORS.stale);
          session = match[1]; offset = Number(match[2]); token = tokens.get(session);
          if (!token || token.branchId !== r.id || token.sourceRevision !== source.revision || token.branchRevision !== branch.revision || token.baseHash !== baseHash(fresh) || offset % BRANCH_LIMITS.pageSize !== 0 || offset > token.reviewed || offset >= token.total) throw new BranchError(BRANCH_ERRORS.stale);
        }
        const result = mergeBranch(fresh.base, source.doc, branch.doc);
        if (result.document && Buffer.byteLength(docText(result.document)) > store.maxFileBytes) {
          result.document = null; result.conflicts.push("El resultado supera el tamaño máximo del documento.");
        }
        const details = result.document ? branchChangeDetails(source.doc, result.document, result.changes) : [];
        const reviewChanges = result.document ? details.map(detail => detail.path) : result.changes;
        const total = Math.max(reviewChanges.length, result.conflicts.length);
        if (!token && total) {
          if (tokens.size >= BRANCH_LIMITS.reviews) tokens.delete(tokens.keys().next().value!);
          session = randomUUID();
          token = { branchId: r.id, sourceRevision: source.revision, branchRevision: branch.revision, expires: now + BRANCH_LIMITS.reviewMs, baseHash: baseHash(fresh), reviewed: 0, total };
          tokens.set(session, token);
        }
        const end = Math.min(offset + BRANCH_LIMITS.pageSize, total);
        if (token) { token.reviewed = Math.max(token.reviewed, end); token.expires = now + BRANCH_LIMITS.reviewMs; }
        const changes = reviewChanges.slice(offset, end);
        return { review: {
          branch: branchInfo(fresh), changes,
          details: details.slice(offset, end),
          conflicts: result.conflicts.slice(offset, end), offset, totalChanges: reviewChanges.length, totalConflicts: result.conflicts.length,
          nextCursor: end < total ? `${session}:${end}` : null,
          token: result.document && result.changes.length && token && end === total ? session : null,
        } };
      });
    },
    async merge(p: { id: unknown; branchId: unknown; reviewToken: unknown; agent?: string }) {
      const r = await record(p.id, p.branchId);
      return both(r.sourceId, r.branchId, async () => {
        const fresh = await reconcile(await record(p.id, p.branchId));
        if (fresh.pendingMerge) throw new BranchError(BRANCH_ERRORS.pending);
        const token = typeof p.reviewToken === "string" ? tokens.get(p.reviewToken) : undefined;
        if (!token || token.branchId !== r.id || token.expires < Date.now() || token.reviewed < token.total || fresh.merged || token.baseHash !== baseHash(fresh)) throw new BranchError(BRANCH_ERRORS.stale);
        if (inUse?.(r.sourceId) || inUse?.(r.branchId)) throw new BranchError(BRANCH_ERRORS.busy);
        const source = await store.getVersioned(r.sourceId);
        const branch = await store.getVersioned(r.branchId);
        if (source.revision !== token.sourceRevision || branch.revision !== token.branchRevision) throw new BranchError(BRANCH_ERRORS.stale);
        const result = mergeBranch(fresh.base, source.doc, branch.doc);
        if (result.document && Buffer.byteLength(docText(result.document)) > store.maxFileBytes) {
          result.document = null;
          result.conflicts.push("El resultado supera el tamaño máximo del documento.");
        }
        if (!result.document || result.conflicts.length) throw new BranchError(BRANCH_ERRORS.conflict);
        tokens.delete(p.reviewToken as string);
        const backup = await store.createVersion(r.sourceId, `Antes de fusionar ${fresh.name}`.slice(0, 80), p.agent ?? EDITOR_SIGNATURE);
        // Undo and filesystem events may bypass RPC locks. Recheck both heads after the durable backup.
        const currentSource = await store.getVersioned(r.sourceId);
        const currentBranch = await store.getVersioned(r.branchId);
        if (currentSource.revision !== token.sourceRevision || currentBranch.revision !== token.branchRevision) throw new BranchError(BRANCH_ERRORS.stale);
        result.document.meta = { ...result.document.meta, updatedAt: new Date().toISOString() };
        const pending = await branches.beginMerge(fresh, { beforeHash: fingerprint(source.doc), resultHash: fingerprint(result.document), backupId: backup.id });
        // Persisting the intent is asynchronous too: neither reviewed head may change in that gap.
        if (store.headRevision(r.sourceId) !== token.sourceRevision || store.headRevision(r.branchId) !== token.branchRevision) throw new BranchError(BRANCH_ERRORS.stale);
        if (!await store.commitIf(r.sourceId, source.doc, result.document, { agent: p.agent ?? EDITOR_SIGNATURE, summary: `Fusionar rama «${fresh.name}»`, nodeIds: [] })) throw new BranchError(BRANCH_ERRORS.stale);
        try {
          await store.flush();
          const merged = await branches.markMerged(pending);
          return { branch: branchInfo(merged), backupId: backup.id };
        } catch {
          return { branch: branchInfo(pending), backupId: backup.id, warning: 'La fusión se aplicó. Su confirmación en disco quedó pendiente; conserva el respaldo. Al volver a revisar se comprobará el resultado sin repetir la escritura.' };
        }
      });
    },
  };
}
export type BranchesRpc = ReturnType<typeof createBranchesRpc>;
export async function handleBranchRequest(rpc: BranchesRpc, msg: Record<string, unknown>): Promise<Record<string, unknown>> {
  try {
    if (msg.action === "list") return { ok: true, ...await rpc.list({ id: msg.id }) };
    if (msg.action === "create") return { ok: true, ...await rpc.create({ id: msg.id, name: msg.name }) };
    if (msg.action === "review") return { ok: true, ...await rpc.review({ id: msg.id, branchId: msg.branchId, cursor: msg.cursor }) };
    if (msg.action === "merge") return { ok: true, ...await rpc.merge({ id: msg.id, branchId: msg.branchId, reviewToken: msg.reviewToken }) };
    throw new BranchError(BRANCH_ERRORS.unavailable);
  } catch (e) { return { ok: false, error: e instanceof BranchError ? e.message : BRANCH_ERRORS.unavailable }; }
}
export { BranchStore };
