/**
 * Sprint 7 · extensión IDE: qué ancestros pueden enmarcar el editor de una sesión IDE.
 *
 * Por defecto (servidor normal, escritorio, `npm start`) la lista está vacía y el CSP sigue con
 * `frame-ancestors 'none'`. Solo el servidor de una sesión de la extensión recibe, por su canal IPC privado,
 * los orígenes **exactos** que su propio webview informó (`location.origin` y `location.ancestorOrigins`), y solo
 * si tienen la forma de un webview o del workbench del host. Nada de esquemas sueltos ni comodines.
 *
 * Puro (sin Node): lo comparten el servidor y la extensión.
 */

/** Origen del documento de un webview (`vscode-webview://<id>`): id opaco del host, minúsculas y dígitos. */
const WEBVIEW_ORIGIN = /^vscode-webview:\/\/[a-z0-9]{1,64}$/;
/** Origen del workbench de escritorio (VS Code, Insiders, Cursor): fijo. */
const WORKBENCH_ORIGIN = "vscode-file://vscode-app";

/** Tope de ancestros por sesión: unas pocas vistas del mismo documento. */
export const MAX_FRAME_ANCESTORS = 16;

export function isWebviewOrigin(value: unknown): value is string {
  return typeof value === "string" && WEBVIEW_ORIGIN.test(value);
}

/** ¿Puede ser un ancestro del editor enmarcado? Solo un webview o el workbench del host. */
export function isFrameAncestor(value: unknown): value is string {
  return value === WORKBENCH_ORIGIN || isWebviewOrigin(value);
}

/**
 * Valida la lista que llega del webview: el origen propio debe ser de webview y cada ancestro, de webview o del
 * workbench. Devuelve `null` si algo no cuadra (no se arregla ni se filtra a medias).
 */
export function frameOriginsOf(origin: unknown, ancestors: unknown): string[] | null {
  if (!isWebviewOrigin(origin)) return null;
  if (!Array.isArray(ancestors) || ancestors.length > 8) return null;
  if (!ancestors.every(isFrameAncestor)) return null;
  // El workbench o el host del webview siempre son ancestros: una lista vacía delata otro contexto.
  if (ancestors.length === 0) return null;
  return [...new Set([origin, ...ancestors])];
}

/** Valor de la directiva `frame-ancestors` (sin el nombre): `'none'` salvo una lista válida. */
export function frameAncestorsDirective(list: readonly string[] | undefined): string {
  const valid = (list ?? []).filter(isFrameAncestor).slice(0, MAX_FRAME_ANCESTORS);
  return valid.length ? [...new Set(valid)].join(" ") : "'none'";
}
