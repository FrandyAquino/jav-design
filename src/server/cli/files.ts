// Entrada y salidas de `jav` (Sprint 7 · R4). La entrada se lee una sola vez por su descriptor (sin carrera entre
// comprobar y leer) y nunca se escribe. Las salidas se escriben en un temporal del mismo directorio, con `fsync`, y
// se publican con un enlace duro exclusivo (sin `--force`: falla si el nombre ya existe, sin ventana de carrera) o
// con `rename` (con `--force`). Nunca se escribe a través de un enlace simbólico ni sobre la entrada, aunque se
// llegue a ella por otra ruta, un enlace duro o un enlace simbólico del directorio.
import { createHash, randomBytes } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { copyFile, link, lstat, open, realpath, rename, stat, unlink } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { CliError } from "./errors.ts";

/** Tope de la entrada: el RPC acepta cuerpos de 20 MB y el JSON escapado ocupa más que el archivo. */
export const MAX_INPUT_BYTES = 16 * 1024 * 1024;
/** Tope de `--prompt-file` (mismo que el chat). */
export const MAX_PROMPT_FILE_BYTES = 2 * 1024 * 1024;

export interface FileIdentity {
  dev: number;
  ino: number;
}

export interface InputFile {
  /** Ruta absoluta pedida. */
  path: string;
  /** Ruta real (enlaces resueltos). */
  real: string;
  identity: FileIdentity;
  bytes: Buffer;
  sha256: string;
}

export const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

const sameFile = (a: FileIdentity, b: Pick<Stats, "dev" | "ino">) => a.dev === b.dev && a.ino === b.ino && a.ino !== 0;

const code = (e: unknown) => (e as NodeJS.ErrnoException)?.code;

/** Lee un archivo regular acotado por su descriptor: `fstat` y lectura sobre el mismo objeto abierto. */
async function readBounded(path: string, max: number, kind: "input" | "usage", label: string): Promise<{ bytes: Buffer; st: Stats }> {
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  } catch (e) {
    const c = code(e);
    throw new CliError(kind, c === "ENOENT" ? `${label}: no existe` : c === "EACCES" || c === "EPERM" ? `${label}: sin permiso de lectura` : c === "EISDIR" ? `${label}: es una carpeta` : `${label}: no se pudo abrir (${c ?? "error"})`);
  }
  try {
    const st = await handle.stat();
    if (!st.isFile()) throw new CliError(kind, `${label}: no es un archivo regular`);
    if (st.size > max) throw new CliError(kind, `${label}: pesa ${st.size} bytes; el máximo es ${max}`);
    // Se lee hasta max + 1: un archivo que crece mientras se lee no pasa el tope.
    const buf = Buffer.alloc(Math.min(max, st.size) + 1);
    let length = 0;
    while (length < buf.length) {
      const { bytesRead } = await handle.read(buf, length, buf.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > max || length > st.size) throw new CliError(kind, `${label}: cambió mientras se leía o pasa del tope`);
    return { bytes: buf.subarray(0, length), st };
  } finally {
    await handle.close().catch(() => {});
  }
}

export async function readInput(path: string, max = MAX_INPUT_BYTES): Promise<InputFile> {
  const abs = resolve(path);
  const { bytes, st } = await readBounded(abs, max, "input", "entrada");
  if (!bytes.length) throw new CliError("input", "entrada: el archivo está vacío");
  let real: string;
  try {
    real = await realpath(abs);
  } catch {
    throw new CliError("input", "entrada: no se pudo resolver la ruta");
  }
  return { path: abs, real, identity: { dev: st.dev, ino: st.ino }, bytes, sha256: sha256(bytes) };
}

export async function readPromptFile(path: string): Promise<string> {
  const { bytes } = await readBounded(resolve(path), MAX_PROMPT_FILE_BYTES, "usage", "--prompt-file");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new CliError("usage", "--prompt-file: no es UTF-8 válido");
  }
  if (!text.trim()) throw new CliError("usage", "--prompt-file: el encargo está vacío");
  return text;
}

/** Hash de la entrada en disco ahora (para comprobar que nadie la tocó). `null` si ya no se puede leer. */
export async function currentHash(path: string): Promise<string | null> {
  try {
    const { bytes } = await readBounded(path, MAX_INPUT_BYTES, "input", "entrada");
    return sha256(bytes);
  } catch {
    return null;
  }
}

export interface OutputTarget {
  /** Ruta absoluta pedida. */
  path: string;
  /** Directorio real donde se escribe (enlaces del directorio resueltos). */
  dir: string;
  /** Ruta definitiva = `dir` + nombre. */
  final: string;
  existed: boolean;
}

