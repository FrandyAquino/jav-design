/**
 * Carpeta local de la captura (spec 066 · D13, C9, F4-T2): sirve una carpeta elegida por la persona en
 * `jav-local://<token>/…` dentro de la sesión de captura, nunca por `file://`.
 *
 * La página que se abre ahí es dato hostil y lee todo su origen (y podría mandarlo a internet), así que:
 * - la carpeta no puede ser `/`, la personal, una que la contenga ni una que contenga (o esté dentro de) datos privados,
 *   documentos o el perfil de captura (`folderProblem`);
 * - cada ruta se decodifica una sola vez y por segmentos: `..`, `.`, `\`, `%2f`, NUL y segmentos vacíos se rechazan;
 * - sin enlaces: la ruta real tiene que ser idéntica a la pedida (un enlace dentro de la carpeta también se rechaza);
 * - solo archivos regulares de ≤ 50 MB, abiertos con `O_NOFOLLOW`/`O_NONBLOCK` y con la misma identidad (`dev`/`ino`)
 *   que el `lstat`; con un solo enlace duro (`nlink` = 1): un enlace duro hacia un archivo de fuera no se distingue del
 *   original, así que todo archivo con más de un nombre es 404 (falla cerrado; p. ej. el almacén de pnpm);
 * - la ruta se compara tal cual: en un disco insensible a mayúsculas (macOS, Windows), `/INDEX.html` cuando el archivo
 *   es `index.html` da 404, porque `realpath` devuelve el nombre real y no coincide (falla cerrado);
 * - sin listado: un directorio es 404 aunque tenga `index.html` (este se pide explícitamente);
 * - `content-type` de lista blanca, `nosniff` y ninguna cabecera de CORS. Todo rechazo es un 404 sin cuerpo ni motivo.
 *
 * Sin Electron en tiempo de ejecución: la sesión es una interfaz mínima, de modo que todo se prueba con `node --test`.
 */
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { extname, isAbsolute, join, parse, resolve, sep } from "node:path";

export const LOCAL_SCHEME = "jav-local";
export const MAX_LOCAL_FILE = 50 * 1024 * 1024;
export const FOLDER_PROBLEM_TEXT = "Elige una carpeta más concreta: esa contiene datos privados o es demasiado amplia.";

/** Tipos servidos por extensión; lo demás sale como binario opaco (con `nosniff`, nunca se interpreta). */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".bmp": "image/bmp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
};
const OPAQUE = "application/octet-stream";

/**
 * Subcarpetas de la personal con credenciales o datos de otras aplicaciones: ni ellas ni nada dentro se sirve, aunque
 * la carpeta elegida sea más concreta (`~/.ssh/claves`). Las que contendrían a estas ya se rechazan por contener la
 * personal o por ser ella.
 */
export const SENSITIVE_HOME_DIRS: readonly string[] = Object.freeze([
  ".ssh",
  ".aws",
  ".gnupg",
  ".config",
  ".kube",
  ".docker",
  ".claude",
  ".codex",
  join("Library", "Keychains"),
  join("Library", "Cookies"),
  join("Library", "Application Support"),
  // Revisión de seguridad de la parte 1: correo, mensajes, historial de Safari, datos de apps en sandbox y
  // credenciales de nubes y gestores (también `~/.local`, que guarda claves y datos de muchas herramientas).
  join("Library", "Mail"),
  join("Library", "Messages"),
  join("Library", "Safari"),
  join("Library", "Containers"),
  join("Library", "Group Containers"),
  ".gcloud",
  ".azure",
  ".password-store",
  ".local",
  join(".jav-design", "private"),
  // Carpeta de datos de Jav Design Nightly (privados, exportaciones, trabajo de agentes): `desktop/channel.ts`.
  ".jav-design-nightly",
]);

export function contentTypeFor(path: string): string {
  return CONTENT_TYPES[extname(path).toLowerCase()] ?? OPAQUE;
}

