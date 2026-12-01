/**
 * Proxy y caché en disco de Google Fonts (spec 011 · D4). El editor nunca habla con Google: pide
 * `/api/fonts/google/<slug>.css` y los woff2 a este servidor, que los baja una vez y los sirve sin red después.
 *
 * Seguridad:
 * - Solo familias del catálogo embebido (`googleFonts.gen.ts`): un slug desconocido no toca la red. La URL de
 *   Google se construye con `css2Url` desde el catálogo; nada del cliente llega a la petición saliente.
 * - Solo `https://fonts.googleapis.com/css2?…` y woff2 de `https://fonts.gstatic.com/…` con forma fija;
 *   `redirect: "error"`, 8 s máximo, CSS ≤ 512 KB, woff2 ≤ 4 MB y con firma `wOF2`.
 * - La hoja se reconstruye desde una lista blanca de propiedades validadas; cada `src` pasa a
 *   `/api/fonts/google/files/<id>.woff2` (`id` = 32 hex del SHA-256 de la URL de origen).
 * - Disco: nombres derivados de slugs del catálogo y de hashes (sin rutas de entrada), carpetas 0700, archivos 0600,
 *   escritura atómica (tmp + rename) y lectura con `O_NOFOLLOW`. Cuota con expulsión de lo menos usado.
 */
import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, readdir, rename, unlink, utimes } from "node:fs/promises";
import { join } from "node:path";
import { css2Url, googleFontBySlug, type GoogleFont } from "../../core/render/googleFonts.ts";

export const FONT_SLUG_RE = /^[a-z0-9-]{1,64}$/;
export const FONT_FILE_ID_RE = /^[a-f0-9]{32}$/;
export const FONT_FILES_ROUTE = "/api/fonts/google/files/";
export const FONT_CACHE_QUOTA_BYTES = 300 * 1024 * 1024;
export const FONT_CSS_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const FONT_FETCH_TIMEOUT_MS = 8_000;
export const MAX_FONT_CSS_BYTES = 512 * 1024;
export const MAX_FONT_FILE_BYTES = 4 * 1024 * 1024;
/** Google decide el formato por User-Agent: con uno de Chrome actual sirve woff2. */
export const FONT_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";

/** Archivos de la hoja completa (`/s/…`) y de las vistas previas con `text=` (`/l/font?kit=…`). */
const GSTATIC_FILE = [
  /^https:\/\/fonts\.gstatic\.com\/s\/[A-Za-z0-9/_.-]{1,200}\.woff2$/,
  /^https:\/\/fonts\.gstatic\.com\/l\/font\?kit=[A-Za-z0-9_-]{1,200}&skey=[a-f0-9]{1,32}&v=v\d{1,4}$/,
];
const CSS_HOST_PREFIX = "https://fonts.googleapis.com/css2?";
const WOFF2_MAGIC = Buffer.from("wOF2", "latin1");
const TMP_RE = /^\.tmp-[a-f0-9]{16}$/;
const WOFF2_RE = /^([a-f0-9]{32})\.woff2$/;

export type FontCssResult = { css: string } | { reason: "offline" | "not-found" | "error" };
export type CacheOnlyFonts = Pick<GoogleFontCache, "css" | "file"> & { readonly cacheOnly: true };

export interface GoogleFontCacheOptions {
  dir: string;
  /** `JAV_FONTS_OFFLINE=1`: nunca sale a la red; solo sirve lo que haya en caché. */
  offline: boolean;
  fetch?: typeof fetch;
  quotaBytes?: number;
  now?: () => number;
  timeoutMs?: number;
}

export const isAllowedFontFileUrl = (url: string) => GSTATIC_FILE.some((re) => re.test(url));
export const fontFileId = (url: string) => createHash("sha256").update(url).digest("hex").slice(0, 32);

/** Error de red (sin conexión, DNS, tiempo agotado) frente a una respuesta mala de Google. */
class Offline extends Error {}
class TooBig extends Error {}

