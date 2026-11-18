/**
 * Sprint 7 · almacén privado de snapshots compartidos. Una carpeta propia (`JAV_SHARES_DIR` o
 * `<documentos>/.jav-shares`, 0700) con dos archivos por snapshot (0600), nombrados por el id = SHA-256 del token:
 *
 * - `<id>.html`: el HTML autocontenido, inmutable.
 * - `<id>.json`: el registro (token, documento de origen, tamaño, hash, revisión, fecha). **Es el punto de
 *   confirmación**: se escribe después del HTML, así que un snapshot a medias (sin registro) nunca se sirve y se
 *   borra al arrancar. Revocar borra primero el registro (lo que hace la revocación duradera) y después el HTML.
 *
 * Nada aquí sigue enlaces: la carpeta se comprueba con `lstat`, se abre con `O_NOFOLLOW`, las escrituras van a un
 * temporal `O_EXCL` + `sync` + `rename` + `sync` de la carpeta. Los nombres salen solo de ids validados (64 hex),
 * nunca de la entrada. Crear y revocar van en una sola cola; ver comprueba el índice antes y después de leer.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, readdir, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { SHARE_ERRORS, SHARE_ID_RE, SHARE_LIMITS, SHARE_TOKEN_RE, ShareError } from "../../core/export/share.ts";

import { ANALYTICS_LIMITS, parseShareAnalytics, type ShareAnalyticsView, type ShareAnalyticsFrame } from "../../core/export/shareAnalytics.ts";
import { ShareAnalyticsSessions } from "./analytics.ts";

const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const RECORD_RE = /^([a-f0-9]{64})\.json$/;
const HTML_RE = /^([a-f0-9]{64})\.html$/;
const TMP_RE = /^\.tmp-[a-f0-9]{16}$/;
const MAX_RECORD_BYTES = 8 * 1024;

export interface ShareRecord {
  v: 1;
  id: string;
  token: string;
  docId: string;
  title: string;
  pages: number;
  bytes: number;
  sha256: string;
  revision: string;
  createdAt: string;
  fileName: string;
  analytics?: { bytes: number; sha256: string; frames: number };
}

export interface ShareLimits {
  perDocument: number;
  total: number;
  bytes: number;
  totalBytes: number;
}

export interface ShareStoreOptions {
  dir: string;
  limits?: Partial<ShareLimits>;
  /** Para pruebas: token propio (si no, 32 bytes de `randomBytes`). */
  token?: () => string;
}

export type NewShare = Pick<ShareRecord, "docId" | "title" | "pages" | "revision" | "createdAt" | "fileName">;

/** Carpeta por defecto: `JAV_SHARES_DIR` o `<documentos>/.jav-shares` (las pruebas con documentos temporales quedan aisladas). */
export function defaultSharesDir(env: NodeJS.ProcessEnv, docsDir: string): string {
  return env.JAV_SHARES_DIR?.trim() || join(docsDir, ".jav-shares");
}

export const shareIdOf = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function parseRecord(raw: string, id: string): ShareRecord | null {
  let r: Record<string, unknown>;
  try {
    r = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!r || typeof r !== "object") return null;
  const s = (k: string, max: number) => (typeof r[k] === "string" && (r[k] as string).length > 0 && (r[k] as string).length <= max ? (r[k] as string) : null);
  const n = (k: string) => (typeof r[k] === "number" && Number.isInteger(r[k]) && (r[k] as number) >= 0 ? (r[k] as number) : null);
  const token = s("token", 43);
  const rec = {
    v: r.v,
    id: s("id", 64),
    token,
    docId: s("docId", 200),
    title: s("title", 200),
    pages: n("pages"),
    bytes: n("bytes"),
    sha256: s("sha256", 64),
    revision: s("revision", 64),
    createdAt: s("createdAt", 40),
    fileName: s("fileName", 200),
  };
  if (rec.v !== 1 || rec.id !== id || !token || !SHARE_TOKEN_RE.test(token) || shareIdOf(token) !== id) return null;
  if (!rec.sha256 || !/^[a-f0-9]{64}$/.test(rec.sha256)) return null;
  if (Object.values(rec).some((v) => v === null)) return null;
  if (r.analytics !== undefined) {
    const a = r.analytics as Record<string, unknown>;
    if (!a || typeof a !== "object" || !Number.isSafeInteger(a.bytes) || (a.bytes as number) < 0 || (a.bytes as number) > ANALYTICS_LIMITS.bytes || typeof a.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(a.sha256) || !Number.isInteger(a.frames) || (a.frames as number) < 1 || (a.frames as number) > ANALYTICS_LIMITS.frames) return null;
    return { ...rec, analytics: a } as ShareRecord;
  }
  return rec as ShareRecord;
}

