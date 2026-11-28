import { delimiter, isAbsolute } from "node:path";

/**
 * Fase 5 · mensajes del proceso principal de Electron al servidor por el canal IPC de `spawn`. Solo los envía el
 * padre (nadie más puede escribir en ese canal); aun así se validan antes de tocar el entorno.
 */

/** Tope del PATH recibido: holgado para cualquier PATH real, pequeño frente a un mensaje accidental. */
export const MAX_SHELL_PATH = 32 * 1024;

/**
 * `{ type: "jav:path", path }` → el PATH (texto de una línea, sin NUL y con tope) con solo entradas absolutas: una
 * vacía o relativa pondría la carpeta actual del servidor en la búsqueda de `claude`, `codex` y `npm`. Cualquier
 * otra cosa, o ninguna entrada absoluta → `null`.
 */
export function shellPathMessage(message: unknown): string | null {
  if (!message || typeof message !== "object") return null;
  const { type, path } = message as { type?: unknown; path?: unknown };
  if (type !== "jav:path" || typeof path !== "string") return null;
  if (!path || path.length > MAX_SHELL_PATH || /[\0\r\n]/.test(path)) return null;
  const entries = path.split(delimiter).filter((entry) => entry !== "" && isAbsolute(entry));
  return entries.length ? entries.join(delimiter) : null;
}