// ── Carpeta elegida ─────────────────────────────────────────────────────────────────────────────────────────────

export interface FolderLimits {
  /** Carpeta personal (ruta real). */
  home: string;
  /**
   * Rutas reales que la carpeta no puede contener ni ser: `JAV_PRIVATE_DIR` (quien llama la lee del entorno y la pone
   * aquí, esté o no dentro de la personal), documentos, perfil de captura.
   */
  forbidden: readonly string[];
  /** macOS y Windows comparan sin mayúsculas (sistemas de archivos insensibles por defecto). */
  caseInsensitive?: boolean;
}

/**
 * ¿Sirve esta carpeta? `real` es la ruta real (ya pasada por `realpath`). Devuelve el texto del aviso o `null`.
 * Rechaza la raíz, sus hijas directas (`/Users`, `/Volumes`, `C:\Windows`…), la carpeta personal y sus ancestros,
 * toda carpeta que contenga una prohibida o esté dentro de ella y toda carpeta dentro de `SENSITIVE_HOME_DIRS`.
 */
export function folderProblem(real: string, limits: FolderLimits): string | null {
  if (!real || !isAbsolute(real) || real.includes("\0")) return FOLDER_PROBLEM_TEXT;
  const fold = (limits.caseInsensitive ?? (process.platform === "darwin" || process.platform === "win32"))
    ? (p: string) => p.toLowerCase()
    : (p: string) => p;
  const norm = (p: string) => fold(resolve(p));
  const target = norm(real);
  const root = fold(parse(target).root);
  if (target === root) return FOLDER_PROBLEM_TEXT;
  // Hija directa de la raíz: demasiado amplia (contiene las carpetas de otras personas, discos montados, el sistema).
  if (!target.slice(root.length).includes(sep)) return FOLDER_PROBLEM_TEXT;
  if (limits.home) {
    const home = norm(limits.home);
    if (contains(target, home)) return FOLDER_PROBLEM_TEXT;
    for (const rel of SENSITIVE_HOME_DIRS) {
      if (contains(norm(join(limits.home, rel)), target)) return FOLDER_PROBLEM_TEXT;
    }
  }
  for (const f of limits.forbidden) {
    if (!f) continue;
    const bad = norm(f);
    if (contains(target, bad) || contains(bad, target)) return FOLDER_PROBLEM_TEXT;
  }
  return null;
}

/** `inner` es `outer` o está dentro de ella (rutas ya normalizadas). */
function contains(outer: string, inner: string): boolean {
  if (inner === outer) return true;
  const prefix = outer.endsWith(sep) ? outer : outer + sep;
  return inner.startsWith(prefix);
}

/** Ruta real de una prohibida que quizá aún no exista: se resuelve su ancestro más cercano que sí exista. */
async function realOrResolved(path: string): Promise<string> {
  let current = resolve(path);
  const rest: string[] = [];
  for (;;) {
    try {
      return join(await realpath(current), ...rest.reverse());
    } catch {
      const parent = resolve(current, "..");
      if (parent === current) return resolve(path);
      rest.push(current.slice(parent.length).replace(/^[\\/]+/, ""));
      current = parent;
    }
  }
}

/**
 * Comprobación completa de la carpeta que eligió la persona: ruta real, directorio y `folderProblem` contra las rutas
 * reales de `home` y de las prohibidas (también las que aún no existen).
 */
export async function checkFolder(
  path: string,
  limits: FolderLimits,
): Promise<{ ok: true; real: string } | { ok: false; problem: string }> {
  let real: string;
  try {
    real = await realpath(path);
    if (!(await lstat(real)).isDirectory()) return { ok: false, problem: FOLDER_PROBLEM_TEXT };
  } catch {
    return { ok: false, problem: FOLDER_PROBLEM_TEXT };
  }
  const home = limits.home ? await realOrResolved(limits.home) : "";
  const forbidden = await Promise.all(limits.forbidden.filter(Boolean).map(realOrResolved));
  // Se comprueba tanto la forma real como la declarada (p. ej. /var frente a /private/var en macOS).
  const problem =
    folderProblem(real, { ...limits, home, forbidden }) ??
    folderProblem(real, { ...limits, forbidden: [...limits.forbidden] });
  return problem ? { ok: false, problem } : { ok: true, real };
}