const DECL_RULES: Record<string, RegExp> = {
  "font-family": /^(?:'([A-Za-z0-9 ._-]{1,64})'|"([A-Za-z0-9 ._-]{1,64})"|([A-Za-z0-9 ._-]{1,64}))$/,
  "font-style": /^(normal|italic)$/,
  "font-weight": /^(\d{1,4}(?: \d{1,4})?)$/,
  "font-stretch": /^(\d{1,3}(?:\.\d{1,3})?%)$/,
  "unicode-range": /^(U\+[0-9A-Fa-f?]{1,6}(?:-[0-9A-Fa-f]{1,6})?(?:,\s*U\+[0-9A-Fa-f?]{1,6}(?:-[0-9A-Fa-f]{1,6})?)*)$/,
  src: /^url\((https:\/\/fonts\.gstatic\.com\/[^\s()'"]{1,300})\)\s*format\((?:'woff2'|"woff2")\)$/,
};

export interface RebuiltCss {
  css: string;
  /** id → URL de origen en gstatic. */
  files: Map<string, string>;
}

/**
 * Reconstruye la hoja de Google: solo bloques `@font-face` de `family` con propiedades de la lista blanca.
 * Cualquier otra cosa (`@import`, reglas, comentarios, propiedades desconocidas) se descarta; un bloque con
 * otra familia, una URL de otro host o un valor que no cuadra se descarta entero.
 */
export function rebuildGoogleCss(source: string, family: string): RebuiltCss {
  const files = new Map<string, string>();
  const rules: string[] = [];
  const text = source.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, body] of text.matchAll(/@font-face\s*\{([^{}]*)\}/g)) {
    const decl = new Map<string, string>();
    let bad = false;
    for (const part of body.split(";")) {
      const t = part.trim();
      if (!t) continue;
      const colon = t.indexOf(":");
      if (colon < 0) {
        bad = true;
        break;
      }
      const prop = t.slice(0, colon).trim().toLowerCase();
      const rule = DECL_RULES[prop];
      if (!rule) continue; // font-display y otras: se ignoran (font-display se fija abajo).
      const m = rule.exec(t.slice(colon + 1).trim());
      if (!m || decl.has(prop)) {
        bad = true;
        break;
      }
      decl.set(prop, m[1] ?? m[2] ?? m[3]);
    }
    if (bad) continue;
    const src = decl.get("src");
    if (decl.get("font-family") !== family || !decl.has("font-style") || !decl.has("font-weight") || !src) continue;
    if (!isAllowedFontFileUrl(src)) continue;
    const id = fontFileId(src);
    files.set(id, src);
    const lines = [
      "@font-face {",
      `  font-family: "${family}";`,
      `  font-style: ${decl.get("font-style")};`,
      `  font-weight: ${decl.get("font-weight")};`,
      ...(decl.has("font-stretch") ? [`  font-stretch: ${decl.get("font-stretch")};`] : []),
      "  font-display: swap;",
      `  src: url(${FONT_FILES_ROUTE}${id}.woff2) format("woff2");`,
      ...(decl.has("unicode-range") ? [`  unicode-range: ${decl.get("unicode-range")};`] : []),
      "}",
    ];
    rules.push(lines.join("\n"));
  }
  return { css: rules.length ? `/* ${family} · Google Fonts vía Jav Design */\n${rules.join("\n")}\n` : "", files };
}

/** URL de css2 de la hoja de una familia: todos sus pesos y la cursiva si existe; la vista previa, solo su nombre en 400. */
export function sourceCssUrl(font: GoogleFont, preview: boolean): string {
  if (preview) return css2Url([{ font, weights: [400], italic: !font.normalWeights.length }], { text: font.family });
  return css2Url([{ font, italic: font.italic }]);
}

interface Cached {
  bytes: Buffer;
  mtimeMs: number;
}

/** Lee un archivo regular sin seguir enlaces, con tope. `null` si no existe, no es regular o pasa el tope. */
async function readRegular(path: string, maxBytes: number): Promise<Cached | null> {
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
    return off === st.size ? { bytes: buf, mtimeMs: st.mtimeMs } : null;
  } finally {
    await fh.close();
  }
}

async function ensureDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const st = await lstat(path);
  if (st.isSymbolicLink() || !st.isDirectory()) throw new Error("la carpeta de la caché de fuentes no es válida");
  if ((st.mode & 0o777) !== 0o700) await chmod(path, 0o700);
}

const isWoff2 = (b: Uint8Array) => b.byteLength >= 4 && Buffer.from(b.buffer, b.byteOffset, 4).equals(WOFF2_MAGIC);

