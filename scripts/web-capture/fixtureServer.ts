/**
 * Servidor de fixtures de la captura web (spec 066 · F0-T3). Solo para bancos y comprobaciones: escucha en
 * 127.0.0.1, sirve únicamente `tests/fixtures/web-capture/` (más las fuentes virtuales Inter y «Propia Fixture») y registra
 * cada petición para poder probar que nada sale de loopback.
 *
 * Defensa: la ruta se valida segmento a segmento ANTES de normalizar (un `..` crudo o codificado, una barra
 * codificada, `\`, NUL o un segmento oculto se rechazan), se comprueba que el resultado queda dentro de la raíz,
 * cada componente se mira con `lstat` (ningún enlace simbólico, tampoco en carpetas intermedias) y el archivo se abre
 * con `O_NOFOLLOW` y se vuelve a comprobar con `fstat` (regular y ≤ `maxFileBytes`). Tipos MIME de una lista fija:
 * una extensión desconocida es 404.
 *
 * Fuentes deterministas (D14): cada fixture declara `@font-face { font-family: "Inter"; src: url("fonts/inter.woff2") }`
 * y `fuente-propia.html` además «Propia Fixture» con `url("fonts/propia.woff2")` (rutas relativas). Ninguna existe en
 * la carpeta: este servidor las sirve con la Inter variable de `node_modules/@fontsource-variable/inter`, la misma que
 * empaqueta el editor (ver `FIXTURE_FONT_ROUTES`).
 *
 * Uso suelto: `npx tsx scripts/web-capture/fixtureServer.ts [--port 4880]` (Ctrl+C cierra).
 */
import { constants, type Stats } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { assertSafePorts, unsafePort } from "../safePorts.ts";
import { crc32, encodePng } from "./png.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, "..", "..");
export const FIXTURE_ROOT = join(REPO_ROOT, "tests", "fixtures", "web-capture");

/** Bloque de puertos de la 066 (fuera de 4573/4574/5173). 0 = uno libre que elige el sistema. */
export const FIXTURE_PORT_RANGE = { min: 4880, max: 4889 } as const;
export const FIXTURE_HOST = "127.0.0.1";

/**
 * Inter variable (subconjunto latino, pesos 100–900) de `@fontsource-variable/inter`: el mismo archivo que el editor
 * de Jav empaqueta, así la referencia y el render pintan con la misma fuente en macOS y en Linux (D14).
 */
export const FIXTURE_INTER_FILE = join(REPO_ROOT, "node_modules", "@fontsource-variable", "inter", "files", "inter-latin-wght-normal.woff2");

/** Rutas virtuales (relativas a la raíz, con `/`) → archivo fuera de la carpeta, fijado aquí y nunca del cliente. */
export const FIXTURE_FONT_ROUTES: Readonly<Record<string, string>> = Object.freeze({
  /** `@font-face { font-family: "Inter" }` de todos los fixtures: nunca fuentes del sistema. */
  "fonts/inter.woff2": FIXTURE_INTER_FILE,
  /** «Propia Fixture» de `fuente-propia.html`: el mismo archivo con otro nombre (Jav la incrusta con `embedFonts`). */
  "fonts/propia.woff2": FIXTURE_INTER_FILE,
});

export const FIXTURE_MIME: Readonly<Record<string, string>> = Object.freeze({
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
});

export const FIXTURE_LIMITS = {
  maxUrlChars: 2048,
  maxSegments: 16,
  /** Un fixture pesa ≤ 64 KB; la fuente unos 50 KB. 8 MB deja margen sin permitir leer cualquier cosa. */
  maxFileBytes: 8 * 1024 * 1024,
  /** Peticiones registradas como mucho (las más antiguas se descartan; `dropped` las cuenta). */
  maxLog: 10_000,
} as const;

export type FixtureRejection =
  | "method" | "url" | "traversal" | "encoding" | "hidden" | "mime" | "outside" | "symlink" | "notFile" | "missing" | "tooBig" | "host"
  /** `sesion/imagen.png` sin la cookie que pone `sesion-imagen.html` (spec 066 · F2-T14). */
  | "session";