// ── Rutas pedidas ───────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Segmentos de una ruta de URL (`/a/b.html`, aún codificada). Decodifica una sola vez y rechaza todo lo que pueda
 * escapar o ser ambiguo: `.`/`..`, `/` o `\` codificados, NUL, segmentos vacíos (`//`, barra final = directorio) y,
 * en Windows, `:` (unidades y flujos alternativos de NTFS).
 */
export function parseLocalPath(urlPath: string, platform: NodeJS.Platform = process.platform): string[] | null {
  if (typeof urlPath !== "string" || !urlPath.startsWith("/") || urlPath.length > 4096) return null;
  const raw = urlPath.slice(1).split("/");
  const out: string[] = [];
  for (const part of raw) {
    let seg: string;
    try {
      seg = decodeURIComponent(part);
    } catch {
      return null;
    }
    if (!seg || seg === "." || seg === "..") return null;
    if (seg.includes("/") || seg.includes("\\") || seg.includes("\0")) return null;
    if (platform === "win32" && seg.includes(":")) return null;
    out.push(seg);
  }
  return out.length ? out : null;
}

export interface LocalFileRef {
  path: string;
  size: number;
  dev: bigint;
  ino: bigint;
}

/**
 * Resuelve una ruta pedida dentro de `rootReal` (ruta real de la carpeta). `null` = 404.
 * Sin enlaces en ningún tramo: `realpath` tiene que devolver exactamente la ruta pedida, con el prefijo `rootReal + sep`.
 */
export async function resolveLocalPath(rootReal: string, urlPath: string): Promise<LocalFileRef | null> {
  const segments = parseLocalPath(urlPath);
  if (!segments) return null;
  const prefix = rootReal.endsWith(sep) ? rootReal : rootReal + sep;
  const path = join(rootReal, ...segments);
  if (!path.startsWith(prefix)) return null;
  try {
    const info = await lstat(path, { bigint: true });
    if (info.isSymbolicLink() || !info.isFile()) return null;
    if (info.nlink !== 1n) return null;
    if (info.size > BigInt(MAX_LOCAL_FILE)) return null;
    // Sin enlaces en ningún tramo y con el nombre exacto: en un disco insensible a mayúsculas, `realpath` devuelve el
    // nombre real (`index.html`) y `/INDEX.html` deja de coincidir → 404.
    if ((await realpath(path)) !== path) return null;
    return { path, size: Number(info.size), dev: info.dev, ino: info.ino };
  } catch {
    return null;
  }
}

/**
 * Lee el archivo resuelto, comprobando en el descriptor que sigue siendo el mismo archivo regular, acotado y con un
 * solo nombre: si entre `resolveLocalPath` y la apertura alguien lo sustituye (renombrar otro encima, enlace), `dev`/`ino`
 * no coinciden → `null`.
 */
