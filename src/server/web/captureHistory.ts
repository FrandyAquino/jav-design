// Historial del navegador de captura (navegador integrado, spec 066): búsquedas y páginas visitadas, dato privado.
// `JAV_PRIVATE_DIR/capture-history.json` = `{v: 1, entries}` con el patrón de `captureSettings.ts`: lectura sin seguir
// enlaces y con tope, escritura en un temporal 0600 de la misma carpeta (0700) y `rename` atómico. Solo lo leen y
// cambian los mensajes `capture:*` del WS del editor: nunca el RPC, el MCP ni los agentes.
//
// «Recordar sesiones» apagado: lo nuevo vive solo en memoria (entradas efímeras, aparte) y nunca llega al disco, tampoco
// cuando la opción se vuelve a encender, ni desaloja lo guardado. Borrar sí escribe (solo quita).
//
// Cada escritura relee el archivo y le aplica las operaciones pendientes de este proceso (añadir, quitar, vaciar): otro
// servidor con la misma carpeta privada no repone lo que este borró ni pierde lo que añadió (sin candado entre procesos:
// la ventana es la de una lectura + `rename`). Una eliminación solo se da por hecha cuando llegó al disco; si falla,
// queda pendiente y el siguiente intento la vuelve a escribir. La carpeta se comprueba antes de leer, escribir o borrar
// (directorio propio, no un enlace); los componentes de más arriba son responsabilidad de quien fija `JAV_PRIVATE_DIR`.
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
/** Texto fijo de un fallo al borrar (nunca rutas ni detalles del sistema). */
export const CAPTURE_HISTORY_FAILED = "No se pudo borrar el historial del navegador de captura. Revisa los permisos de la carpeta privada de Jav.";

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
}

type Entry = CaptureHistoryEntry;
type Op = { t: "add"; e: Entry } | { t: "remove"; kind: CaptureHistoryKind; text: string } | { t: "clear" };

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
 * Lee el archivo. `strict` (para escribir encima): un fallo de E/S o de la carpeta lanza en vez de leerse como vacío
 * (si no, una lectura fallida acabaría sustituyendo el historial por la lista vacía). Ausente o ilegible por su forma
 * (enorme, JSON roto, otra versión) sí cuenta como vacío: no se puede cargar nunca.
 */
async function readFile(dir: string, log: (m: string) => void, strict = false): Promise<Entry[]> {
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
    if (strict && !(e instanceof SyntaxError)) throw e;
    log(`[captura] historial ignorado (${e instanceof SyntaxError ? "JSON no válido" : errCode(e)})`);
    return [];
  } finally {
    await handle?.close().catch(() => {});
  }
}

export const CAPTURE_HISTORY_LOCK = "capture-history.lock";
/** Candado entre procesos: plazo para conseguirlo y edad a partir de la cual uno abandonado se retira. */
const LOCK_WAIT_MS = 3000;
const LOCK_STALE_MS = 15_000;

/**
 * Exclusión entre procesos de leer → aplicar → sustituir (otro servidor con la misma carpeta privada): un archivo
 * creado con `O_EXCL`. Uno más viejo que `LOCK_STALE_MS` (proceso muerto) se retira. Sin candado no se escribe.
 */