/**
 * Imagen con sesión de `sesion-imagen.html` (spec 066 · F2-T14): un PNG generado aquí que **solo** se sirve si la
 * petición trae la cookie que pone la propia página (`document.cookie`). Headless sin esa cookie → 403 `session`.
 * `?kib=N` (1…`maxKib`) la rellena con un bloque auxiliar hasta ~N KiB, para medir un cuerpo grande por
 * `getResponseBody` (8 MiB = `kib=8192`); sin `kib`, ~unos pocos KiB.
 */
export const FIXTURE_SESSION = Object.freeze({
  path: "sesion/imagen.png",
  cookie: "jav_fixture_sesion",
  value: "abierta-066",
  maxKib: 8192,
});

/** ¿Trae la cabecera `Cookie` la sesión del fixture? Puro. */
export function hasFixtureSession(cookieHeader: string | string[] | undefined): boolean {
  const raw = Array.isArray(cookieHeader) ? cookieHeader.join("; ") : cookieHeader ?? "";
  return raw.split(";").some((part) => part.trim() === `${FIXTURE_SESSION.cookie}=${FIXTURE_SESSION.value}`);
}

/** `kib` de la query de la imagen con sesión: entero 1…`maxKib`, o null (sin relleno). Puro. */
export function sessionImageKib(query: string): number | null {
  const m = /(?:^|&)kib=(\d{1,5})(?:&|$)/.exec(query);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= FIXTURE_SESSION.maxKib ? n : null;
}

/** PNG de 300 × 300 (degradado determinista), relleno con un bloque auxiliar `jvPd` hasta ~`kib` KiB. Puro. */
export function sessionImagePng(kib: number | null): Buffer {
  const size = 300;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      data[i] = 40 + Math.round((x / size) * 120);
      data[i + 1] = 90 + Math.round((y / size) * 100);
      data[i + 2] = 200;
      data[i + 3] = 255;
    }
  }
  const png = Buffer.from(encodePng({ width: size, height: size, data }, { rgb: true }));
  if (kib === null) return png;
  const pad = Math.max(0, kib * 1024 - png.length - 12);
  if (pad === 0) return png;
  // Bloque auxiliar privado (primera letra minúscula: los decodificadores lo ignoran) justo antes de IEND.
  const iend = png.length - 12;
  const chunk = Buffer.alloc(12 + pad);
  chunk.writeUInt32BE(pad, 0);
  chunk.write("jvPd", 4, "latin1");
  chunk.writeUInt32BE(crc32(chunk, 4, 8 + pad) >>> 0, 8 + pad);
  return Buffer.concat([png.subarray(0, iend), chunk, png.subarray(iend)]);
}

export interface FixtureRequestLog {
  /** `performance.timeOrigin`-relativo no sirve entre procesos: milisegundos de época. */
  at: number;
  method: string;
  /** URL cruda tal como llegó (ruta + query), recortada a `maxUrlChars`. */
  url: string;
  /** Ruta relativa a la raíz que se sirvió (o se intentó), con `/`; null si se rechazó antes de resolverla. */
  path: string | null;
  query: string;
  status: number;
  rejected: FixtureRejection | null;
  remoteAddress: string;
  localAddress: string;
  localPort: number;
  bytes: number;
}

export interface FixtureServerOptions {
  /** 0 (por defecto) o un puerto de `FIXTURE_PORT_RANGE`. */
  port?: number;
  /** Carpeta servida. Por defecto `tests/fixtures/web-capture/` (las pruebas pasan una temporal). */
  root?: string;
  /** Rutas virtuales; por defecto `FIXTURE_FONT_ROUTES`. */
  virtual?: Readonly<Record<string, string>>;
  maxFileBytes?: number;
}