/**
 * Comprueba una salida antes de trabajar (falla pronto, sin gastar un turno de agente) y otra vez justo antes de
 * publicarla: no es la entrada (misma ruta real o mismo inodo), no es un enlace simbólico, su carpeta existe y,
 * sin `force`, no existe todavía.
 */
export async function checkOutput(path: string, input: InputFile, force: boolean, label: string): Promise<OutputTarget> {
  const abs = resolve(path);
  const name = basename(abs);
  if (!name || name === "." || name === "..") throw new CliError("output", `${label}: ruta no válida`);
  let dir: string;
  try {
    dir = await realpath(dirname(abs));
    if (!(await stat(dir)).isDirectory()) throw new Error("no es carpeta");
  } catch {
    throw new CliError("output", `${label}: la carpeta de destino no existe`);
  }
  const final = join(dir, name);
  if (abs === input.path || final === input.real || final === input.path) throw new CliError("output", `${label}: es el mismo archivo que la entrada; la entrada nunca se modifica`);
  let existing: Stats | null = null;
  try {
    existing = await lstat(final);
  } catch (e) {
    if (code(e) !== "ENOENT") throw new CliError("output", `${label}: no se pudo comprobar (${code(e) ?? "error"})`);
  }
  if (existing) {
    if (existing.isSymbolicLink()) throw new CliError("output", `${label}: es un enlace simbólico; no se escribe a través de enlaces`);
    if (sameFile(input.identity, existing)) throw new CliError("output", `${label}: es la entrada (enlace duro); la entrada nunca se modifica`);
    if (!existing.isFile()) throw new CliError("output", `${label}: ya existe y no es un archivo regular`);
    if (!force) throw new CliError("output", `${label}: ya existe; usa --force para reemplazarlo`);
  }
  return { path: abs, dir, final, existed: !!existing };
}

/** Comprueba que dos salidas no apunten al mismo archivo (también por mayúsculas en sistemas que no las distinguen). */
export function assertDistinct(a: OutputTarget, b: OutputTarget): void {
  if (a.final === b.final || a.final.toLowerCase() === b.final.toLowerCase()) throw new CliError("usage", "-o y --image no pueden ser el mismo archivo");
}

export interface WrittenFile {
  path: string;
  bytes: number;
  sha256: string;
}

/**
 * Publica `bytes` en `target` de forma atómica. El temporal (`.<nombre>.<aleatorio>.jav-tmp`, `wx`, 0644) se borra
 * siempre. Sin `force`: enlace duro exclusivo (EEXIST si alguien creó el nombre entretanto); en sistemas sin enlaces
 * duros, copia exclusiva. Con `force`: `rename` sobre el nombre, que nunca escribe dentro del inodo anterior.
 */
export async function writeAtomic(target: OutputTarget, bytes: Uint8Array, input: InputFile, force: boolean, label: string): Promise<WrittenFile> {
  // Segunda comprobación, justo antes de publicar (el estado pudo cambiar mientras trabajaba el agente).
  const again = await checkOutput(target.path, input, force, label);
  if (again.final !== target.final) throw new CliError("output", `${label}: la carpeta de destino cambió durante la ejecución`);
  const tmp = join(target.dir, `.${basename(target.final)}.${randomBytes(6).toString("hex")}.jav-tmp`);
  let handle;
  try {
    handle = await open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o644);
  } catch (e) {
    throw new CliError("output", `${label}: no se pudo crear el temporal (${code(e) ?? "error"})`);
  }
  try {
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (!force) {
      try {
        await link(tmp, target.final);
      } catch (e) {
        if (code(e) === "EEXIST") throw new CliError("output", `${label}: apareció mientras se trabajaba; usa --force para reemplazarlo`);
        if (code(e) !== "EPERM" && code(e) !== "ENOTSUP" && code(e) !== "EXDEV" && code(e) !== "ENOSYS") throw e;
        // Sin enlaces duros (FAT, algunos montajes): copia exclusiva, también falla si el nombre existe.
        await copyFile(tmp, target.final, constants.COPYFILE_EXCL);
      }
    } else {
      // Con --force el último vistazo va pegado al rename: ni enlace simbólico ni la entrada.
      try {
        const st = await lstat(target.final);
        if (st.isSymbolicLink() || sameFile(input.identity, st)) throw new CliError("output", `${label}: pasó a ser un enlace o la entrada; no se reemplaza`);
      } catch (e) {
        if (e instanceof CliError) throw e;
      }
      await rename(tmp, target.final);
    }
  } catch (e) {
    if (e instanceof CliError) throw e;
    throw new CliError("output", `${label}: no se pudo escribir (${code(e) ?? (e instanceof Error ? e.message.slice(0, 120) : "error")})`);
  } finally {
    await unlink(tmp).catch(() => {});
  }
  return { path: target.final, bytes: bytes.length, sha256: sha256(bytes) };
}