export class GoogleFontCache {
  readonly dir: string;
  private readonly offline: boolean;
  private readonly fetchImpl: typeof fetch;
  private readonly quota: number;
  private readonly now: () => number;
  private readonly timeoutMs: number;
  private ready: Promise<void> | null = null;
  /** Descargas en curso: dos peticiones de la misma hoja o archivo comparten una sola descarga. */
  private readonly pending = new Map<string, Promise<unknown>>();

  constructor(opts: GoogleFontCacheOptions) {
    this.dir = opts.dir;
    this.offline = opts.offline;
    this.fetchImpl = opts.fetch ?? fetch;
    this.quota = opts.quotaBytes ?? FONT_CACHE_QUOTA_BYTES;
    this.now = opts.now ?? Date.now;
    this.timeoutMs = opts.timeoutMs ?? FONT_FETCH_TIMEOUT_MS;
  }

  private get cssDir() {
    return join(this.dir, "css");
  }
  private get filesDir() {
    return join(this.dir, "files");
  }

  /** Perezoso: un servidor que nunca sirve fuentes no crea la carpeta. */
  private init(): Promise<void> {
    this.ready ??= (async () => {
      await ensureDir(this.dir);
      await ensureDir(this.cssDir);
      await ensureDir(this.filesDir);
    })().catch((err) => {
      this.ready = null;
      throw err;
    });
    return this.ready;
  }

  private once<T>(key: string, run: () => Promise<T>): Promise<T> {
    const existing = this.pending.get(key) as Promise<T> | undefined;
    if (existing) return existing;
    const p = run().finally(() => this.pending.delete(key));
    this.pending.set(key, p);
    return p;
  }

  /** Lecturas sin descargas, renovación de caché, cambios de LRU ni creación de carpetas. */
  cacheOnly(): CacheOnlyFonts {
    return {
      cacheOnly: true,
      css: async (slug, preview) => {
        if (!FONT_SLUG_RE.test(slug) || !googleFontBySlug(slug)) return { reason: "not-found" };
        const cached = await readRegular(join(this.cssDir, `${slug}${preview ? ".preview" : ""}.css`), MAX_FONT_CSS_BYTES);
        return cached ? { css: cached.bytes.toString("utf8") } : { reason: "offline" };
      },
      file: async id => {
        if (!FONT_FILE_ID_RE.test(id)) return null;
        const cached = await readRegular(join(this.filesDir, `${id}.woff2`), MAX_FONT_FILE_BYTES);
        return cached && isWoff2(cached.bytes) ? cached.bytes : null;
      },
    };
  }

  /** Hoja reconstruida de una familia del catálogo (`preview`: solo el nombre de la familia, para el selector). */
  css(slug: string, preview: boolean): Promise<FontCssResult> {
    if (typeof slug !== "string" || !FONT_SLUG_RE.test(slug)) return Promise.resolve({ reason: "not-found" });
    const font = googleFontBySlug(slug);
    if (!font) return Promise.resolve({ reason: "not-found" });
    return this.once(`css:${slug}:${preview ? 1 : 0}`, () => this.cssNow(font, preview));
  }

  private async cssNow(font: GoogleFont, preview: boolean): Promise<FontCssResult> {
    try {
      await this.init();
    } catch {
      return { reason: "error" };
    }
    const path = join(this.cssDir, `${font.slug}${preview ? ".preview" : ""}.css`);
    const cached = await readRegular(path, MAX_FONT_CSS_BYTES);
    const fresh = cached && this.now() - cached.mtimeMs < FONT_CSS_MAX_AGE_MS;
    if (cached && (fresh || this.offline)) return { css: cached.bytes.toString("utf8") };
    if (this.offline) return { reason: "offline" };
    let rebuilt: RebuiltCss;
    try {
      const url = sourceCssUrl(font, preview);
      if (!url.startsWith(CSS_HOST_PREFIX)) throw new Error("URL de css2 inesperada");
      const body = await this.download(url, MAX_FONT_CSS_BYTES, "text/css");
      rebuilt = rebuildGoogleCss(body.toString("utf8"), font.family);
      if (!rebuilt.files.size) throw new Error("hoja sin @font-face válidos");
      for (const [id, src] of rebuilt.files) await this.writeAtomic(this.filesDir, `${id}.url`, Buffer.from(src, "utf8"));
      await this.writeAtomic(this.cssDir, `${font.slug}${preview ? ".preview" : ""}.css`, Buffer.from(rebuilt.css, "utf8"));
    } catch (err) {
      // Con una hoja vieja en caché, mejor servirla que dejar el texto con la reserva.
      if (cached) return { css: cached.bytes.toString("utf8") };
      return { reason: err instanceof Offline ? "offline" : "error" };
    }
    return { css: rebuilt.css };
  }