export interface FixtureServer {
  readonly host: typeof FIXTURE_HOST;
  readonly port: number;
  /** `http://127.0.0.1:<port>` sin barra final. */
  readonly origin: string;
  /** Raíz real (sin enlaces) que se sirve. */
  readonly root: string;
  /** URL de un fixture: `url("tabla.html", "filas=100")`. */
  url(file: string, query?: string): string;
  /** Copia del registro desde el principio o desde `since` (índice devuelto por `mark()`). */
  requests(since?: number): FixtureRequestLog[];
  /** Posición actual del registro, para leer solo lo de una corrida. */
  mark(): number;
  /** Peticiones descartadas del registro por el tope. */
  dropped(): number;
  /** true si todas las peticiones registradas (desde `since`) vinieron de loopback. */
  onlyLoopback(since?: number): boolean;
  /** Cierra el servidor y destruye las conexiones abiertas. Idempotente. */
  close(): Promise<void>;
}

/** Puerto aceptable para el servidor de fixtures, o el motivo. */
export function fixturePortProblem(port: number): string | null {
  if (port === 0) return null;
  const unsafe = unsafePort({ "--port": port });
  if (unsafe) return unsafe;
  if (port < FIXTURE_PORT_RANGE.min || port > FIXTURE_PORT_RANGE.max) {
    return `--port ${port} está fuera del bloque de la captura web (${FIXTURE_PORT_RANGE.min}–${FIXTURE_PORT_RANGE.max}) o 0.`;
  }
  return null;
}

const SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/;

export type ParsedFixturePath = { ok: true; segments: string[]; query: string } | { ok: false; reason: FixtureRejection };

/**
 * Valida la URL cruda de la petición. Pura (la prueban sin red). No usa `new URL` para la ruta: normalizaría `..`
 * y `%2e%2e` antes de poder rechazarlos.
 */
export function parseFixturePath(rawUrl: string): ParsedFixturePath {
  if (typeof rawUrl !== "string" || rawUrl.length === 0 || rawUrl.length > FIXTURE_LIMITS.maxUrlChars) return { ok: false, reason: "url" };
  if (!rawUrl.startsWith("/") || rawUrl.startsWith("//")) return { ok: false, reason: "url" };
  const hash = rawUrl.indexOf("#");
  const noHash = hash === -1 ? rawUrl : rawUrl.slice(0, hash);
  const q = noHash.indexOf("?");
  const rawPath = q === -1 ? noHash : noHash.slice(0, q);
  const query = q === -1 ? "" : noHash.slice(q + 1);
  // Separadores y puntos codificados: nunca hacen falta para un fixture y son el truco clásico para escapar.
  if (/%(?:2e|2f|5c|00)/i.test(rawPath)) return { ok: false, reason: "encoding" };
  if (rawPath.includes("\\") || rawPath.includes("\0")) return { ok: false, reason: "encoding" };
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return { ok: false, reason: "encoding" };
  }
  if (decoded !== rawPath && /[\\\0]/.test(decoded)) return { ok: false, reason: "encoding" };
  const parts = decoded.split("/").slice(1);
  if (parts.length === 0 || parts.length > FIXTURE_LIMITS.maxSegments) return { ok: false, reason: "url" };
  const segments: string[] = [];
  for (const part of parts) {
    if (part === "..") return { ok: false, reason: "traversal" };
    if (part === "." || part === "") return { ok: false, reason: "url" };
    if (part.startsWith(".")) return { ok: false, reason: "hidden" };
    if (!SEGMENT.test(part)) return { ok: false, reason: "url" };
    segments.push(part);
  }
  return { ok: true, segments, query };
}

const isLoopback = (address: string): boolean =>
  address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(address);

class Rejected extends Error {
  constructor(readonly reason: FixtureRejection, readonly status: number) {
    super(reason);
  }
}

