/**
 * Decisiones de plataforma de la app de escritorio (puras, sin Electron; probadas en tests/desktop).
 *
 * macOS entrega los `.jav` por `open-file`; Windows y Linux, en los argumentos del proceso: en el primer arranque en
 * `process.argv` y, con la app abierta, en `second-instance` (mejor por `additionalData`, que llega sin reordenar
 * ni argumentos añadidos por Chromium). Linux (`Exec=… %U`) puede pasar URLs `file://`.
 */
import { fileURLToPath } from "node:url";
import { posix, win32 } from "node:path";

type Platform = NodeJS.Platform;

/** `appId` de producción (`desktop/channel.ts`); el UTI de los `.jav` lo declara producción con este prefijo. */
export const APP_ID = "studio.jav.design";
/** Tipo MIME de los `.jav` en Linux (shared-mime-info lo registra el .deb/.rpm). */
export const JAV_MIME = "application/x-jav-design";
/** Archivos por gesto (abrir varios a la vez). */
export const MAX_OPEN_FILES = 20;
const MAX_PATH_CHARS = 4096;

const pathOf = (platform: Platform) => (platform === "win32" ? win32 : posix);

/** `.jav` sin distinguir mayúsculas (Windows y macOS no las distinguen; un `A.JAV` es un documento). */
export const hasJavExt = (path: string) => /\.jav$/i.test(path);

/** Ruta local absoluta de un argumento (ruta o `file://`), o `null` si no es un `.jav` utilizable. */
export function javPathFromArg(arg: string, cwd: string, platform: Platform): string | null {
  if (typeof arg !== "string" || !arg || arg.length > MAX_PATH_CHARS || arg.includes("\0")) return null;
  // Interruptores de Electron/Chromium (`--original-process-start-time`, `--allow-file-access-from-files`…).
  if (arg.startsWith("-")) return null;
  const p = pathOf(platform);
  let path = arg;
  if (/^file:/i.test(arg)) {
    try {
      const url = new URL(arg);
      // Solo archivos locales: `file://servidor/…` sería una ruta de red.
      if (url.host && url.host !== "localhost") return null;
      path = fileURLToPath(url, { windows: platform === "win32" });
    } catch {
      return null;
    }
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(arg)) {
    return null; // http://, jav:// u otros esquemas.
  }
  if (!hasJavExt(path)) return null;
  // UNC (`\\servidor\…`) no: abrir un documento no debe salir a la red.
  if (platform === "win32" && /^[\\/]{2}/.test(path)) return null;
  const abs = p.isAbsolute(path) ? p.normalize(path) : p.resolve(cwd, path);
  return p.isAbsolute(abs) ? abs : null;
}

/** `.jav` de una línea de órdenes; `argv[0]` es el ejecutable (y en desarrollo `argv[1]` la carpeta de la app). */
export function javPathsFromArgv(argv: readonly string[], cwd: string, platform: Platform): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const arg of argv.slice(1)) {
    const path = javPathFromArg(arg, cwd, platform);
    if (!path) continue;
    const key = platform === "win32" || platform === "darwin" ? path.toLowerCase() : path;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(path);
    if (out.length >= MAX_OPEN_FILES) break;
  }
  return out;
}

/** Lo que una segunda instancia manda a la primera (`requestSingleInstanceLock(additionalData)`). */
export interface SecondInstanceData {
  files: string[];
}

export function secondInstanceData(argv: readonly string[], cwd: string, platform: Platform): SecondInstanceData {
  return { files: javPathsFromArgv(argv, cwd, platform) };
}

/**
 * Archivos recibidos en `second-instance`: `additionalData` validado (rutas absolutas `.jav`) y, si no trae nada
 * (instancia de otra versión), los argumentos resueltos contra la carpeta de trabajo de la segunda instancia.
 */
export function filesFromSecondInstance(argv: readonly string[], cwd: string, data: unknown, platform: Platform): string[] {
  const raw = (data as { files?: unknown } | null | undefined)?.files;
  if (Array.isArray(raw)) {
    const p = pathOf(platform);
    const files = raw.filter((f): f is string => typeof f === "string" && p.isAbsolute(f) && javPathFromArg(f, cwd, platform) === f);
    return files.slice(0, MAX_OPEN_FILES);
  }
  return javPathsFromArgv(argv, cwd, platform);
}

// ── PATH de los agentes ──────────────────────────────────────────────

/**
 * ¿Pedir el PATH a la shell de login? Solo en la app empaquetada de macOS y Linux: desde el Finder o un lanzador de
 * escritorio no se hereda el de la terminal (sin él no se encuentran claude ni codex). Windows guarda el PATH del
 * usuario en el registro y las apps lo heredan.
 */
export const wantsShellPath = (platform: Platform, packaged: boolean) => packaged && (platform === "darwin" || platform === "linux");

/** Shells cuya `-ilc` con `printf … "$PATH"` da el PATH separado por `:` (fish y otras no: se ignoran). */
export function posixShell(shell: string | undefined, platform: Platform): string {
  const fallback = platform === "darwin" ? "/bin/zsh" : "/bin/sh";
  if (!shell || !posix.isAbsolute(shell)) return fallback;
  return /\/(?:zsh|bash|sh|dash|ksh)$/.test(shell) ? shell : fallback;
}

/** Une el PATH de la shell, el actual y las carpetas habituales, sin repetir y solo rutas absolutas. */
export function mergeSearchPath(platform: Platform, shellPath: string, current: string, home: string): string {
  const p = pathOf(platform);
  const extra = platform === "darwin" ? ["/opt/homebrew/bin", "/usr/local/bin"] : platform === "linux" ? [p.join(home, ".local/bin"), "/usr/local/bin"] : [];
  const parts = new Set<string>();
  for (const dir of [...shellPath.split(p.delimiter), ...current.split(p.delimiter), ...extra]) {
    if (dir && p.isAbsolute(dir)) parts.add(dir);
  }
  return [...parts].join(p.delimiter);
}

// ── Carpetas ─────────────────────────────────────────────────────────

/**
 * Carpeta de documentos: `JAV_DOCS_DIR`; en desarrollo, la del repo; en la app, «Jav Design» dentro de la carpeta
 * Documentos **del sistema** (`app.getPath("documents")`: redirigida a OneDrive en Windows, XDG en Linux).
 */
export function documentsDir(opts: { env?: string; dev: boolean; repo: string; documents: string; platform: Platform; folder?: string }): string {
  const p = pathOf(opts.platform);
  if (opts.env) return opts.env;
  // Cada canal tiene su carpeta (`desktop/channel.ts`); sin indicarla, la de producción.
  return opts.dev ? p.join(opts.repo, "documents") : p.join(opts.documents, opts.folder ?? "Jav Design");
}

/** Texto del menú para mostrar la carpeta de documentos en el gestor de archivos del sistema. */
export function revealFolderLabel(platform: Platform): string {
  if (platform === "darwin") return "Mostrar documentos en el Finder";
  if (platform === "win32") return "Mostrar documentos en el Explorador";
  return "Abrir la carpeta de documentos";
}
