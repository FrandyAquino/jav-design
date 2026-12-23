import { constants } from "node:fs";
import { lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { CAPTURE_SEARCH_LIMITS, type CaptureHistoryEntry } from "../../core/web/captureSearch.ts";

export const CAPTURE_HISTORY_FILE = "capture-history.json";
// Cota de JSON incluso si todos los caracteres se escapan como \uXXXX.
const MAX_BYTES = CAPTURE_SEARCH_LIMITS.historyEntries * (CAPTURE_SEARCH_LIMITS.visitChars * 6 + 128) + 128;
const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const NONBLOCK = constants.O_NONBLOCK ?? 0;
const WINDOWS = process.platform === "win32";

const errorCode = (error: unknown) => (error as NodeJS.ErrnoException)?.code;

function absent(error: unknown): null {
  if (errorCode(error) === "ENOENT") return null;
  throw error;
}

async function unlinkIfPresent(path: string): Promise<void> {
  await unlink(path).catch(absent);
}

async function privateDirectory(dir: string): Promise<boolean> {
  const info = await lstat(dir).catch(absent);
  if (!info) return false;
  if (!info.isDirectory() || (!WINDOWS && (info.mode & 0o077) !== 0)) {
    throw new Error("La carpeta del historial no es privada.");
  }
  return true;
}

async function syncDirectory(dir: string): Promise<void> {
  if (WINDOWS) return;
  const handle = await open(dir, constants.O_RDONLY | constants.O_DIRECTORY | NOFOLLOW);
  try {
    await handle.sync().catch((error: unknown) => {
      if (errorCode(error) !== "EINVAL" && errorCode(error) !== "ENOTSUP") throw error;
    });
  } finally {
    await handle.close();
  }
}

/** Carpeta privada dedicada bajo un userData de confianza. Todas las escrituras las serializa el historial. */
export function captureHistoryFile(dir: string) {
  const path = join(dir, CAPTURE_HISTORY_FILE);
  // El candado nativo permite un único temporal conocido. Un cierre abrupto no lo convierte en historial y
  // un borrado explícito lo elimina junto al archivo principal.
  const tmp = `${path}.tmp`;

  return {
    async load(): Promise<{ entries: unknown[]; restore: boolean } | null> {
      try {
        if (!await privateDirectory(dir)) return null;
        const before = await lstat(path, { bigint: true });
        if (!before.isFile() || before.nlink !== 1n || before.size > MAX_BYTES) return null;
        if (!WINDOWS && (before.mode & 0o077n) !== 0n) return null;
        const handle = await open(path, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
        try {
          const info = await handle.stat({ bigint: true });
          if (!info.isFile() || info.dev !== before.dev || info.ino !== before.ino || info.nlink !== 1n) return null;
          if (info.size > MAX_BYTES || (!WINDOWS && (info.mode & 0o077n) !== 0n)) return null;
          const data = Buffer.alloc(MAX_BYTES + 1);
          let size = 0;
          while (size < data.length) {
            const { bytesRead } = await handle.read(data, size, data.length - size, size);
            if (!bytesRead) break;
            size += bytesRead;
          }
          if (size > MAX_BYTES) return null;
          const body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(0, size)));
          return body?.v === 1 && Array.isArray(body.entries) ? { entries: body.entries, restore: body.restore === true } : null;
        } finally {
          await handle.close();
        }
      } catch {
        return null;
      }
    },
    async save(entries: readonly CaptureHistoryEntry[], restore: boolean): Promise<void> {
      if (!await privateDirectory(dir)) {
        if (!entries.length) return;
        await mkdir(dir, { mode: 0o700 });
      }
      await unlinkIfPresent(tmp);
      if (!entries.length) {
        await unlinkIfPresent(path);
        await syncDirectory(dir);
        return;
      }
      const handle = await open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW, 0o600);
      try {
        try {
          if (!WINDOWS) await handle.chmod(0o600);
          await handle.writeFile(`${JSON.stringify({ v: 1, entries, restore })}\n`, "utf8");
          await handle.sync();
        } finally {
          await handle.close();
        }
        await rename(tmp, path);
        await syncDirectory(dir);
      } finally {
        await unlinkIfPresent(tmp);
      }
    },
  };
}
