// Historial del navegador de captura (navegador integrado, spec 066): búsquedas y páginas visitadas, dato privado.
// `JAV_PRIVATE_DIR/capture-history.json` = `{v: 1, entries}` con el patrón de `captureSettings.ts`: lectura sin seguir
// enlaces y con tope, escritura en un temporal 0600 de la misma carpeta (0700) y `rename` atómico. Solo lo leen y
// cambian los mensajes `capture:*` del WS del editor: nunca el RPC, el MCP ni los agentes.
//
// «Recordar sesiones» apagado: lo nuevo vive solo en memoria (entradas efímeras) y nunca llega al disco, tampoco
// cuando la opción se vuelve a encender. Borrar sí escribe (solo quita).
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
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

type Entry = CaptureHistoryEntry & { ephemeral: boolean };

const errCode = (e: unknown) => (typeof (e as { code?: unknown })?.code === "string" ? (e as { code: string }).code : "desconocido");

async function readFile(path: string, log: (m: string) => void): Promise<CaptureHistoryEntry[]> {
  const max = CAPTURE_SEARCH_LIMITS.historyBytes;
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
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
    return r.v === 1 ? historyListOf(r.entries) : [];
  } catch (e) {
    if (errCode(e) !== "ENOENT") log(`[captura] historial ignorado (${e instanceof SyntaxError ? "JSON no válido" : errCode(e)})`);
    return [];
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function writeFile(dir: string, entries: readonly CaptureHistoryEntry[]): Promise<void> {
  const path = join(dir, CAPTURE_HISTORY_FILE);
  const tmp = join(dir, `.${CAPTURE_HISTORY_FILE}.${randomBytes(6).toString("hex")}.tmp`);
  let created = false;
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const st = await lstat(dir);
    if (!st.isDirectory() || st.isSymbolicLink()) throw Object.assign(new Error("carpeta"), { code: "ENOTDIR" });
    await chmod(dir, st.mode & 0o700);
    const handle = await open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    created = true;
    try {
      const clean = entries.map(({ id, kind, text, at }) => ({ id, kind, text, at }));
      await handle.writeFile(`${JSON.stringify({ v: 1, entries: clean })}\n`, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await chmod(tmp, 0o600);
    await rename(tmp, path);
    created = false;
  } finally {
    if (created) await unlink(tmp).catch(() => {});
  }
}

export async function createCaptureHistory(options: CaptureHistoryOptions): Promise<CaptureHistory> {
  const { dir } = options;
  const log = (m: string) => {
    try {
      (options.log ?? ((x: string) => console.warn(x)))(m);
    } catch {
      // El registro nunca para el historial.
    }
  };
  const now = options.now ?? Date.now;
  const delay = options.writeDelayMs ?? 1000;
  const path = join(dir, CAPTURE_HISTORY_FILE);

  // Más recientes primero.
  let entries: Entry[] = (await readFile(path, log)).sort((a, b) => b.at - a.at).map((e) => ({ ...e, ephemeral: false }));
  /** Lo guardado en disco difiere de la memoria (solo entradas no efímeras). */
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  const persisted = () => entries.filter((e) => !e.ephemeral);
  const write = (): Promise<void> => {
    const run = queue.then(async () => {
      dirty = false;
      await writeFile(dir, persisted());
    });
    queue = run.catch(() => {});
    return run;
  };
  const schedule = () => {
    dirty = true;
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      write().catch((e: unknown) => log(`[captura] no se pudo guardar el historial (${errCode(e)})`));
    }, delay);
    timer.unref?.();
  };

  const add = (kind: CaptureHistoryKind, text: string) => {
    const ephemeral = !options.remember();
    const at = now();
    // Una entrada guardada no se toca con «Recordar sesiones» apagado (ni su hora): la nueva va aparte y en memoria.
    const same = entries.findIndex((e) => e.kind === kind && e.text === text && e.ephemeral === ephemeral);
    if (same >= 0) entries.splice(same, 1);
    entries.unshift({ id: randomBytes(8).toString("hex"), kind, text, at, ephemeral });
    let dropped = false;
    if (entries.length > CAPTURE_SEARCH_LIMITS.historyEntries) {
      dropped = entries.slice(CAPTURE_SEARCH_LIMITS.historyEntries).some((e) => !e.ephemeral);
      entries = entries.slice(0, CAPTURE_SEARCH_LIMITS.historyEntries);
    }
    // Lo efímero nunca provoca una escritura con contenido nuevo: solo cuando cambia lo guardado.
    if (!ephemeral || dropped) schedule();
  };

  const list = (): CaptureHistoryEntry[] => {
    const seen = new Set<string>();
    const out: CaptureHistoryEntry[] = [];
    for (const { id, kind, text, at } of entries) {
      const key = `${kind}\0${text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ id, kind, text, at });
    }
    return out;
  };

  return {
    list,
    addVisit(rawUrl) {
      const visit = historyVisitOf(rawUrl);
      if (!visit || isSearchResultsPage(visit)) return;
      // La misma página que la última visita (recargar, cambios en la misma ruta): no se repite.
      const last = entries.find((e) => e.kind === "visit");
      if (last && last.text === visit && last === entries[0]) return;
      add("visit", visit);
    },
    addSearch(query) {
      const q = cleanQuery(query);
      if (q) add("search", q);
    },
    async remove(id) {
      const target = entries.find((e) => e.id === id);
      if (target) {
        const before = entries.length;
        entries = entries.filter((e) => !(e.kind === target.kind && e.text === target.text));
        if (entries.length !== before) {
          if (timer) clearTimeout(timer);
          timer = null;
          try {
            await write();
          } catch (e) {
            log(`[captura] no se pudo borrar del historial (${errCode(e)})`);
            throw new CaptureHistoryError(CAPTURE_HISTORY_FAILED);
          }
        }
      }
      return list();
    },
    async clear() {
      entries = [];
      if (timer) clearTimeout(timer);
      timer = null;
      dirty = false;
      const run = queue.then(() =>
        unlink(path).catch((e: unknown) => {
          if (errCode(e) !== "ENOENT") throw e;
        }),
      );
      queue = run.catch(() => {});
      try {
        await run;
      } catch (e) {
        log(`[captura] no se pudo borrar el historial (${errCode(e)})`);
        throw new CaptureHistoryError(CAPTURE_HISTORY_FAILED);
      }
    },
    async flush() {
      if (timer) clearTimeout(timer);
      timer = null;
      if (dirty) await write().catch((e: unknown) => log(`[captura] no se pudo guardar el historial (${errCode(e)})`));
      else await queue;
    },
  };
}
