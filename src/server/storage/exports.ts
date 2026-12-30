import { constants } from "node:fs";
import { lstat, mkdir, open } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";

/**
 * Dónde pueden escribir las exportaciones del MCP.
 *
 * - Agentes lanzados desde el chat del editor (`JAV_EXPORT_SANDBOX=1`): solo dentro de
 *   ~/.jav-design/exports. Un documento con prompt injection no puede sacarlos de ahí.
 * - Agentes externos (tu Claude Code / Codex): ruta absoluta elegida, pero nunca dentro de
 *   carpetas o archivos ocultos (~/.ssh, ~/.zshrc…), con extensión fija y sin pisar archivos
 *   que no generó Jav Design salvo `overwrite: true`.
 */
export const EXPORT_ROOT = exportRootOf(process.env);

/**
 * `JAV_EXPORT_ROOT` (absoluta) la fija la app Nightly al lanzar su servidor y sus agentes: cada canal escribe en su
 * carpeta y nunca reemplaza un archivo generado por el otro. Sin ella, la de siempre.
 */
export function exportRootOf(env: NodeJS.ProcessEnv): string {
  const root = env.JAV_EXPORT_ROOT?.trim();
  return root && isAbsolute(root) && !root.includes("\0") ? root : join(homedir(), ".jav-design", "exports");
}

/** Marcas que llevan los archivos generados por Jav Design (se pueden reemplazar sin preguntar). */
export const GENERATED_MARKERS = ["Generado por Jav Design", "generado por Jav Design", 'content="Jav Design"'];

export class ExportPathError extends Error {}

export function sandboxed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.JAV_EXPORT_SANDBOX === "1";
}

/** Resuelve la carpeta o archivo de destino y comprueba que está permitido. */
export function exportTarget(raw: string, opts: { sandbox: boolean; root?: string }): string {
  const root = opts.root ?? EXPORT_ROOT;
  if (/\0/.test(raw)) throw new ExportPathError("ruta inválida");
  if (opts.sandbox) {
    // Dentro del sandbox cualquier ruta (absoluta o relativa) se interpreta relativa a la raíz.
    const target = resolve(root, raw.replace(/^[/\\]+/, "").replace(/^~[/\\]?/, ""));
    if (target !== root && !target.startsWith(root + sep)) {
      throw new ExportPathError(`los agentes del chat solo pueden exportar dentro de ${root}`);
    }
    return target;
  }
  if (!isAbsolute(raw)) throw new ExportPathError("la ruta debe ser absoluta");
  const target = resolve(raw);
  if (target.split(sep).some((part) => part.startsWith(".") && part.length > 1)) {
    throw new ExportPathError("no se exporta a carpetas o archivos ocultos (que empiezan por punto)");
  }
  return target;
}

/**
 * Escribe un archivo generado sin seguir enlaces simbólicos ni pisar archivos ajenos.
 * `content` binario (imágenes y PDF de `jav_export_image`) se escribe tal cual. Un binario no lleva
 * `GENERATED_MARKERS`, así que reemplazar un archivo binario existente exige `overwrite: true`.
 */
export async function writeGenerated(path: string, content: string | Uint8Array, opts: { allowedExt: string[]; overwrite?: boolean; sandboxRoot?: string }) {
  if (!opts.allowedExt.includes(extname(path).toLowerCase())) {
    throw new ExportPathError(`extensión no permitida (${extname(path) || "sin extensión"}); usa ${opts.allowedExt.join(", ")}`);
  }
  const dir = dirname(path);
  if (opts.sandboxRoot) {
    const root = resolve(opts.sandboxRoot);
    const parts = relative(root, dir).split(sep).filter(Boolean);
    if (parts.includes("..") || isAbsolute(relative(root, dir))) throw new ExportPathError("la exportación sale del sandbox");
    await mkdir(root, { recursive: true });
    let parent = root;
    // Validate each existing parent before creating its descendants. A symlink must never
    // turn a lexically safe agent path into a write outside the export directory.
    for (const part of parts) {
      parent = join(parent, part);
      await mkdir(parent).catch((err: NodeJS.ErrnoException) => { if (err.code !== "EEXIST") throw err; });
      const info = await lstat(parent);
      if (info.isSymbolicLink() || !info.isDirectory()) throw new ExportPathError("no se exporta a través de enlaces simbólicos en el sandbox");
    }
  } else {
    await mkdir(dir, { recursive: true });
  }
  const info = await lstat(path).catch((err: NodeJS.ErrnoException) => { if (err.code !== "ENOENT") throw err; return null; });
  if (info?.isSymbolicLink()) throw new ExportPathError(`${path} es un enlace simbólico; no se escribe a través de enlaces`);
  if (info && !info.isFile()) throw new ExportPathError(`${path} no es un archivo`);
  const file = await open(path, constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK | (info ? 0 : constants.O_CREAT | constants.O_EXCL));
  try {
    if (!(await file.stat()).isFile()) throw new ExportPathError(`${path} no es un archivo`);
    if (info && !opts.overwrite) {
      const buffer = Buffer.alloc(400);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
      const head = buffer.subarray(0, bytesRead).toString("utf8");
      if (!GENERATED_MARKERS.some((m) => head.includes(m))) {
        throw new ExportPathError(`${path} ya existe y no lo generó Jav Design; usa overwrite: true para reemplazarlo`);
      }
    }
    await file.truncate(0);
    await file.writeFile(content);
  } finally {
    await file.close();
  }
}

/**
 * En sandbox (agentes del chat) no se permiten imágenes remotas ni variables con URL: son el único
 * canal por el que un agente engañado podría sacar datos (el editor cargaría la URL).
 * Devuelve el primer valor remoto encontrado, o null.
 */
export function findRemoteUrl(value: unknown, key = ""): string | null {
  if (typeof value === "string") {
    return (key === "src" || key === "value") && /^\s*(?:[a-z][\w+.-]*:)?\/\//i.test(value) ? value : null;
  }
  if (Array.isArray(value)) {
    for (const v of value) {
      const hit = findRemoteUrl(v, key);
      if (hit) return hit;
    }
    return null;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      const hit = findRemoteUrl(v, k);
      if (hit) return hit;
    }
  }
  return null;
}

export function assertNoRemoteUrls(value: unknown) {
  const hit = findRemoteUrl(value);
  if (hit) {
    throw new ExportPathError(
      `los agentes del chat no pueden usar recursos remotos (${hit.slice(0, 60)}); usa colores, iconos o una imagen data:image en base64`,
    );
  }
}
