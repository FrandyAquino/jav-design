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

/**
 * Lee el archivo. `ok: false` = no se pudo leer (E/S, permisos, carpeta que no vale): su contenido es desconocido y
 * nunca se sustituye por otro. Ausente o sin forma (enorme, JSON roto, otra versión) es `ok` y vacío: no se podrá
 * cargar nunca.
 */
async function readFile(dir: string, log: (m: string) => void): Promise<{ ok: boolean; entries: Entry[] }> {
  try {
    return { ok: true, entries: await readEntries(dir, log) };
  } catch (e) {
    log(`[captura] historial ilegible (${errCode(e)})`);
    return { ok: false, entries: [] };
  }
}

async function readEntries(dir: string, log: (m: string) => void): Promise<Entry[]> {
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
    if (!(e instanceof SyntaxError)) throw e;
    log("[captura] historial ignorado (JSON no válido)");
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
      // Otro aspirante pudo retirar este candado creyéndolo huérfano: solo vale si sigue siendo el nuestro.
      return (await readLock(path))?.token === token;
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

/** ¿Sigue siendo nuestro el candado? (se comprueba antes de cada escritura). */
async function stillOwner(dir: string, token: string): Promise<boolean> {
  return (await readLock(join(dir, CAPTURE_HISTORY_LOCK)))?.token === token;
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

  // Lectura de arranque: solo para enseñar. Lo que se escribe se carga otra vez bajo la propiedad.
  const initial = await readFile(dir, log);
  /** Lo guardado tal como lo ve esta instancia (la del dueño, cargada bajo la propiedad, es la verdad). */
  let persisted: Entry[] = initial.entries;
  /** Lo añadido aquí para guardar antes de ser dueño (se aplica sobre lo que haya en disco al serlo). */
  let mine: Entry[] = [];
  let ephemeral: Entry[] = [];
  /**
   * Propiedad: `null` = aún no se decidió; `true` = dueño; `false` = otra instancia (para siempre en este proceso: un
   * lector nunca pasa a escribir más tarde con su copia vieja).
   */
  let owner: boolean | null = null;
  /** El dueño tiene en memoria el contenido real del disco (cargado bajo la propiedad). */
  let loaded = false;
  /** Versión de lo guardado en memoria y la última que llegó al disco. */
  let version = 0;
  let written = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** Cadena de escrituras; `next` = la siguiente aún sin empezar (se comparte: nunca crece la cola). */
  let chain: Promise<void> = Promise.resolve();
  let next: Promise<void> | null = null;

  const mergeMine = (base: readonly Entry[]) => {
    let out = [...base];
    for (const e of [...mine].reverse()) out = [e, ...out.filter((x) => keyOf(x) !== keyOf(e))];
    return out.sort((a, b) => b.at - a.at).slice(0, CAPTURE_SEARCH_LIMITS.historyEntries);
  };

  /** Decide la propiedad una vez. Al serlo, carga el disco (estricto) y le aplica lo añadido antes. */
  const ensureOwner = async (): Promise<boolean> => {
    if (owner === false) return false;
    if (owner === null) {
      owner = await acquireOwnership(dir, token, alive).catch(() => false);
      if (!owner) {
        log("[captura] historial: otra instancia es la dueña; lo nuevo queda en memoria");
        // Lo que se iba a guardar pasa a ser solo de memoria.
        ephemeral = [...mine, ...ephemeral].slice(0, CAPTURE_SEARCH_LIMITS.historyEntries);
        mine = [];
        persisted = initial.entries;
        return false;
      }
    }
    if (!loaded) {
      const disk = await readFile(dir, log);
      // Ilegible: su contenido es desconocido y no se sustituye (se reintenta en la siguiente escritura).
      if (!disk.ok) throw new CaptureHistoryError(CAPTURE_HISTORY_FAILED);
      persisted = mergeMine(disk.entries);
      mine = [];
      loaded = true;
      version += 1;
    }
    return true;
  };

  /** Una escritura que refleja la versión de ahora (o una posterior). Lanza si no llegó al disco. */
  const writeNow = async (): Promise<void> => {
    // Nada nuevo que guardar: no se toma la propiedad ni se toca la carpeta.
    if (written === version) return;
    if (!(await ensureOwner())) throw new CaptureHistoryError(CAPTURE_HISTORY_NOT_OWNER);
    if (written === version) return;
    if (!(await stillOwner(dir, token))) {
      owner = false;
      log("[captura] historial: la propiedad pasó a otra instancia; no se escribe");
      throw new CaptureHistoryError(CAPTURE_HISTORY_NOT_OWNER);
    }
    const target = version;
    const snapshot = persisted;
    if (snapshot.length === 0) await removeFile(dir);
    else await writeFile(dir, snapshot);
    written = Math.max(written, target);
  };
  /** Escritura compartida: quien llega mientras otra espera, espera esa misma (con la versión que haya al empezar). */
  const flushNow = (): Promise<void> => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (next) return next;
    const run = chain.catch(() => {}).then(() => {
      next = null;
      return writeNow();
    });
    next = run;
    chain = run;
    return run;
  };
  const schedule = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      flushNow().catch((e: unknown) => log(`[captura] no se pudo guardar el historial (${e instanceof CaptureHistoryError ? "rechazado" : errCode(e)})`));
    }, delay);
    timer.unref?.();
  };

  const add = (kind: CaptureHistoryKind, text: string) => {
    const e: Entry = { id: randomBytes(8).toString("hex"), kind, text, at: now() };
    if (options.remember() && owner !== false) {
      if (!loaded) mine = [e, ...mine.filter((x) => keyOf(x) !== keyOf(e))].slice(0, CAPTURE_SEARCH_LIMITS.historyEntries);
      persisted = [e, ...persisted.filter((x) => keyOf(x) !== keyOf(e))].slice(0, CAPTURE_SEARCH_LIMITS.historyEntries);
      version += 1;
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
  const flush = () => flushNow().catch((e: unknown) => log(`[captura] no se pudo guardar el historial (${e instanceof CaptureHistoryError ? "rechazado" : errCode(e)})`));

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
      const saved = target !== undefined && persisted.some((e) => keyOf(e) === keyOf(target));
      // La propiedad se decide antes de tocar nada guardado.
      if (saved && !(await ensureOwner().catch((e: unknown) => failed(e, "borrar del")))) throw new CaptureHistoryError(CAPTURE_HISTORY_NOT_OWNER);
      if (target) {
        ephemeral = ephemeral.filter((e) => keyOf(e) !== keyOf(target));
        if (saved) {
          persisted = persisted.filter((e) => keyOf(e) !== keyOf(target));
          mine = mine.filter((e) => keyOf(e) !== keyOf(target));
          version += 1;
        }
      }
      // Siempre que haya algo sin escribir (esta eliminación u otra anterior que falló o sigue en curso), se espera a
      // la escritura que lo contiene: nunca un «ok» antes de llegar al disco.
      if (owner === true && written !== version) await flushNow().catch((e: unknown) => failed(e, "borrar del"));
      return list();
    },
    async clear() {
      ephemeral = [];
      if (owner === false) {
        // Un lector no borra lo del dueño; sin nada guardado que ver, no hay nada que hacer.
        if (persisted.length > 0) throw new CaptureHistoryError(CAPTURE_HISTORY_NOT_OWNER);
        return;
      }
      if (owner === null && persisted.length === 0 && mine.length === 0 && !(await fileExists().catch((e: unknown) => failed(e, "borrar")))) return;
      if (owner === null) {
        owner = await acquireOwnership(dir, token, alive).catch((e: unknown) => failed(e, "borrar"));
        if (!owner) {
          persisted = initial.entries;
          mine = [];
          throw new CaptureHistoryError(CAPTURE_HISTORY_NOT_OWNER);
        }
      }
      // Vaciar no necesita leer el archivo: el resultado es vacío sea cual sea su contenido.
      persisted = [];
      mine = [];
      loaded = true;
      version += 1;
      await flushNow().catch((e: unknown) => failed(e, "borrar"));
    },
    flush,
    async close() {
      // Lo pendiente se guarda (tomando la propiedad si aún no se decidió: carga el disco de ahora y le aplica solo lo
      // añadido aquí, nunca la copia del arranque). Un lector (`false`) no escribe nada.
      if (owner !== false) await flush();
      // Un lector descarta su memoria al cerrar: nunca escribe su copia.
      if (owner === true) await releaseOwnership(dir, token).catch(() => {});
      owner = false;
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
