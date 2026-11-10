import { constants as fsConstants, closeSync, fstatSync, openSync, readSync } from "node:fs";
import { open } from "node:fs/promises";

/**
 * Lectura acotada de archivos de la carpeta de documentos y de la privada: sin seguir enlaces simbólicos, sin
 * bloquearse en un FIFO y con tope incluso si el archivo crece mientras se lee.
 */

/** En Windows no existe: allí no hay enlaces simbólicos que esquivar con esta bandera. */
const NOFOLLOW = fsConstants.O_NOFOLLOW ?? 0;

/** Lee un archivo regular sin seguir enlaces y con tope; `null` si no existe, no es regular o pasa del tope. */
export async function readCapped(file: string, max: number): Promise<Buffer | null> {
  let handle;
  try {
    handle = await open(file, fsConstants.O_RDONLY | NOFOLLOW | fsConstants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > max) return null;
    const chunks: Buffer[] = [];
    let total = 0;
    while (true) {
      const buffer = Buffer.alloc(Math.min(64 * 1024, max - total + 1));
      const { bytesRead } = await handle.read(buffer);
      if (!bytesRead) break;
      total += bytesRead;
      if (total > max) return null;
      chunks.push(buffer.subarray(0, bytesRead));
    }
    return Buffer.concat(chunks, total);
  } finally {
    await handle.close();
  }
}

export function readCappedSync(file: string, max: number): Buffer | null {
  let fd: number;
  try {
    fd = openSync(file, fsConstants.O_RDONLY | NOFOLLOW | fsConstants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > max) return null;
    const out = Buffer.alloc(stat.size);
    let total = 0;
    while (total < out.length) {
      const n = readSync(fd, out, total, out.length - total, null);
      if (!n) break;
      total += n;
    }
    return out.subarray(0, total);
  } finally {
    closeSync(fd);
  }
}