/** Lee un archivo regular sin seguir enlaces y con tope; `null` si no existe, no es regular o no cuadra. */
async function readRegular(path: string, maxBytes: number, exact?: number): Promise<Buffer | null> {
  let fh;
  try {
    fh = await open(path, constants.O_RDONLY | NOFOLLOW);
  } catch {
    return null;
  }
  try {
    const st = await fh.stat();
    if (!st.isFile() || st.size > maxBytes || (exact !== undefined && st.size !== exact)) return null;
    const buf = Buffer.alloc(st.size);
    let off = 0;
    while (off < st.size) {
      const { bytesRead } = await fh.read(buf, off, st.size - off, off);
      if (bytesRead === 0) break;
      off += bytesRead;
    }
    return off === st.size ? buf : null;
  } finally {
    await fh.close();
  }
}

async function syncDir(dir: string): Promise<void> {
  // En Windows no se puede abrir una carpeta: se omite (el rename ya es atómico).
  const fh = await open(dir, constants.O_RDONLY).catch(() => null);
  if (!fh) return;
  try {
    await fh.sync().catch(() => {});
  } finally {
    await fh.close();
  }
}

export class ShareStore {
  readonly dir: string;
  private readonly limits: ShareLimits;
  private readonly newToken: () => string;
  private readonly index = new Map<string, ShareRecord>();
  private queue: Promise<unknown> = Promise.resolve();
  private ready = false;
  private readonly sessions = new ShareAnalyticsSessions();

  constructor(opts: ShareStoreOptions) {
    this.dir = opts.dir;
    this.limits = { ...SHARE_LIMITS, ...opts.limits };
    this.newToken = opts.token ?? (() => randomBytes(32).toString("base64url"));
  }

  get maxBytes(): number {
    return this.limits.bytes;
  }

