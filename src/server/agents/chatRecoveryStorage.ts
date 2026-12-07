import { closeSync, constants, fstatSync, fsyncSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { open, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { RESERVED_KEYS } from "../../core/model/safe.ts";

/** Estado privado de chat, acotado y confirmado antes de lanzar efectos. Rutas solo de composición. */
export const MAX_CHAT_RECOVERY_BYTES = 32 * 1024 * 1024;
const generations = new Map<string, number>();
const unsupportedDirectorySync = (err: unknown) => process.platform === "win32" && ["EINVAL", "ENOTSUP", "EISDIR", "EPERM", "EBADF"].includes((err as NodeJS.ErrnoException).code ?? "");

/**
 * Claves que el estado privado nunca puede traer: `__proto__` (escrita con `obj[clave]` cambia el prototipo) y
 * `constructor` (sin ella no hay cadena `constructor.prototype` hacia `Object.prototype`). `prototype` sí entra: es una
 * propiedad válida de los nodos (enlaces de prototipo, `NodeProps.prototype`) y los puntos de control guardan nodos;
 * rechazarla impedía arrancar el servidor con cualquier punto de control de un nodo con enlaces. Como dato propio de un
 * objeto normal no toca ningún prototipo.
 */
export const RECOVERY_REJECTED_KEYS: ReadonlySet<string> = new Set([...RESERVED_KEYS].filter((key) => key !== "prototype"));

export function readRecoveryFile(file: string, maxBytes = MAX_CHAT_RECOVERY_BYTES): unknown {
  let fd: number;
  try { fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW); }
  catch (err) { if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw err; }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error(`El estado privado debe ser un archivo regular: ${file}`);
    if (stat.size > maxBytes) throw new Error(`El estado guardado supera ${maxBytes / 1024 / 1024} MiB: ${file}. Conserva el archivo para recuperarlo; no se ha recortado ni sobrescrito.`);
    const bytes = readFileSync(fd);
    if (bytes.length > maxBytes) throw new Error(`El estado guardado creció durante la lectura: ${file}`);
    return JSON.parse(bytes.toString("utf8"), (key, value: unknown) => {
      if (RECOVERY_REJECTED_KEYS.has(key)) throw new Error("Estado privado de chat inválido");
      return value;
    });
  } finally { closeSync(fd); }
}

function bodyOf(value: unknown, maxBytes: number): string {
  const body = JSON.stringify(value);
  if (Buffer.byteLength(body) > maxBytes) throw new Error(`El estado privado del chat supera ${maxBytes / 1024 / 1024} MiB`);
  return body;
}

function syncDirectory(file: string): void {
  try {
    const dir = openSync(dirname(file), "r");
    try { fsyncSync(dir); } finally { closeSync(dir); }
  } catch (err) { if (!unsupportedDirectorySync(err)) throw err; }
}

export function writeRecoveryFile(file: string, value: unknown, maxBytes = MAX_CHAT_RECOVERY_BYTES): void {
  const body = bodyOf(value, maxBytes);
  const tmp = `${file}.${randomUUID()}.tmp`;
  const fd = openSync(tmp, "wx", 0o600);
  try { writeFileSync(fd, body); fsyncSync(fd); }
  catch (err) { try { unlinkSync(tmp); } catch { /* No oculta el error original. */ } throw err; }
  finally { closeSync(fd); }
  try {
    renameSync(tmp, file);
    generations.set(file, (generations.get(file) ?? 0) + 1);
    syncDirectory(file);
  } finally { try { unlinkSync(tmp); } catch { /* El rename ya lo consumió. */ } }
}

/** Guardado periódico: la E/S pesada no bloquea el stream. Una intención más nueva gana al snapshot viejo. */
export async function writeRecoveryFileAsync(file: string, value: unknown, maxBytes = MAX_CHAT_RECOVERY_BYTES): Promise<void> {
  const body = bodyOf(value, maxBytes);
  const generation = generations.get(file) ?? 0;
  const tmp = `${file}.${randomUUID()}.tmp`;
  const handle = await open(tmp, "wx", 0o600);
  try {
    try { await handle.writeFile(body); await handle.sync(); } finally { await handle.close(); }
    // Comparación y rename sin await: ninguna intención síncrona se intercala entre ambos.
    if ((generations.get(file) ?? 0) !== generation) return;
    renameSync(tmp, file);
    generations.set(file, generation + 1);
    try {
      const directory = await open(dirname(file), "r");
      try { await directory.sync(); } finally { await directory.close(); }
    } catch (err) { if (!unsupportedDirectorySync(err)) throw err; }
  } finally { await unlink(tmp).catch(() => undefined); }
}
