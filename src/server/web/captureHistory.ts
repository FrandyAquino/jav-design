// Historial del navegador de captura (navegador integrado, spec 066): búsquedas y páginas visitadas, dato privado.
// `JAV_PRIVATE_DIR/capture-history.json` = `{v: 1, entries}` con el patrón de `captureSettings.ts`: lectura sin seguir
// enlaces y con tope, escritura en un temporal 0600 de la misma carpeta (0700) y `rename` atómico. Solo lo leen y
// cambian los mensajes `capture:*` del WS del editor: nunca el RPC, el MCP ni los agentes.
//
// «Recordar sesiones» apagado: lo nuevo vive solo en memoria (entradas efímeras, aparte) y nunca llega al disco, tampoco
// cuando la opción se vuelve a encender, ni desaloja lo guardado.
//
// Un solo escritor por carpeta privada: la primera vez que hace falta escribir, el servidor toma la propiedad del
// historial (`capture-history.lock` con su pid y un token, creado con `O_EXCL`); otro servidor con la misma carpeta lo
// lee al arrancar pero no escribe (lo suyo queda en memoria y borrar lo guardado se rechaza con un texto fijo). Un
// candado solo se retira si su proceso ya no existe (nunca por antigüedad), y solo lo suelta quien tiene su token. La
// memoria del dueño es la verdad: cada escritura sustituye el archivo con ella; una eliminación solo se da por hecha
// cuando llegó al disco. La carpeta se normaliza y se comprueba (directorio propio, no un enlace) antes de leer,
// escribir o borrar; los componentes de más arriba son responsabilidad de quien fija `JAV_PRIVATE_DIR`.
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  CAPTURE_SEARCH_LIMITS,
  cleanQuery,
  historyListOf,
  historyVisitOf,
  isSearchResultsPage,
  type CaptureHistoryEntry,
  type CaptureHistoryKind,
} from "../../core/web/captureSearch.ts";

export const CAPTURE_HISTORY_FILE = "capture-history.json";
export const CAPTURE_HISTORY_LOCK = "capture-history.lock";
/** Texto fijo de un fallo al borrar (nunca rutas ni detalles del sistema). */
export const CAPTURE_HISTORY_FAILED = "No se pudo borrar el historial del navegador de captura. Revisa los permisos de la carpeta privada de Jav.";
/** Otra instancia de Jav Design con la misma carpeta privada es la dueña del historial. */
export const CAPTURE_HISTORY_NOT_OWNER = "El historial del navegador de captura lo gestiona otra instancia de Jav Design.";

export class CaptureHistoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CaptureHistoryError";
  }
}

export interface CaptureHistoryOptions {
  dir: string;
  /** «Recordar sesiones» vigente: decide si lo nuevo se guarda en disco. */
  remember(): boolean;
  log?(message: string): void;
  now?(): number;
  /** Espera antes de escribir lo nuevo (agrupa visitas seguidas). */
  writeDelayMs?: number;
  /** ¿Vive el proceso? (inyectable en pruebas). */
  alive?(pid: number): boolean;
}

export interface CaptureHistory {
  /** Más recientes primero; sin repetidos (mismo tipo y texto). */
  list(): CaptureHistoryEntry[];
  /** Página visitada (URL cruda de la pestaña; se queda en `origen + ruta`). Ignora lo que no es http(s). */
  addVisit(rawUrl: unknown): void;
  /** Texto buscado (ya en una línea y con tope). */
  addSearch(query: unknown): void;
  /** Quita una entrada (y sus repetidas). Lanza `CaptureHistoryError` si no se pudo escribir. */
  remove(id: string): Promise<CaptureHistoryEntry[]>;
  /** Borra todo (memoria y disco). Lanza `CaptureHistoryError` si no se pudo borrar. */
  clear(): Promise<void>;
  /** Escribe lo pendiente (al cerrar el servidor). */
  flush(): Promise<void>;
  /** Escribe lo pendiente y suelta la propiedad del historial (al cerrar el servidor). */
  close(): Promise<void>;
}