  /** Crea/comprueba la carpeta, carga los registros válidos y limpia lo que quedó a medias. */
  async init(): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const st = await lstat(this.dir);
    if (st.isSymbolicLink() || !st.isDirectory()) throw new Error("la carpeta de snapshots no es válida");
    if ((st.mode & 0o777) !== 0o700) await chmod(this.dir, 0o700);
    this.index.clear();
    const names = await readdir(this.dir);
    const htmls = new Set<string>();
    for (const name of names) {
      if (TMP_RE.test(name)) {
        await unlink(join(this.dir, name)).catch(() => {});
        continue;
      }
      const html = HTML_RE.exec(name);
      if (html) htmls.add(html[1]!);
      const m = RECORD_RE.exec(name);
      if (!m) continue;
      const raw = await readRegular(join(this.dir, name), MAX_RECORD_BYTES);
      const rec = raw ? parseRecord(raw.toString("utf8"), m[1]!) : null;
      const body = rec ? await lstat(join(this.dir, `${rec.id}.html`)).catch(() => null) : null;
      if (!rec || !body?.isFile() || body.size !== rec.bytes) {
        // Registro dañado o sin su HTML: no se sirve nunca; se quita (el nombre es de los nuestros).
        await unlink(join(this.dir, name)).catch(() => {});
        continue;
      }
      this.index.set(rec.id, rec);
    }
    // HTML sin registro = creación interrumpida (o revocación a medias): fuera.
    for (const id of htmls) if (!this.index.has(id)) await unlink(join(this.dir, `${id}.html`)).catch(() => {});
    for (const name of names) {
      const extra = /^([a-f0-9]{64})\.(?:frames|stats)\.json$/.exec(name);
      if (extra && !this.index.get(extra[1]!)?.analytics) await unlink(join(this.dir, name)).catch(() => {});
    }
    this.ready = true;
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }

  /** Registros activos, del más reciente al más antiguo. */
  list(): ShareRecord[] {
    return [...this.index.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  }

  get(id: string): ShareRecord | null {
    return SHARE_ID_RE.test(id) ? (this.index.get(id) ?? null) : null;
  }

  /** Motivo por el que no cabe otro snapshot de `docId` de `bytes` (o `null`). Se vuelve a comprobar al guardar. */
  quotaProblem(docId: string, bytes = 0): string | null {
    const all = [...this.index.values()];
    if (all.filter((r) => r.docId === docId).length >= this.limits.perDocument) return SHARE_ERRORS.perDocument;
    if (all.length >= this.limits.total) return SHARE_ERRORS.total;
    if (bytes > this.limits.bytes) return SHARE_ERRORS.tooBig;
    if (all.reduce((sum, r) => sum + r.bytes + (r.analytics?.bytes ?? 0), 0) + bytes > this.limits.totalBytes) return SHARE_ERRORS.totalBytes;
    return null;
  }

  /** Busca por token (sin exponer si existe: `null` para malformado, desconocido o revocado). */
  find(token: unknown): ShareRecord | null {
    if (!this.ready || typeof token !== "string" || !SHARE_TOKEN_RE.test(token)) return null;
    const rec = this.index.get(shareIdOf(token));
    if (!rec) return null;
    const a = Buffer.from(rec.token, "utf8");
    const b = Buffer.from(token, "utf8");
    return a.length === b.length && timingSafeEqual(a, b) ? rec : null;
  }

  /** HTML de un snapshot activo, comprobado contra su hash; `null` si no existe, se revocó durante la lectura o no cuadra. */
  async read(token: unknown): Promise<{ record: ShareRecord; html: Buffer } | null> {
    const rec = this.find(token);
    if (!rec) return null;
    const html = await readRegular(join(this.dir, `${rec.id}.html`), this.limits.bytes, rec.bytes);
    if (!html || sha256(html) !== rec.sha256) return null;
    // Revocado mientras se leía: no se sirve.
    if (this.index.get(rec.id) !== rec) return null;
    return { record: rec, html };
  }

  /** Guarda un snapshot completo (HTML y después registro) y lo publica en el índice. Lanza `ShareError` si no cabe. */
  create(meta: NewShare, html: Buffer, frames?: ShareAnalyticsFrame[]): Promise<ShareRecord> {
    return this.serial(async () => {
      if (!this.ready) throw new ShareError(SHARE_ERRORS.unavailable);
      const problem = this.quotaProblem(meta.docId, html.byteLength);
      if (problem) throw new ShareError(problem);
      const token = this.newToken();
      if (!SHARE_TOKEN_RE.test(token)) throw new Error("token inválido");
      const id = shareIdOf(token);
      if (this.index.has(id)) throw new Error("token repetido");
      const rec: ShareRecord = { v: 1, id, token, ...meta, bytes: html.byteLength, sha256: sha256(html) };
      const frameData = frames ? Buffer.from(JSON.stringify(frames)) : undefined;
      if (frames && frameData) {
        const data = frameData;
        if (!frames.length || frames.length > ANALYTICS_LIMITS.frames || data.length > ANALYTICS_LIMITS.bytes) throw new ShareError("El snapshot con estadísticas supera el límite de frames o tamaño.");
        const combinedProblem = this.quotaProblem(meta.docId, html.byteLength + data.length);
        if (combinedProblem) throw new ShareError(combinedProblem);
        rec.analytics = { bytes: data.length, sha256: sha256(data), frames: frames.length };
      }
      const htmlPath = join(this.dir, `${id}.html`);
      try {
        await this.writeAtomic(`${id}.html`, html);
        if (frames && frameData) {
          await this.writeAtomic(`${id}.frames.json`, frameData);
          await this.writeAtomic(`${id}.stats.json`, Buffer.from(JSON.stringify({ views: 0, frames: frames.map((f) => ({ name: f.name, milliseconds: 0 })) })));
        }
        await this.writeAtomic(`${id}.json`, Buffer.from(JSON.stringify(rec), "utf8"));
      } catch (err) {
        await unlink(join(this.dir, `${id}.json`)).catch(() => {});
        await unlink(htmlPath).catch(() => {});
        await this.clearAnalytics(id);
        throw err;
      }
      this.index.set(id, rec);
      return rec;
    });
  }

  /** Revoca: el enlace deja de servirse al instante y el registro se borra del disco (duradero). `false` si no existía. */
  revoke(id: unknown): Promise<boolean> {
    return this.serial(async () => {
      if (typeof id !== "string" || !SHARE_ID_RE.test(id)) return false;
      const rec = this.index.get(id);
      if (!rec) return false;
      this.index.delete(id);
      try {
        await unlink(join(this.dir, `${id}.json`));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
          // Sin borrar el registro, volvería tras reiniciar: mejor un error visible que una revocación falsa.
          this.index.set(id, rec);
          throw err;
        }
      }
      await syncDir(this.dir);
      await unlink(join(this.dir, `${id}.html`)).catch(() => {});
      await this.clearAnalytics(id);
      return true;
    });
  }

  private async clearAnalytics(id: string) {
    this.sessions.forget(id);
    for (const suffix of ["frames.json", "stats.json"]) await unlink(join(this.dir, `${id}.${suffix}`)).catch(() => {});
  }

  async analyticsFrames(token: string): Promise<ShareAnalyticsFrame[] | null> {
    const rec = this.find(token);
    if (!rec?.analytics) return null;
    const bytes = await readRegular(join(this.dir, `${rec.id}.frames.json`), ANALYTICS_LIMITS.bytes, rec.analytics.bytes);
    if (!bytes || sha256(bytes) !== rec.analytics.sha256 || this.get(rec.id) !== rec) return null;
    const frames: unknown = JSON.parse(bytes.toString("utf8"));
    if (!Array.isArray(frames) || frames.length !== rec.analytics.frames || frames.some((f) => !f || typeof f.name !== "string" || f.name.length > 200 || typeof f.html !== "string")) return null;
    return frames as ShareAnalyticsFrame[];
  }

  async analyticsView(id: string): Promise<ShareAnalyticsView> {
    const rec = this.get(id);
    if (!rec?.analytics) throw new ShareError("Este enlace no tiene estadísticas activadas.");
    const bytes = await readRegular(join(this.dir, `${id}.stats.json`), 128 * 1024);
    let view: ShareAnalyticsView | null = null;
    try { view = bytes ? parseShareAnalytics(JSON.parse(bytes.toString("utf8"))) : null; } catch { /* invalid private file */ }
    if (!view || view.frames.length !== rec.analytics.frames || this.get(id) !== rec) throw new ShareError("No se pudieron leer las estadísticas.");
    return view;
  }

  analyticsEvent(token: string, event: Record<string, unknown>): Promise<{ session?: string }> {
    return this.serial(async () => {
      const rec = this.find(token);
      if (!rec?.analytics) throw new ShareError(SHARE_ERRORS.missing);
      const view = await this.analyticsView(rec.id);
      if (event.action === "start") {
        const session = this.sessions.start(rec.id);
        const next = { ...view, views: Math.min(Number.MAX_SAFE_INTEGER, view.views + 1) };
        await this.writeAtomic(`${rec.id}.stats.json`, Buffer.from(JSON.stringify(next)));
        return { session };
      }
      if (event.action !== "pulse") throw new ShareError("Evento de estadísticas inválido.");
      const next = this.sessions.pulse(rec.id, event, view);
      if (next) await this.writeAtomic(`${rec.id}.stats.json`, Buffer.from(JSON.stringify(next)));
      return {};
    });
  }

  private async writeAtomic(name: string, bytes: Buffer): Promise<void> {
    const tmp = join(this.dir, `.tmp-${randomBytes(8).toString("hex")}`);
    const fh = await open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW, 0o600);
    try {
      await fh.writeFile(bytes);
      await fh.chmod(0o600);
      await fh.sync();
    } catch (err) {
      await fh.close().catch(() => {});
      await unlink(tmp).catch(() => {});
      throw err;
    }
    await fh.close();
    try {
      await rename(tmp, join(this.dir, name));
    } catch (err) {
      await unlink(tmp).catch(() => {});
      throw err;
    }
    await syncDir(this.dir);
  }
}