/** Lee un archivo regular ya validado: `O_NOFOLLOW`, `O_NONBLOCK` (un FIFO colado no atasca) y `fstat`. */
async function readRegular(path: string, max: number): Promise<Buffer> {
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ELOOP") throw new Rejected("symlink", 403);
    if (code === "ENOENT" || code === "ENOTDIR") throw new Rejected("missing", 404);
    throw new Rejected("notFile", 403);
  }
  try {
    const st = await handle.stat();
    if (!st.isFile()) throw new Rejected("notFile", 403);
    if (st.size > max) throw new Rejected("tooBig", 413);
    const buf = Buffer.alloc(st.size);
    let read = 0;
    while (read < st.size) {
      const { bytesRead } = await handle.read(buf, read, st.size - read, read);
      if (bytesRead === 0) break;
      read += bytesRead;
    }
    return read === st.size ? buf : buf.subarray(0, read);
  } finally {
    await handle.close();
  }
}

async function lstatOrNull(path: string): Promise<Stats | null> {
  try {
    return await lstat(path);
  } catch {
    return null;
  }
}

/** Resuelve los segmentos dentro de `root` comprobando cada componente con `lstat`. */
async function resolveInside(root: string, segments: string[]): Promise<string> {
  const full = resolve(root, ...segments);
  const rel = relative(root, full);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) throw new Rejected("outside", 403);
  let current = root;
  for (let i = 0; i < segments.length; i++) {
    current = join(current, segments[i]!);
    const st = await lstatOrNull(current);
    if (!st) throw new Rejected("missing", 404);
    if (st.isSymbolicLink()) throw new Rejected("symlink", 403);
    const last = i === segments.length - 1;
    if (!last && !st.isDirectory()) throw new Rejected("missing", 404);
    if (last && !st.isFile()) throw new Rejected("notFile", 403);
  }
  if (!full.startsWith(root + sep)) throw new Rejected("outside", 403);
  return full;
}

