/**
 * Adjuntos del chat en disco (`<docsDir>/.attachments/<id>.<ext>`) y resolución de `attachment:<id>`
 * a `data:image/…;base64` antes de `applyOps`.
 *
 * Seguridad (spec 007 · Seguridad 1–3, 8):
 * - Ninguna ruta sale de la entrada: `id` se valida con `ATTACHMENT_ID` y la extensión sale de `ATTACHMENT_EXT`.
 * - Solo PNG, JPEG, WebP y GIF por magic bytes (`sniffImage`), ≤ 5 MB y ≤ 8000 px de lado. SVG nunca.
 * - Carpeta 0700, archivos 0600, escritura atómica (tmp + rename) y sin seguir enlaces simbólicos (`O_NOFOLLOW` + `lstat`).
 * - Cuota total de 500 MB; al canvas ≤ 3 MB por imagen y ≤ 12 MB por lote.
 */
import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, readdir, rename, unlink, utimes } from "node:fs/promises";
import { join } from "node:path";
import {
  ATTACHMENT_EXT,
  ATTACHMENT_ID,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_SIDE,
  MAX_CANVAS_IMAGE_BYTES,
  type AttachmentType,
} from "../../core/agents/chat.ts";
import { sniffImage } from "../../core/model/imageInfo.ts";

export const ATTACHMENTS_DIR = ".attachments";
export const ATTACHMENT_QUOTA_BYTES = 500 * 1024 * 1024;
export const MAX_CANVAS_BATCH_BYTES = 12 * 1024 * 1024;
export const ATTACHMENT_GC_AGE_MS = 24 * 60 * 60 * 1000;
/** Profundidad máxima que recorre `resolveAttachmentSources` (protege la pila). */
export const RESOLVE_MAX_DEPTH = 64;
export const ATTACHMENT_PREFIX = "attachment:";

export const ATTACHMENT_MIME: Record<AttachmentType, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

const TYPES = Object.keys(ATTACHMENT_EXT) as AttachmentType[];
const FILE_RE = /^([a-f0-9]{32})\.(png|jpg|webp|gif)$/;
const TMP_RE = /^\.tmp-[a-f0-9]{16}$/;
const MB = 1024 * 1024;

/** Error con mensaje para la persona o el agente (español, sin rutas). */
export class AttachmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttachmentError";
  }
}

export const ATTACHMENT_ERRORS = {
  type: "la imagen no es compatible; usa PNG, JPG, WebP o GIF",
  size: `la imagen pesa más de ${MAX_ATTACHMENT_BYTES / MB} MB`,
  side: `la imagen mide más de ${MAX_ATTACHMENT_SIDE} px de lado`,
  quota: "se llenó el espacio de adjuntos (500 MB); borra conversaciones antiguas",
  invalidRef: (x: string) => `src "attachment:${x}" inválido: usa attachment:<id> de un adjunto del chat`,
  missing: (id: string) => `el adjunto "${id}" no existe (¿se borró la conversación?)`,
  tooBig: (id: string, bytes: number, max: number) =>
    `el adjunto "${id}" pesa ${formatMb(bytes)} MB; solo se pueden colocar en el canvas imágenes de hasta ${formatMb(max)} MB`,
  batch: `el lote coloca más de ${MAX_CANVAS_BATCH_BYTES / MB} MB de adjuntos; divídelo en varios`,
} as const;

/** `3407872` → `"3,3"`; enteros sin decimales (`"3"`). */
function formatMb(bytes: number): string {
  const v = Math.round((bytes / MB) * 10) / 10;
  return (Number.isInteger(v) ? String(v) : v.toFixed(1)).replace(".", ",");
}

/** Metadatos de un adjunto en disco. `path` es absoluto y lo construye el store. */
export interface StoredAttachment {
  id: string;
  type: AttachmentType;
  width: number;
  height: number;
  bytes: number;
  path: string;
}

export interface AttachmentStoreOptions {
  /** Cuota total en bytes (por defecto 500 MB). Solo para pruebas. */
  quotaBytes?: number;
}