async function withLock<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  if (!(await checkDir(dir))) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await checkDir(dir);
  }
  const path = join(dir, CAPTURE_HISTORY_LOCK);
  const end = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      const h = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      await h.close();
      break;
    } catch (e) {
      if (errCode(e) !== "EEXIST") throw e;
      const st = await lstat(path).catch(() => null);
      if (st && Date.now() - st.mtimeMs > LOCK_STALE_MS) {
        await unlink(path).catch(() => {});
        continue;
      }
      if (Date.now() > end) throw Object.assign(new Error("candado"), { code: "EBUSY" });
      await new Promise((r) => setTimeout(r, 25));
    }
  }
  try {
    return await fn();
  } finally {
    await unlink(path).catch(() => {});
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

/** Aplica las operaciones a una lista (más recientes primero, sin repetidos). */
function applyOps(base: readonly Entry[], ops: readonly Op[]): Entry[] {
  let out = [...base];
  for (const op of ops) {
    if (op.t === "clear") out = [];
    else if (op.t === "remove") out = out.filter((e) => !(e.kind === op.kind && e.text === op.text));
    else out = [op.e, ...out.filter((e) => keyOf(e) !== keyOf(op.e))];
  }
  return out.sort((a, b) => b.at - a.at).slice(0, CAPTURE_SEARCH_LIMITS.historyEntries);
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

  /** Lo guardado (última lectura + lo pendiente de este proceso) y lo efímero, aparte. */
  let persisted: Entry[] = await readFile(dir, log);
  let ephemeral: Entry[] = [];
  /** Operaciones de este proceso que aún no están en disco. */
  let pending: Op[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  /** Escribe lo pendiente sobre la última versión del archivo. Lanza si falla (lo pendiente se conserva). */
  const flushNow = (): Promise<void> => {
    if (timer) clearTimeout(timer);
    timer = null;
    const run = queue.then(async () => {
      if (pending.length === 0) return;
      // Lote fijo: lo que llegue mientras se escribe se queda para la siguiente vez (nunca se da por escrito).
      const ops = [...pending];
      const next = await withLock(dir, async () => {
        const latest = await readFile(dir, log, true);
        const out = applyOps(latest, ops);
        if (out.length === 0) await removeFile(dir);
        else await writeFile(dir, out);
        return out;
      });
      const written = new Set(ops);
      pending = pending.filter((op) => !written.has(op));
      persisted = applyOps(next, pending);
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

  /**
   * Con el disco fallando, lo pendiente no crece sin tope: se queda lo posterior al último «vaciar» y, de cada entrada,
   * solo su última operación (en su orden). Las operaciones conservadas son los mismos objetos (el lote en curso se
   * sigue reconociendo).
   */
  const compact = () => {
    if (pending.length <= CAPTURE_SEARCH_LIMITS.historyEntries * 2) return;
    const lastClear = pending.map((op) => op.t).lastIndexOf("clear");
    const tail = lastClear >= 0 ? pending.slice(lastClear) : pending;
    const lastOf = new Map<string, Op>();
    for (const op of tail) if (op.t !== "clear") lastOf.set(op.t === "add" ? keyOf(op.e) : keyOf(op), op);
    pending = tail.filter((op) => op.t === "clear" || lastOf.get(op.t === "add" ? keyOf(op.e) : keyOf(op)) === op);
  };

  const add = (kind: CaptureHistoryKind, text: string) => {
    const e: Entry = { id: randomBytes(8).toString("hex"), kind, text, at: now() };
    if (options.remember()) {
      pending.push({ t: "add", e });
      compact();
      persisted = applyOps(persisted, [{ t: "add", e }]);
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
    log(`[captura] no se pudo ${what} el historial (${errCode(e)})`);
    throw new CaptureHistoryError(CAPTURE_HISTORY_FAILED);
  };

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
          pending.push({ t: "remove", kind: target.kind, text: target.text });
          compact();
          persisted = applyOps(persisted, [{ t: "remove", kind: target.kind, text: target.text }]);
        }
      }
      // También sin objetivo: una eliminación anterior que falló se vuelve a intentar (nunca un «ok» sin escribir).
      if (pending.some((op) => op.t !== "add")) await flushNow().catch((e: unknown) => failed(e, "borrar del"));
      return list();
    },
    async clear() {
      ephemeral = [];
      persisted = [];
      pending = [{ t: "clear" }];
      await flushNow().catch((e: unknown) => failed(e, "borrar"));
    },
    async flush() {
      await flushNow().catch((e: unknown) => log(`[captura] no se pudo guardar el historial (${errCode(e)})`));
    },
  };
}
