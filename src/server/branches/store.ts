import { randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BRANCH_LIMITS, BranchError, BRANCH_ERRORS, type BranchInfo } from "../../core/branches/types.ts";
import { isDocumentId } from "../../core/model/documentName.ts";
import { validateDocument } from "../../core/model/schema.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { readCapped } from "../storage/regularFile.ts";

const ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export interface MergeIntent { beforeHash: string; resultHash: string; backupId: string }
export interface BranchRecord extends Omit<BranchInfo, 'pending'> { base: JavDocument; pendingMerge?: MergeIntent }
export class BranchStore {
  readonly dir: string;
  constructor({ dir }: { dir: string }) { this.dir = dir; }
  async init() {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const stat = await lstat(this.dir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new BranchError(BRANCH_ERRORS.unavailable);
  }
  async list(): Promise<BranchRecord[]> {
    await this.init();
    const files = (await readdir(this.dir)).filter((f) => f.endsWith(".json") && ID.test(f.slice(0, -5)));
    if (files.length > BRANCH_LIMITS.count) throw new BranchError(BRANCH_ERRORS.unavailable);
    const records: BranchRecord[] = [];
    for (const file of files) {
      const r = await this.get(file.slice(0, -5));
      if (r) records.push(r);
    }
    return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async get(id: unknown): Promise<BranchRecord | null> {
    if (typeof id !== "string" || !ID.test(id)) return null;
    await this.init();
    const raw = await readCapped(join(this.dir, `${id}.json`), BRANCH_LIMITS.bytes);
    if (!raw) return null;
    try {
      const r = JSON.parse(raw.toString("utf8")) as BranchRecord;
      if (r.id !== id || !isDocumentId(r.sourceId) || !isDocumentId(r.branchId) || r.sourceId === r.branchId ||
        typeof r.name !== "string" || !r.name.trim() || r.name.length > 120 || typeof r.createdAt !== "string" || !Number.isFinite(Date.parse(r.createdAt)) || typeof r.merged !== "boolean") return null;
      if (r.pendingMerge !== undefined) {
        const pending = r.pendingMerge;
        if (!pending || typeof pending !== 'object' || typeof pending.beforeHash !== 'string' || !/^[a-f0-9]{64}$/.test(pending.beforeHash) || typeof pending.resultHash !== 'string' || !/^[a-f0-9]{64}$/.test(pending.resultHash) || typeof pending.backupId !== 'string' || !/^[\w-]{1,128}$/.test(pending.backupId) || r.merged) return null;
      }
      validateDocument(r.base);
      return r;
    } catch { return null; }
  }
  async create(input: Omit<BranchRecord, "id" | "createdAt" | "merged">): Promise<BranchRecord> {
    if ((await this.list()).length >= BRANCH_LIMITS.count) throw new BranchError("Ya hay 50 ramas guardadas.");
    const record: BranchRecord = { ...input, id: randomUUID(), createdAt: new Date().toISOString(), merged: false };
    const text = JSON.stringify(record);
    if (Buffer.byteLength(text) > BRANCH_LIMITS.bytes) throw new BranchError("La base de la rama supera 12 MiB.");
    await writeFile(join(this.dir, `${record.id}.json`), text, { flag: "wx", mode: 0o600 });
    return record;
  }
  async beginMerge(record: BranchRecord, pendingMerge: MergeIntent) {
    const next = { ...record, pendingMerge };
    await this.replace(next);
    return next;
  }
  async clearPending(record: BranchRecord) {
    const { pendingMerge: _pending, ...next } = record;
    await this.replace(next);
    return next;
  }
  async markMerged(record: BranchRecord) {
    const { pendingMerge: _pending, ...rest } = record;
    const next = { ...rest, merged: true };
    await this.replace(next);
    return next;
  }
  /** Quita el registro. Solo termina bien si su archivo ya no está. */
  async remove(id: string) {
    if (!ID.test(id)) throw new BranchError(BRANCH_ERRORS.missing);
    await this.init();
    await unlink(join(this.dir, `${id}.json`)).catch((err: NodeJS.ErrnoException) => { if (err.code !== "ENOENT") throw err; });
  }
  private async replace(record: BranchRecord) {
    await this.init();
    const text = JSON.stringify(record);
    if (Buffer.byteLength(text) > BRANCH_LIMITS.bytes) throw new BranchError(BRANCH_ERRORS.unavailable);
    const target = join(this.dir, `${record.id}.json`);
    const temp = join(this.dir, `${record.id}.${randomUUID()}.tmp`);
    try {
      await writeFile(temp, text, { flag: 'wx', mode: 0o600 });
      await rename(temp, target);
    } finally { await unlink(temp).catch(() => undefined); }
  }
}
export function branchInfo(r: BranchRecord): BranchInfo {
  return { id: r.id, sourceId: r.sourceId, branchId: r.branchId, name: r.name, createdAt: r.createdAt, merged: r.merged, ...(r.pendingMerge ? { pending: true } : {}) };
}
