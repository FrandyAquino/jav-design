/**
 * Permisos del navegador en la app de escritorio (decisión pura, sin Electron, probada en tests/desktop).
 *
 * Solo se concede lo que el editor usa, y solo a su origen exacto (`http://127.0.0.1:<puerto>`):
 * - `clipboard-sanitized-write`: copiar variables e ids.
 * - `notifications`: avisar al terminar un agente (spec 022 · D3, Notification API sin preload ni IPC).
 * - `fullscreen`: presentar (spec 029 y 036 · D2/S2). Además del editor, solo la ventana del público registrada:
 *   es `about:blank` y su origen no se puede comprobar por URL, así que el proceso principal la reconoce por su
 *   `webContents.id` y lo dice en `audience`. Nunca desde un snapshot (mismo origen, ruta `/s/…`).
 *   `automatic-fullscreen` (sin gesto) no se concede.
 * Todo lo demás (cámara, micro, geolocalización, portapapeles de lectura, abrir enlaces externos…) se deniega.
 */
import { classifyUrl } from "./navigation.ts";

const GRANTED: ReadonlySet<string> = new Set(["clipboard-sanitized-write", "notifications", "fullscreen"]);
/** Lo único que puede pedir la ventana del público. */
const AUDIENCE_GRANTED: ReadonlySet<string> = new Set(["fullscreen"]);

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

/** Página del editor: origen exacto y fuera de `/s/…` (un snapshot comparte origen pero no es el editor). */
const isEditorPage = (url: string | undefined, editorOrigin: string) => !!url && classifyUrl(url, editorOrigin).kind === "editor";

/** La ventana del público no navega: su página sigue siendo el documento en blanco inicial. */
const isBlank = (url: string | undefined) => !url || url === "about:blank";

/**
 * `setPermissionRequestHandler`: la página de la ventana y el marco que pide (puede ser un subframe)
 * deben ser del editor. `requestingUrl` ausente → se usa la de la página. `audience`: el `webContents` que pide es
 * la ventana del público registrada (lo decide el proceso principal por id).
 */
export function allowPermissionRequest(
  permission: string,
  editorOrigin: string,
  pageUrl: string,
  requestingUrl?: string,
  audience = false,
): boolean {
  if (audience) {
    return AUDIENCE_GRANTED.has(permission) && isBlank(pageUrl) && (isBlank(requestingUrl) || originOf(requestingUrl) === editorOrigin);
  }
  if (!GRANTED.has(permission)) return false;
  return isEditorPage(pageUrl, editorOrigin) && isEditorPage(requestingUrl || pageUrl, editorOrigin);
}

export interface PermissionCheckContext {
  /** URL de la página del `webContents` que comprueba (Electron puede no darlo: `null`). */
  pageUrl?: string;
  /** Es la ventana del público registrada. */
  audience?: boolean;
}

/**
 * `setPermissionCheckHandler`: el webContents puede ser `null` (p. ej. en `notifications`), se decide por el origen.
 * `fullscreen` exige además saber quién comprueba: el editor fuera de un snapshot o la ventana del público.
 */
export function allowPermissionCheck(permission: string, editorOrigin: string, requestingOrigin: string, context: PermissionCheckContext = {}): boolean {
  if (!GRANTED.has(permission) || originOf(requestingOrigin) !== editorOrigin) return false;
  if (context.audience) return AUDIENCE_GRANTED.has(permission) && isBlank(context.pageUrl);
  if (permission === "fullscreen") return isEditorPage(context.pageUrl, editorOrigin);
  return true;
}