/** Lee un archivo regular sin seguir enlaces simbólicos, con tope de bytes. `null` si no existe, no es regular o pasa el tope. */
async function readRegular(path: string, maxBytes: number): Promise<Buffer | null> {
  let fh;
  try {
    fh = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch {
    return null;
  }
  try {
    const st = await fh.stat();
    if (!st.isFile() || st.size > maxBytes) return null;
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

export class AttachmentStore {
  readonly dir: string;
  private readonly quota: number;
  private ready: Promise<void> | null = null;
  /** Cola de `save`: la comprobación de cuota y la escritura no se solapan. */
  private saving: Promise<unknown> = Promise.resolve();

  constructor(docsDir: string, opts: AttachmentStoreOptions = {}) {
    this.dir = join(docsDir, ATTACHMENTS_DIR);
    this.quota = opts.quotaBytes ?? ATTACHMENT_QUOTA_BYTES;
  }

  /** Crea la carpeta con 0700. Falla si es un enlace simbólico o no es una carpeta. Idempotente. */
  init(): Promise<void> {
    this.ready ??= (async () => {
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      const st = await lstat(this.dir);
      if (st.isSymbolicLink() || !st.isDirectory()) throw new AttachmentError("la carpeta de adjuntos no es válida");
      if ((st.mode & 0o777) !== 0o700) await chmod(this.dir, 0o700);
    })().catch((err) => {
      this.ready = null;
      throw err;
    });
    return this.ready;
  }

  private pathFor(id: string, type: AttachmentType): string {
    return join(this.dir, `${id}.${ATTACHMENT_EXT[type]}`);
  }

  /** Valida y guarda. Si ya existe el mismo contenido, devuelve el existente (deduplicación). */
  save(input: Uint8Array): Promise<StoredAttachment> {
    const run = this.saving.then(() => this.saveNow(input));
    this.saving = run.catch(() => {});
    return run;
  }

  private async saveNow(input: Uint8Array): Promise<StoredAttachment> {
    await this.init();
    if (input.byteLength > MAX_ATTACHMENT_BYTES) throw new AttachmentError(ATTACHMENT_ERRORS.size);
    const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
    const img = sniffImage(bytes);
    if (!img) throw new AttachmentError(ATTACHMENT_ERRORS.type);
    if (img.width > MAX_ATTACHMENT_SIDE || img.height > MAX_ATTACHMENT_SIDE) throw new AttachmentError(ATTACHMENT_ERRORS.side);

    const id = createHash("sha256").update(bytes).digest("hex").slice(0, 32);
    const existing = await this.info(id);
    if (existing) {
      // Subirlo otra vez lo rejuvenece: el gc no debe borrarlo antes de que se envíe.
      const now = new Date();
      await utimes(existing.path, now, now).catch(() => {});
      return existing;
    }

    if ((await this.usage()) + bytes.byteLength > this.quota) throw new AttachmentError(ATTACHMENT_ERRORS.quota);

    const path = this.pathFor(id, img.type);
    const tmp = join(this.dir, `.tmp-${randomBytes(8).toString("hex")}`);
    // `wx` + O_NOFOLLOW: nunca escribe a través de un enlace ni pisa un archivo existente.
    const fh = await open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try {
      await fh.writeFile(bytes);
      await fh.chmod(0o600);
    } catch (err) {
      await fh.close().catch(() => {});
      await unlink(tmp).catch(() => {});
      throw err;
    }
    await fh.close();
    try {
      await rename(tmp, path);
    } catch (err) {
      await unlink(tmp).catch(() => {});
      throw err;
    }
    return { id, type: img.type, width: img.width, height: img.height, bytes: bytes.byteLength, path };
  }

  /** Bytes ocupados por los adjuntos (y temporales) de la carpeta. No sigue enlaces. */
  async usage(): Promise<number> {
    await this.init();
    let total = 0;
    for (const name of await readdir(this.dir)) {
      if (!FILE_RE.test(name) && !TMP_RE.test(name)) continue;
      const st = await lstat(join(this.dir, name)).catch(() => null);
      if (st?.isFile()) total += st.size;
    }
    return total;
  }

  /**
   * Metadatos derivados del contenido real. `null` si el id no es exactamente 32 hex minúsculos,
   * si no hay archivo regular con una de las 4 extensiones, o si el contenido no coincide con su extensión.
   */
  async info(id: string): Promise<StoredAttachment | null> {
    const found = await this.load(id);
    if (!found) return null;
    const { bytes: _data, ...meta } = found;
    return { ...meta, bytes: _data.byteLength };
  }

  /** Contenido del adjunto (validado igual que `info`). */
  async read(id: string): Promise<Buffer | null> {
    return (await this.load(id))?.bytes ?? null;
  }

  /** `data:image/…;base64,…` para el canvas. Lanza los errores de B5 si no existe o pasa de `max`. */
  async dataUri(id: string, max: number = MAX_CANVAS_IMAGE_BYTES): Promise<string> {
    const found = await this.load(id);
    if (!found) throw new AttachmentError(ATTACHMENT_ERRORS.missing(id));
    if (found.bytes.byteLength > max) throw new AttachmentError(ATTACHMENT_ERRORS.tooBig(id, found.bytes.byteLength, max));
    return `data:${ATTACHMENT_MIME[found.type]};base64,${found.bytes.toString("base64")}`;
  }

  /**
   * Borra los adjuntos que no están en `referenced` y cuya última modificación es más antigua que `olderThanMs`,
   * y los temporales huérfanos igual de antiguos. Devuelve los ids borrados.
   */
  async gc(referenced: Iterable<string>, olderThanMs: number = ATTACHMENT_GC_AGE_MS): Promise<string[]> {
    await this.init();
    const keep = new Set(referenced);
    const limit = Date.now() - olderThanMs;
    const removed: string[] = [];
    for (const name of await readdir(this.dir)) {
      const m = FILE_RE.exec(name);
      if (!m && !TMP_RE.test(name)) continue;
      if (m && keep.has(m[1])) continue;
      const path = join(this.dir, name);
      const st = await lstat(path).catch(() => null);
      if (!st || st.isDirectory() || st.mtimeMs > limit) continue;
      // unlink sobre un enlace borra el enlace, nunca su destino.
      await unlink(path).then(
        () => m && removed.push(m[1]),
        () => {},
      );
    }
    return removed;
  }

  private async load(id: string): Promise<(Omit<StoredAttachment, "bytes"> & { bytes: Buffer }) | null> {
    if (typeof id !== "string" || !ATTACHMENT_ID.test(id)) return null;
    await this.init();
    for (const type of TYPES) {
      const path = this.pathFor(id, type);
      const bytes = await readRegular(path, MAX_ATTACHMENT_BYTES);
      if (!bytes) continue;
      const img = sniffImage(bytes);
      if (!img || img.type !== type) return null;
      return { id, type, width: img.width, height: img.height, bytes, path };
    }
    return null;
  }
}

/** Lo mínimo del store que necesita `resolveAttachmentSources` (permite dobles en pruebas). */
export type AttachmentSource = Pick<AttachmentStore, "info" | "dataUri">;

type Json = unknown;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** Recorre arrays y objetos planos hasta `RESOLVE_MAX_DEPTH`, llamando a `visit` por cada `src` string con el prefijo. */
function walkSrc(value: Json, depth: number, visit: (src: string) => string): Json {
  if (depth > RESOLVE_MAX_DEPTH) return value; // Más hondo no se toca: un `attachment:` sin resolver lo rechaza isSafeSrc.
  if (Array.isArray(value)) return value.map((v) => walkSrc(v, depth + 1, visit));
  if (!isPlainObject(value)) return value;
  // fromEntries define propiedades propias: una clave "__proto__" no cambia el prototipo.
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [
      k,
      k === "src" && typeof v === "string" && v.startsWith(ATTACHMENT_PREFIX) ? visit(v) : walkSrc(v, depth + 1, visit),
    ]),
  );
}

function shortRef(x: string): string {
  const flat = x.replace(/[\u0000-\u001f\u007f]/g, " ");
  return flat.length > 40 ? flat.slice(0, 40) + "…" : flat;
}

/**
 * Devuelve una copia de `ops` con cada propiedad `src` que empiece por `attachment:` sustituida por
 * `data:image/…;base64`. No muta la entrada. Errores (lanza `AttachmentError`, el lote se descarta):
 * referencia mal formada, adjunto inexistente, adjunto > 3 MB, o más de 12 MB en el lote (cada aparición cuenta).
 */
export async function resolveAttachmentSources<T>(ops: T, store: AttachmentSource): Promise<T> {
  // 1) Recoger referencias y validar su forma.
  const refs: string[] = [];
  walkSrc(ops, 0, (src) => {
    const id = src.slice(ATTACHMENT_PREFIX.length);
    if (!ATTACHMENT_ID.test(id)) throw new AttachmentError(ATTACHMENT_ERRORS.invalidRef(shortRef(id)));
    refs.push(id);
    return src;
  });
  if (refs.length === 0) return ops;

  // 2) Existencia, tope por imagen y tope por lote antes de leer contenido.
  const unique = [...new Set(refs)];
  const sizes = new Map<string, number>();
  for (const id of unique) {
    const meta = await store.info(id);
    if (!meta) throw new AttachmentError(ATTACHMENT_ERRORS.missing(id));
    if (meta.bytes > MAX_CANVAS_IMAGE_BYTES) {
      throw new AttachmentError(ATTACHMENT_ERRORS.tooBig(id, meta.bytes, MAX_CANVAS_IMAGE_BYTES));
    }
    sizes.set(id, meta.bytes);
  }
  const total = refs.reduce((sum, id) => sum + (sizes.get(id) ?? 0), 0);
  if (total > MAX_CANVAS_BATCH_BYTES) throw new AttachmentError(ATTACHMENT_ERRORS.batch);

  // 3) Leer una vez por id (dataUri vuelve a validar el tope) y sustituir.
  const uris = new Map<string, string>();
  for (const id of unique) uris.set(id, await store.dataUri(id, MAX_CANVAS_IMAGE_BYTES));
  return walkSrc(ops, 0, (src) => uris.get(src.slice(ATTACHMENT_PREFIX.length)) ?? src) as T;
}