export async function readLocalFile(ref: LocalFileRef): Promise<Uint8Array<ArrayBuffer> | null> {
  let file;
  try {
    file = await open(ref.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch {
    return null;
  }
  try {
    const info = await file.stat({ bigint: true });
    if (!info.isFile() || info.dev !== ref.dev || info.ino !== ref.ino || info.nlink !== 1n) return null;
    if (info.size > BigInt(MAX_LOCAL_FILE)) return null;
    // Lectura acotada aunque el archivo crezca después del `fstat`.
    const buf = new Uint8Array(Number(info.size));
    let total = 0;
    while (total < buf.length) {
      const { bytesRead } = await file.read(buf, total, buf.length - total, total);
      if (bytesRead === 0) break;
      total += bytesRead;
    }
    return buf.subarray(0, total);
  } catch {
    return null;
  } finally {
    await file.close().catch(() => undefined);
  }
}

// ── Protocolo ───────────────────────────────────────────────────────────────────────────────────────────────────

/** Lo que el manejador usa de la petición de Electron (`GlobalRequest`). */
export interface LocalRequest {
  url: string;
  method: string;
}

/** Lo que se usa de `Session` de Electron: solo `protocol.handle/unhandle/isProtocolHandled`. */
export interface LocalFolderSession {
  protocol: {
    handle(scheme: string, handler: (request: LocalRequest) => Response | Promise<Response>): void;
    unhandle(scheme: string): void;
    isProtocolHandled(scheme: string): boolean;
  };
}

export interface LocalFolder {
  token: string;
  /** `jav-local://<token>/` */
  baseUrl: string;
  rootReal: string;
  close(): void;
}

function baseHeaders(): Headers {
  return new Headers({ "x-content-type-options": "nosniff", "cache-control": "no-store" });
}

function notFound(): Response {
  return new Response(null, { status: 404, headers: baseHeaders() });
}

/** Respuesta para una petición a `jav-local://<token>/…`; cualquier otro host, credenciales o puerto → 404. */
export async function localResponse(rootReal: string, token: string, request: LocalRequest): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") return new Response(null, { status: 405, headers: baseHeaders() });
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return notFound();
  }
  if (url.protocol !== `${LOCAL_SCHEME}:` || url.hostname.toLowerCase() !== token || url.port || url.username || url.password) {
    return notFound();
  }
  const ref = await resolveLocalPath(rootReal, url.pathname);
  if (!ref) return notFound();
  const headers = baseHeaders();
  headers.set("content-type", contentTypeFor(ref.path));
  if (method === "HEAD") {
    headers.set("content-length", String(ref.size));
    return new Response(null, { status: 200, headers });
  }
  const body = await readLocalFile(ref);
  if (!body) return notFound();
  headers.set("content-length", String(body.length));
  return new Response(body, { status: 200, headers });
}

/** Token vigente por sesión: `close` de una carpeta antigua no quita el manejador de la nueva. */
const current = new WeakMap<LocalFolderSession, string>();

/** Token del host: hexadecimal en minúsculas (los esquemas `standard` pasan el host a minúsculas). */
export function newFolderToken(): string {
  return randomBytes(24).toString("hex");
}

/**
 * Sirve `root` en la sesión de captura con un token nuevo. Una carpeta por sesión: registrar otra sustituye a la
 * anterior (su token deja de valer). `root` ya tiene que haber pasado `checkFolder`; aquí se vuelve a exigir que sea un
 * directorio real.
 */
export async function registerLocalFolder(session: LocalFolderSession, root: string): Promise<LocalFolder> {
  const rootReal = await realpath(root);
  if (!(await lstat(rootReal)).isDirectory()) throw new Error("la carpeta no es un directorio");
  const token = newFolderToken();
  if (session.protocol.isProtocolHandled(LOCAL_SCHEME)) session.protocol.unhandle(LOCAL_SCHEME);
  session.protocol.handle(LOCAL_SCHEME, (request) => localResponse(rootReal, token, request).catch(() => notFound()));
  current.set(session, token);
  let active = true;
  return {
    token,
    baseUrl: `${LOCAL_SCHEME}://${token}/`,
    rootReal,
    close() {
      if (!active) return;
      active = false;
      // Solo se quita si sigue siendo el nuestro: el `handle` de una carpeta posterior no se toca.
      if (current.get(session) === token && session.protocol.isProtocolHandled(LOCAL_SCHEME)) {
        session.protocol.unhandle(LOCAL_SCHEME);
        current.delete(session);
      }
    },
  };
}
