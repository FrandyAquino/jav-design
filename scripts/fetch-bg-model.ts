// Spec 034 · D9: descarga U²-Netp (`u2netp.onnx`) una vez a `JAV_MODELS_DIR` (por defecto ~/.jav-design/models)
// comprobando tamaño y SHA-256 fijados. Uso: `npm run models:bg`. Es un script de la persona (no el servidor):
// solo https, sigue redirecciones de GitHub (siempre https), ≤ 8 MB, temporal 0600 + rename, carpeta 0700 y sin
// enlaces simbólicos. El modelo nunca entra en el repo ni en el bundle.
import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { U2NETP } from "../src/core/assets/matte.ts";

export const MODEL_MAX_BYTES = 8 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 120_000;

/** Carpeta de modelos: `JAV_MODELS_DIR` (ruta absoluta) o ~/.jav-design/models. */
export function modelsDir(env: Record<string, string | undefined> = process.env): string {
  const dir = env.JAV_MODELS_DIR?.trim();
  if (dir) {
    if (!isAbsolute(dir)) throw new Error("JAV_MODELS_DIR debe ser una ruta absoluta");
    return dir;
  }
  return join(homedir(), ".jav-design", "models");
}

export const sha256Hex = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

/** ¿Son estos bytes el modelo fijado? */
export function isPinnedModel(b: Uint8Array): boolean {
  return b.byteLength === U2NETP.bytes && sha256Hex(b) === U2NETP.sha256;
}

/** Crea la carpeta 0700; si existe, debe ser una carpeta de verdad (no un enlace). */
export async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const st = await lstat(dir);
  if (st.isSymbolicLink() || !st.isDirectory()) throw new Error("la carpeta de modelos no es una carpeta normal");
  await chmod(dir, 0o700);
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** GET con redirecciones manuales (solo https) y tope de bytes, también si no hay Content-Length. */
export async function download(url: string, fetchImpl: Fetch = fetch, maxBytes = MODEL_MAX_BYTES): Promise<Uint8Array> {
  let current = new URL(url);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (current.protocol !== "https:") throw new Error("solo se descarga por https");
    const res = await fetchImpl(current.href, { redirect: "manual", signal });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) throw new Error(`redirección sin destino (${res.status})`);
      current = new URL(loc, current);
      continue;
    }
    if (!res.ok || !res.body) throw new Error(`respuesta ${res.status}`);
    const declared = Number(res.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes) throw new Error("el archivo es demasiado grande");
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("el archivo es demasiado grande");
      }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      out.set(c, off);
      off += c.byteLength;
    }
    return out;
  }
  throw new Error("demasiadas redirecciones");
}

/** Escribe `bytes` en `dir/file` con un temporal 0600 (`O_EXCL`) y `rename`; el destino no puede ser un enlace. */
export async function writeModel(dir: string, file: string, bytes: Uint8Array): Promise<string> {
  const dest = join(dir, file);
  const existing = await lstat(dest).catch(() => null);
  if (existing && !existing.isFile()) throw new Error(`${file} existe y no es un archivo normal`);
  const tmp = join(dir, `.${file}.${randomBytes(6).toString("hex")}.tmp`);
  const fh = await open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    await fh.writeFile(bytes);
    await fh.sync();
  } finally {
    await fh.close();
  }
  try {
    await rename(tmp, dest);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
  return dest;
}

/** Ya instalado y correcto (archivo regular con el hash fijado)? */
async function alreadyInstalled(dest: string): Promise<boolean> {
  const st = await lstat(dest).catch(() => null);
  if (!st || !st.isFile() || st.size !== U2NETP.bytes) return false;
  const fh = await open(dest, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    return isPinnedModel(new Uint8Array(await fh.readFile()));
  } finally {
    await fh.close();
  }
}

export async function fetchBgModel(o: { env?: Record<string, string | undefined>; fetch?: Fetch; log?: (s: string) => void } = {}): Promise<string> {
  const log = o.log ?? ((s: string) => console.log(s));
  const dir = modelsDir(o.env);
  await ensureDir(dir);
  const dest = join(dir, U2NETP.file);
  if (await alreadyInstalled(dest)) {
    log(`${U2NETP.file} ya está instalado en ${dir}`);
    return dest;
  }
  log(`Descargando ${U2NETP.file} (${(U2NETP.bytes / 1024 / 1024).toFixed(1)} MB)…`);
  const bytes = await download(U2NETP.url, o.fetch);
  if (bytes.byteLength !== U2NETP.bytes) throw new Error(`tamaño inesperado (${bytes.byteLength} bytes; se esperaban ${U2NETP.bytes})`);
  const hash = sha256Hex(bytes);
  if (hash !== U2NETP.sha256) throw new Error(`SHA-256 distinto del fijado (${hash})`);
  await writeModel(dir, U2NETP.file, bytes);
  log(`Listo: ${dest}. Recarga el editor para usar «Quitar fondo».`);
  return dest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  fetchBgModel().catch((err: unknown) => {
    console.error(`No se pudo instalar el modelo: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
