import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const KEYS = new Set(["UNSPLASH_ACCESS_KEY", "JAV_OPENAI_API_KEY", "JAV_OPENAI_IMAGE_MODEL", "JAV_IMAGE_LOCAL_URL", "JAV_IMAGE_LOCAL_STEPS"]);
const MAX_BYTES = 16 * 1024;

/** Configuración privada compartida por terminal y escritorio, sin exportar secretos a procesos hijos. */
export async function assetEnvironment(
  env: Record<string, string | undefined>,
  path = join(homedir(), ".jav-design", "private", "assets.env"),
): Promise<Record<string, string | undefined>> {
  const result = { ...env };
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_BYTES) return result;
    const bytes = Buffer.alloc(MAX_BYTES + 1);
    let length = 0;
    while (length < bytes.length) {
      const read = await handle.read(bytes, length, bytes.length - length);
      if (!read.bytesRead) break;
      length += read.bytesRead;
    }
    if (length > MAX_BYTES) return result;
    for (const line of bytes.subarray(0, length).toString("utf8").split(/\r?\n/)) {
      const match = /^\s*(?:export\s+)?([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (!match || !KEYS.has(match[1]!) || env[match[1]!] !== undefined) continue;
      let value = match[2]!;
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
      result[match[1]!] = value;
    }
  } catch {
    // Archivo opcional: nunca incluir contenido ni errores del sistema en los mensajes al editor.
  } finally {
    await handle?.close();
  }
  return result;
}