type Entry = CaptureHistoryEntry;

const errCode = (e: unknown) => (typeof (e as { code?: unknown })?.code === "string" ? (e as { code: string }).code : "desconocido");
const keyOf = (e: { kind: CaptureHistoryKind; text: string }) => `${e.kind}\0${e.text}`;

/** La carpeta privada existe, es un directorio (no un enlace) y es de este usuario; `false` si no existe. Lanza si no vale. */
async function checkDir(dir: string): Promise<boolean> {
  let st;
  try {
    st = await lstat(dir);
  } catch (e) {
    if (errCode(e) === "ENOENT") return false;
    throw e;
  }
  const uid = typeof process.getuid === "function" ? process.getuid() : null;
  if (!st.isDirectory() || st.isSymbolicLink() || (uid !== null && st.uid !== uid)) throw Object.assign(new Error("carpeta"), { code: "ENOTDIR" });
  return true;
}

/** Lee el archivo al arrancar; ausente, ilegible o sin forma cuenta como vacío (y se registra el código). */
async function readFile(dir: string, log: (m: string) => void): Promise<Entry[]> {
  const max = CAPTURE_SEARCH_LIMITS.historyBytes;
  let handle;
  try {
    if (!(await checkDir(dir))) return [];
    handle = await open(join(dir, CAPTURE_HISTORY_FILE), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const st = await handle.stat();
    if (!st.isFile() || st.size > max) {
      log("[captura] historial ignorado: no es un archivo normal o es demasiado grande");
      return [];
    }
    const bytes = Buffer.alloc(max + 1);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await handle.read(bytes, length, bytes.length - length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > max) return [];
    const raw = JSON.parse(bytes.subarray(0, length).toString("utf8")) as unknown;
    const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    return r.v === 1 ? historyListOf(r.entries).sort((a, b) => b.at - a.at) : [];
  } catch (e) {
    if (errCode(e) === "ENOENT") return [];
    log(`[captura] historial ignorado (${e instanceof SyntaxError ? "JSON no válido" : errCode(e)})`);
    return [];
  } finally {
    await handle?.close().catch(() => {});
  }
}

/** JSON del archivo con el tope de bytes (UTF-8) del lector: si no cabe, fuera las más antiguas. */
function serialize(entries: readonly Entry[]): string {
  let list = entries.slice(0, CAPTURE_SEARCH_LIMITS.historyEntries).map(({ id, kind, text, at }) => ({ id, kind, text, at }));
  for (;;) {
    const json = `${JSON.stringify({ v: 1, entries: list })}\n`;
    if (Buffer.byteLength(json, "utf8") <= CAPTURE_SEARCH_LIMITS.historyBytes || list.length === 0) return json;
    list = list.slice(0, Math.max(0, list.length - Math.max(1, Math.ceil(list.length / 10))));
  }
}

async function writeFile(dir: string, entries: readonly Entry[]): Promise<void> {
  const tmp = join(dir, `.${CAPTURE_HISTORY_FILE}.${randomBytes(6).toString("hex")}.tmp`);
  let created = false;
  try {
    if (!(await checkDir(dir))) {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await checkDir(dir);
    }
    const st = await lstat(dir);
    await chmod(dir, st.mode & 0o700);
    const handle = await open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    created = true;
    try {
      await handle.writeFile(serialize(entries), "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await chmod(tmp, 0o600);
    await rename(tmp, join(dir, CAPTURE_HISTORY_FILE));
    created = false;
  } finally {
    if (created) await unlink(tmp).catch(() => {});
  }
}

async function removeFile(dir: string): Promise<void> {
  if (!(await checkDir(dir))) return;
  await unlink(join(dir, CAPTURE_HISTORY_FILE)).catch((e: unknown) => {
    if (errCode(e) !== "ENOENT") throw e;
  });
}


function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return errCode(e) === "EPERM";
  }
}

/** Lee el candado (pequeño, sin seguir enlaces): `{pid, token}` o null si no tiene forma. */
async function readLock(path: string): Promise<{ pid: number; token: string } | null> {
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const st = await handle.stat();
    if (!st.isFile() || st.size > 256) return null;
    const raw = JSON.parse((await handle.readFile()).toString("utf8")) as { pid?: unknown; token?: unknown };
    return typeof raw.pid === "number" && Number.isSafeInteger(raw.pid) && raw.pid > 0 && typeof raw.token === "string" ? { pid: raw.pid, token: raw.token } : null;
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => {});
  }
}

