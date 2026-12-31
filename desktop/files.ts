/**
 * Leer un `.jav` que el sistema entrega a la app (doble clic, arrastrar, «Abrir…», argumentos).
 *
 * Antes de leer: extensión `.jav`, archivo regular (ni enlace, ni carpeta, ni dispositivo, ni FIFO) y ≤ 20 MB.
 * `O_NOFOLLOW`/`O_NONBLOCK` no existen en Windows (valen 0 allí), así que la barrera común a las tres plataformas es
 * `lstat` antes de abrir + misma identidad (`dev`/`ino`) y archivo regular en el `fstat` del descriptor abierto: si
 * alguien cambia el archivo por un enlace entre medias, no se lee. En Windows `ino` es el FileId de NTFS.
 */
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { DOCUMENT_FILE_ID_RE } from "../src/core/model/documentName.ts";
import { hasJavExt } from "./platform.ts";

export const MAX_IMPORT = 20 * 1024 * 1024;

/** Solo el servidor propio conoce esta carpeta. Una copia externa con el mismo nombre sigue siendo una importación. */
export async function localDocumentId(path: string, docsDir: string): Promise<string | null> {
  if (!hasJavExt(path)) return null;
  const name = basename(path);
  const id = name.slice(0, -4).toLowerCase();
  if (!DOCUMENT_FILE_ID_RE.test(id)) return null;
  const [folder, root] = await Promise.all([realpath(dirname(path)), realpath(docsDir)]);
  if (folder !== root) return null;
  const file = await lstat(path, { bigint: true });
  if (!file.isFile()) throw new Error("no es un archivo .jav");
  // En un volumen sensible a mayúsculas, Demo.JAV y demo.jav pueden ser dos archivos distintos.
  if (name !== id + ".jav") {
    const canonical = await lstat(join(root, id + ".jav"), { bigint: true }).catch(() => null);
    if (!canonical?.isFile() || file.dev !== canonical.dev || file.ino !== canonical.ino) return null;
  }
  return id;
}

export async function readJavFile(path: string): Promise<string> {
  if (!hasJavExt(path)) throw new Error("no es un archivo .jav");
  const before = await lstat(path, { bigint: true });
  if (before.isSymbolicLink() || !before.isFile()) throw new Error("no es un archivo .jav");
  if (before.size > BigInt(MAX_IMPORT)) throw new Error("el archivo es demasiado grande (máx. 20 MB)");
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const info = await file.stat({ bigint: true });
    if (!info.isFile() || info.dev !== before.dev || info.ino !== before.ino) throw new Error("el archivo cambió mientras se abría");
    if (info.size > BigInt(MAX_IMPORT)) throw new Error("el archivo es demasiado grande (máx. 20 MB)");
    // Lectura acotada aunque el archivo crezca después del `fstat`.
    const buf = Buffer.alloc(Number(info.size));
    let total = 0;
    while (total < buf.length) {
      const { bytesRead } = await file.read(buf, total, buf.length - total, total);
      if (bytesRead === 0) break;
      total += bytesRead;
    }
    return buf.subarray(0, total).toString("utf8");
  } finally {
    await file.close();
  }
}