  /** woff2 por id: de la caché o, si su URL de origen se conoce por una hoja, descargado bajo demanda. */
  file(id: string): Promise<Buffer | null> {
    if (typeof id !== "string" || !FONT_FILE_ID_RE.test(id)) return Promise.resolve(null);
    return this.once(`file:${id}`, () => this.fileNow(id));
  }

  private async fileNow(id: string): Promise<Buffer | null> {
    try {
      await this.init();
    } catch {
      return null;
    }
    const path = join(this.filesDir, `${id}.woff2`);
    const cached = await readRegular(path, MAX_FONT_FILE_BYTES);
    if (cached && isWoff2(cached.bytes)) {
      const now = new Date(this.now());
      await utimes(path, now, now).catch(() => {}); // Para la cuota: el más reciente se queda.
      return cached.bytes;
    }
    if (this.offline) return null;
    const origin = await readRegular(join(this.filesDir, `${id}.url`), 1024);
    if (!origin) return null;
    const src = origin.bytes.toString("utf8");
    // La URL guardada tiene que seguir siendo de gstatic y corresponder a su id (nada de archivos manipulados).
    if (!isAllowedFontFileUrl(src) || fontFileId(src) !== id) return null;
    let bytes: Buffer;
    try {
      bytes = await this.download(src, MAX_FONT_FILE_BYTES, "font/woff2");
    } catch {
      return null;
    }
    if (!isWoff2(bytes)) return null;
    await this.writeAtomic(this.filesDir, `${id}.woff2`, bytes);
    await this.enforceQuota(id).catch(() => {});
    return bytes;
  }

  /** GET con hosts fijos, sin redirecciones, con tiempo y tamaño máximos. Lanza `Offline` si no hay red. */
  private async download(url: string, maxBytes: number, accept: string): Promise<Buffer> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        redirect: "error",
        signal: AbortSignal.timeout(this.timeoutMs),
        headers: { "user-agent": FONT_USER_AGENT, accept },
        credentials: "omit",
      });
    } catch (err) {
      throw new Offline(err instanceof Error ? err.message : String(err));
    }
    if (res.status !== 200 || !res.body) {
      await res.body?.cancel().catch(() => {});
      throw new Error(`Google Fonts respondió ${res.status}`);
    }
    const declared = Number(res.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body.cancel().catch(() => {});
      throw new TooBig("respuesta demasiado grande");
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new TooBig("respuesta demasiado grande");
        }
        chunks.push(value);
      }
    } catch (err) {
      if (err instanceof TooBig) throw err;
      throw new Offline(err instanceof Error ? err.message : String(err));
    }
    return Buffer.concat(chunks, size);
  }

  private async writeAtomic(dir: string, name: string, bytes: Buffer): Promise<void> {
    const tmp = join(dir, `.tmp-${randomBytes(8).toString("hex")}`);
    // O_EXCL + O_NOFOLLOW: nunca escribe a través de un enlace; rename sustituye el enlace, no su destino.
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
      await rename(tmp, join(dir, name));
    } catch (err) {
      await unlink(tmp).catch(() => {});
      throw err;
    }
  }

  /** Si los woff2 pasan de la cuota, borra los de uso más antiguo (nunca `keep`, el que se acaba de bajar). */
  private async enforceQuota(keep: string): Promise<void> {
    const entries: { name: string; size: number; used: number }[] = [];
    let total = 0;
    for (const name of await readdir(this.filesDir)) {
      const m = WOFF2_RE.exec(name);
      if (!m && !TMP_RE.test(name)) continue;
      const st = await lstat(join(this.filesDir, name)).catch(() => null);
      if (!st?.isFile()) continue;
      total += st.size;
      if (m && m[1] !== keep) entries.push({ name, size: st.size, used: Math.max(st.atimeMs, st.mtimeMs) });
    }
    if (total <= this.quota) return;
    entries.sort((a, b) => a.used - b.used);
    for (const e of entries) {
      if (total <= this.quota) break;
      await unlink(join(this.filesDir, e.name)).then(
        () => (total -= e.size),
        () => {},
      );
    }
  }
}