/**
 * Intenta ser el dueño del historial: crea el candado con `O_EXCL`. Si existe y su proceso ya no vive, se retira y se
 * vuelve a intentar una vez. Un candado sin forma reciente (otro proceso escribiéndolo ahora) cuenta como ajeno.
 */
async function acquireOwnership(dir: string, token: string, alive: (pid: number) => boolean): Promise<boolean> {
  if (!(await checkDir(dir))) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await checkDir(dir);
  }
  const path = join(dir, CAPTURE_HISTORY_LOCK);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const h = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      try {
        await h.writeFile(JSON.stringify({ pid: process.pid, token }), "utf8");
        await h.sync();
      } finally {
        await h.close();
      }
      return true;
    } catch (e) {
      if (errCode(e) !== "EEXIST") throw e;
    }
    const lock = await readLock(path);
    if (lock === null) {
      const st = await lstat(path).catch(() => null);
      // Recién creado por otro (aún sin contenido): suyo. Viejo y sin forma: restos de un proceso muerto.
      if (!st || Date.now() - st.mtimeMs < 5000) return false;
    } else if (lock.token === token) return true;
    else if (alive(lock.pid)) return false;
    await unlink(path).catch(() => {});
  }
  return false;
}

/** Suelta el candado solo si sigue siendo el nuestro. */
async function releaseOwnership(dir: string, token: string): Promise<void> {
  const path = join(dir, CAPTURE_HISTORY_LOCK);
  const lock = await readLock(path);
  if (lock?.token === token) await unlink(path).catch(() => {});
}