export async function startFixtureServer(options: FixtureServerOptions = {}): Promise<FixtureServer> {
  const requestedPort = options.port ?? 0;
  const portIssue = fixturePortProblem(requestedPort);
  if (portIssue) throw new Error(portIssue);
  const root = await realpath(options.root ?? FIXTURE_ROOT);
  const rootStat = await lstat(root);
  if (!rootStat.isDirectory()) throw new Error(`la raíz de fixtures no es una carpeta: ${root}`);
  const virtual = options.virtual ?? FIXTURE_FONT_ROUTES;
  const maxFileBytes = options.maxFileBytes ?? FIXTURE_LIMITS.maxFileBytes;

  const log: FixtureRequestLog[] = [];
  let dropped = 0;
  let base = 0; // índice absoluto del primer elemento de `log`
  const sockets = new Set<Socket>();
  let port = 0;

  const record = (entry: FixtureRequestLog) => {
    log.push(entry);
    if (log.length > FIXTURE_LIMITS.maxLog) {
      log.shift();
      dropped += 1;
      base += 1;
    }
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = req.method ?? "";
    const rawUrl = (req.url ?? "").slice(0, FIXTURE_LIMITS.maxUrlChars + 1);
    const remoteAddress = req.socket.remoteAddress ?? "";
    const entry: FixtureRequestLog = {
      at: Date.now(),
      method: method.slice(0, 16),
      url: rawUrl.slice(0, FIXTURE_LIMITS.maxUrlChars),
      path: null,
      query: "",
      status: 0,
      rejected: null,
      remoteAddress,
      localAddress: req.socket.localAddress ?? "",
      localPort: req.socket.localPort ?? 0,
      bytes: 0,
    };
    const send = (status: number, body: Buffer | string, type = "text/plain; charset=utf-8") => {
      const bytes = typeof body === "string" ? Buffer.from(body) : body;
      entry.status = status;
      entry.bytes = method === "HEAD" ? 0 : bytes.byteLength;
      res.writeHead(status, {
        "content-type": type,
        "content-length": String(bytes.byteLength),
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
      });
      res.end(method === "HEAD" ? undefined : bytes);
    };
    const reject = (reason: FixtureRejection, status: number) => {
      entry.rejected = reason;
      send(status, `${status}\n`);
    };
    try {
      if (!isLoopback(remoteAddress)) return reject("host", 403);
      // Host de loopback en nuestro puerto: un nombre que resuelva aquí (rebinding) no sirve fixtures.
      const host = (req.headers.host ?? "").toLowerCase();
      if (host !== `${FIXTURE_HOST}:${port}` && host !== `localhost:${port}`) return reject("host", 421);
      if (method !== "GET" && method !== "HEAD") return reject("method", 405);
      const parsed = parseFixturePath(rawUrl);
      if (!parsed.ok) return reject(parsed.reason, parsed.reason === "url" ? 400 : 403);
      entry.query = parsed.query.slice(0, FIXTURE_LIMITS.maxUrlChars);
      const relPath = parsed.segments.join("/");
      entry.path = relPath;
      // Chrome lo pide solo en cada página: 404 honesto, no cuenta como rechazo de seguridad.
      if (relPath === "favicon.ico") return send(404, "404\n");
      if (relPath === FIXTURE_SESSION.path) {
        if (!hasFixtureSession(req.headers.cookie)) return reject("session", 403);
        return send(200, sessionImagePng(sessionImageKib(parsed.query)), FIXTURE_MIME[".png"]);
      }
      const type = FIXTURE_MIME[extname(relPath).toLowerCase()];
      if (!type) return reject("mime", 404);
      let body: Buffer;
      const fixed = Object.prototype.hasOwnProperty.call(virtual, relPath) ? virtual[relPath] : undefined;
      if (fixed !== undefined) {
        // Ruta fijada en código: se lee igual de estricta (regular, sin seguir el enlace final).
        const st = await lstatOrNull(fixed);
        if (!st) return reject("missing", 404);
        if (st.isSymbolicLink()) return reject("symlink", 403);
        body = await readRegular(fixed, maxFileBytes);
      } else {
        const full = await resolveInside(root, parsed.segments);
        body = await readRegular(full, maxFileBytes);
      }
      send(200, body, type);
    } catch (e) {
      if (e instanceof Rejected) reject(e.reason, e.status);
      else {
        entry.rejected = null;
        send(500, "500\n");
      }
    } finally {
      record(entry);
    }
  };

  const server = createServer((req, res) => {
    void handle(req, res);
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });

  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(requestedPort, FIXTURE_HOST, () => {
      server.off("error", fail);
      ok();
    });
  });
  port = (server.address() as AddressInfo).port;
  // Con 0 el sistema puede dar cualquiera: se vuelve a comprobar que no es uno de Jav.
  const assigned = unsafePort({ "puerto asignado": port });
  if (assigned) {
    server.close();
    throw new Error(assigned);
  }
  const origin = `http://${FIXTURE_HOST}:${port}`;

  let closing: Promise<void> | null = null;
  const slice = (since = 0) => log.slice(Math.max(0, since - base));

  return {
    host: FIXTURE_HOST,
    port,
    origin,
    root,
    url(file, query) {
      const path = file.split("/").map(encodeURIComponent).join("/");
      return `${origin}/${path}${query ? `?${query}` : ""}`;
    },
    requests: (since) => slice(since).map((e) => ({ ...e })),
    mark: () => base + log.length,
    dropped: () => dropped,
    onlyLoopback: (since) => slice(since).every((e) => isLoopback(e.remoteAddress) && e.localAddress !== "" && isLoopback(e.localAddress)),
    close() {
      closing ??= new Promise<void>((ok) => {
        server.close(() => ok());
        server.closeAllConnections();
        for (const s of sockets) s.destroy();
      });
      return closing;
    },
  };
}

// ── Uso suelto ──────────────────────────────────────────────────────────────
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf("--port");
  const port = i === -1 ? FIXTURE_PORT_RANGE.min : Number(process.argv[i + 1]);
  if (port !== 0) assertSafePorts({ "--port": port });
  const problem = fixturePortProblem(port);
  if (problem) {
    console.error(problem);
    process.exit(2);
  }
  const server = await startFixtureServer({ port });
  console.log(`Fixtures de la captura web en ${server.origin}/ (Ctrl+C para cerrar)`);
  const stop = () => void server.close().then(() => process.exit(0));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
