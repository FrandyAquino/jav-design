/**
 * Permisos del navegador en la app de escritorio (decisión pura, sin Electron, probada en tests/desktop).
 *
 * Solo se concede lo que el editor usa, y solo a su origen exacto (`http://127.0.0.1:<puerto>`):
 * - `clipboard-sanitized-write`: copiar variables e ids.
 * - `notifications`: avisar al terminar un agente (spec 020 · D3, Notification API sin preload ni IPC).
 * Todo lo demás (cámara, micro, geolocalización, portapapeles de lectura, abrir enlaces externos…) se deniega.
 */

const GRANTED: ReadonlySet<string> = new Set(["clipboard-sanitized-write", "notifications"]);

/** Origen normalizado de una URL u origen (`http://h:p` o `http://h:p/`); `null` si no es http(s) válido. */
export function originOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * `setPermissionRequestHandler`: la página de la ventana y el marco que pide (puede ser un subframe)
 * deben ser del editor. `requestingUrl` ausente → se usa la de la página.
 */
export function allowPermissionRequest(permission: string, editorOrigin: string, pageUrl: string, requestingUrl?: string): boolean {
  if (!GRANTED.has(permission)) return false;
  return originOf(pageUrl) === editorOrigin && originOf(requestingUrl || pageUrl) === editorOrigin;
}

/** `setPermissionCheckHandler`: el webContents puede ser `null` (p. ej. en `notifications`), se decide por el origen. */
export function allowPermissionCheck(permission: string, editorOrigin: string, requestingOrigin: string): boolean {
  return GRANTED.has(permission) && originOf(requestingOrigin) === editorOrigin;
}