export async function createCaptureHistory(options: CaptureHistoryOptions): Promise<CaptureHistory> {
  // Sin separador final: con «/» al final, `lstat` miraría el destino de un enlace en vez del enlace.
  const dir = resolve(options.dir);
  const log = (m: string) => {
    try {
      (options.log ?? ((x: string) => console.warn(x)))(m);
    } catch {
      // El registro nunca para el historial.
    }
  };
  const now = options.now ?? Date.now;
  const delay = options.writeDelayMs ?? 1000;
  const alive = options.alive ?? processAlive;
  const token = randomBytes(16).toString("hex");

  /** Lo guardado (la memoria del dueño es la verdad) y lo efímero, aparte. */
  let persisted: Entry[] = await readFile(dir, log);
  let ephemeral: Entry[] = [];
  /** `persisted` difiere del disco. */
  let dirty = false;
  /** null = aún no se intentó; true = dueño; false = otra instancia lo es. */
  let owner: boolean | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  const ensureOwner = async (): Promise<boolean> => {
    if (owner === true) return true;
    owner = await acquireOwnership(dir, token, alive);
    if (!owner) log("[captura] historial: otra instancia es la dueña; lo nuevo queda en memoria");
    return owner;
  };

  /** Sustituye el archivo con la memoria. Lanza si falla (sigue `dirty`) o si otra instancia es la dueña. */
  const flushNow = (): Promise<void> => {
    if (timer) clearTimeout(timer);
    timer = null;
    const run = queue.then(async () => {
      if (!dirty) return;
      if (!(await ensureOwner())) throw new CaptureHistoryError(CAPTURE_HISTORY_NOT_OWNER);
      // Lo que cambie durante la escritura vuelve a marcar `dirty` (se escribe la siguiente vez).
      dirty = false;
      const snapshot = persisted;
      try {
        if (snapshot.length === 0) await removeFile(dir);
        else await writeFile(dir, snapshot);
      } catch (e) {
        dirty = true;
        throw e;
      }
    });
    queue = run.catch(() => {});
    return run;
  };
  const schedule = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      flushNow().catch((e: unknown) => log(`[captura] no se pudo guardar el historial (${errCode(e)})`));
    }, delay);
    timer.unref?.();
  };

  const add = (kind: CaptureHistoryKind, text: string) => {
    const e: Entry = { id: randomBytes(8).toString("hex"), kind, text, at: now() };
    // Sin propiedad del historial (otra instancia), lo nuevo también se queda en memoria.
    if (options.remember() && owner !== false) {
      persisted = [e, ...persisted.filter((x) => keyOf(x) !== keyOf(e))].slice(0, CAPTURE_SEARCH_LIMITS.historyEntries);
      dirty = true;
      schedule();
    } else {
      // Efímero: nunca toca lo guardado (ni su hora ni su sitio en el tope).
      ephemeral = [e, ...ephemeral.filter((x) => keyOf(x) !== keyOf(e))].slice(0, CAPTURE_SEARCH_LIMITS.historyEntries);
    }
  };

  const list = (): CaptureHistoryEntry[] => {
    const seen = new Set<string>();
    const out: CaptureHistoryEntry[] = [];
    for (const { id, kind, text, at } of [...ephemeral, ...persisted].sort((a, b) => b.at - a.at)) {
      const key = keyOf({ kind, text });
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ id, kind, text, at });
      if (out.length >= CAPTURE_SEARCH_LIMITS.historyEntries) break;
    }
    return out;
  };

  const failed = (e: unknown, what: string): never => {
    if (e instanceof CaptureHistoryError) throw e;
    log(`[captura] no se pudo ${what} el historial (${errCode(e)})`);
    throw new CaptureHistoryError(CAPTURE_HISTORY_FAILED);
  };

  const flush = () => flushNow().catch((e: unknown) => log(`[captura] no se pudo guardar el historial (${e instanceof CaptureHistoryError ? "otraInstancia" : errCode(e)})`));

  return {
    list,
    addVisit(rawUrl) {
      const visit = historyVisitOf(rawUrl);
      if (visit && !isSearchResultsPage(visit)) add("visit", visit);
    },
    addSearch(query) {
      const q = cleanQuery(query);
      if (q) add("search", q);
    },
    async remove(id) {
      const target = [...ephemeral, ...persisted].find((e) => e.id === id);
      if (target) {
        ephemeral = ephemeral.filter((e) => keyOf(e) !== keyOf(target));
        if (persisted.some((e) => keyOf(e) === keyOf(target))) {
          if (owner === false) throw new CaptureHistoryError(CAPTURE_HISTORY_NOT_OWNER);
          persisted = persisted.filter((e) => keyOf(e) !== keyOf(target));
          dirty = true;
        }
      }
      // También sin objetivo: una eliminación anterior que falló se vuelve a escribir (nunca un «ok» sin escribir).
      if (dirty) await flushNow().catch((e: unknown) => failed(e, "borrar del"));
      return list();
    },
    async clear() {
      ephemeral = [];
      // Sin nada guardado ni archivo que tocar, no hace falta ser dueño (otra instancia no pierde nada).
      const exists = await fileExists().catch((e: unknown) => failed(e, "borrar"));
      if (persisted.length === 0 && !dirty && owner !== true && !exists) return;
      if (owner === false) throw new CaptureHistoryError(CAPTURE_HISTORY_NOT_OWNER);
      persisted = [];
      dirty = true;
      await flushNow().catch((e: unknown) => failed(e, "borrar"));
    },
    flush,
    async close() {
      await flush();
      if (owner === true) await releaseOwnership(dir, token).catch(() => {});
      owner = null;
    },
  };

  async function fileExists(): Promise<boolean> {
    try {
      if (!(await checkDir(dir))) return false;
      await lstat(join(dir, CAPTURE_HISTORY_FILE));
      return true;
    } catch (e) {
      if (errCode(e) === "ENOENT") return false;
      throw e;
    }
  }
}
