import { constants } from "node:fs";
import { lstat, open, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  BUILTIN_SKILLS,
  MAX_SKILL_BYTES,
  MAX_SKILLS,
  SKILL_ERRORS,
  builtinSkill,
  isSkillName,
  parseSkillFile,
  userSkillNameProblem,
  type SkillError,
  type SkillInfo,
  type SkillSource,
} from "../../core/agents/skills.ts";

/**
 * Skills del usuario (spec 022 · D4): `<dir>/<nombre>/SKILL.md` o `<dir>/<nombre>.md`, un solo nivel.
 * Son datos de la persona que van al turno por stdin; aquí solo se leen con cuidado:
 * - la ruta sale siempre del propio listado de la carpeta, nunca del nombre que llega del cliente;
 * - `lstat` antes de nada: enlaces simbólicos y lo que no es archivo regular se rechazan;
 * - el tamaño se mira antes de leer y se vuelve a comprobar sobre el descriptor (`O_NOFOLLOW` + `fstat`);
 * - UTF-8 estricto; `\0` o bytes inválidos → rechazada.
 * Un error de una skill no tumba la lista: va en `errors`.
 */

/** Carpeta de skills del usuario. `JAV_SKILLS_DIR` solo desde el entorno del servidor (pruebas, `ui-shots`). */
export function defaultSkillsDir(env: NodeJS.ProcessEnv = process.env): string {
  const fromEnv = env.JAV_SKILLS_DIR;
  return typeof fromEnv === "string" && fromEnv.trim() ? fromEnv : join(homedir(), ".jav-design", "skills");
}

export const SKILL_CACHE_MS = 5_000;
/** Entradas de la carpeta que se examinan como mucho (acota `lstat` con carpetas enormes). */
const MAX_SCAN = 500;
/** Errores que se devuelven como mucho (el resto se resume en uno). */
const MAX_ERRORS = 50;

export interface SkillList {
  /** Las de Jav primero y luego las tuyas, por nombre. Sin cuerpo. */
  skills: SkillInfo[];
  dir: string;
  errors: SkillError[];
}

export interface ReadSkill {
  name: string;
  source: SkillSource;
  description: string;
  body: string;
}

export interface SkillStore {
  readonly dir: string;
  /** Lista con caché de 5 s. */
  list(): Promise<SkillList>;
  /**
   * Cuerpo de una skill **leído ahora** (al enviar o desencolar), sin caché. `null` si el nombre no es
   * válido, no existe o ya no se puede leer (el runner responde «La skill «x» ya no existe»).
   */
  read(name: string): Promise<ReadSkill | null>;
  /** Olvida la caché de `list()`. */
  invalidate(): void;
}

export interface SkillStoreOptions {
  dir: string;
  /** Reloj para la caché (pruebas). */
  now?: () => number;
  cacheMs?: number;
}

interface Located {
  name: string;
  /** Ruta construida por el servidor a partir del listado. */
  path: string;
  /** Para mostrar en los errores: `x/SKILL.md` o `x.md`. */
  label: string;
}

/** Nombre mostrable de una entrada cualquiera (puede traer controles o ser enorme). */
function displayName(raw: string): string {
  const clean = raw.normalize("NFC").replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, "").trim();
  return clean.length > 60 ? `${clean.slice(0, 60)}…` : clean || "(sin nombre)";
}

class Problem extends Error {}

/** Lee un archivo regular sin seguir enlaces, con el tope de tamaño comprobado antes y durante la lectura. */
async function readRegular(path: string): Promise<string> {
  const before = await lstat(path);
  if (before.isSymbolicLink()) throw new Problem(SKILL_ERRORS.symlink);
  if (!before.isFile()) throw new Problem(SKILL_ERRORS.binary);
  if (before.size > MAX_SKILL_BYTES) throw new Problem(SKILL_ERRORS.tooBig);
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | (constants.O_NONBLOCK ?? 0));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ELOOP") throw new Problem(SKILL_ERRORS.symlink);
    throw err;
  }
  try {
    const info = await handle.stat();
    // Cambiado entre `lstat` y `open` (otro archivo, una FIFO…): se rechaza.
    if (!info.isFile() || info.ino !== before.ino || info.dev !== before.dev) throw new Problem(SKILL_ERRORS.binary);
    if (info.size > MAX_SKILL_BYTES) throw new Problem(SKILL_ERRORS.tooBig);
    const buffer = Buffer.alloc(MAX_SKILL_BYTES + 1);
    let total = 0;
    while (total < buffer.length) {
      const { bytesRead } = await handle.read(buffer, total, buffer.length - total, total);
      if (bytesRead === 0) break;
      total += bytesRead;
    }
    if (total > MAX_SKILL_BYTES) throw new Problem(SKILL_ERRORS.tooBig);
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, total));
    } catch {
      throw new Problem(SKILL_ERRORS.binary);
    }
  } finally {
    await handle.close();
  }
}

export function createSkillStore(opts: SkillStoreOptions): SkillStore {
  const dir = opts.dir;
  const now = opts.now ?? Date.now;
  const cacheMs = opts.cacheMs ?? SKILL_CACHE_MS;
  let cache: { at: number; list: SkillList } | null = null;
  let pending: Promise<SkillList> | null = null;

  /** Recorre la carpeta (sin leer contenidos) y devuelve dónde está cada skill válida por nombre. */
  async function locate(): Promise<{ found: Map<string, Located>; errors: SkillError[] }> {
    const found = new Map<string, Located>();
    const errors: SkillError[] = [];
    try {
      const self = await lstat(dir);
      if (self.isSymbolicLink()) return { found, errors: [{ name: displayName(dir), message: "la carpeta de skills es un enlace simbólico" }] };
      if (!self.isDirectory()) return { found, errors };
    } catch {
      return { found, errors }; // Sin carpeta: sin skills propias.
    }
    let names: string[];
    try {
      names = (await readdir(dir)).sort();
    } catch {
      return { found, errors };
    }
    // Las carpetas ganan a un `.md` suelto con el mismo nombre: se examinan antes.
    const folderFirst = [...names.filter((n) => !n.endsWith(".md")), ...names.filter((n) => n.endsWith(".md"))].slice(0, MAX_SCAN);
    for (const entry of folderFirst) {
      if (entry.startsWith(".")) continue;
      const loose = entry.endsWith(".md");
      const name = loose ? entry.slice(0, -3) : entry;
      const entryPath = join(dir, entry);
      let info;
      try {
        info = await lstat(entryPath);
      } catch {
        continue;
      }
      if (info.isSymbolicLink()) {
        errors.push({ name: displayName(name), message: SKILL_ERRORS.symlink });
        continue;
      }
      let path: string;
      let label: string;
      if (loose) {
        if (!info.isFile()) continue;
        path = entryPath;
        label = entry;
      } else {
        if (!info.isDirectory()) continue; // Otros archivos sueltos (no .md) no son skills.
        path = join(entryPath, "SKILL.md");
        label = `${entry}/SKILL.md`;
        try {
          const file = await lstat(path);
          if (file.isSymbolicLink()) {
            errors.push({ name: displayName(name), message: SKILL_ERRORS.symlink });
            continue;
          }
          if (!file.isFile()) continue;
        } catch {
          continue; // Carpeta sin SKILL.md: no es una skill.
        }
      }
      const problem = userSkillNameProblem(name);
      if (problem) {
        errors.push({ name: displayName(name), message: problem });
        continue;
      }
      if (found.has(name)) {
        errors.push({ name, message: `repetida: se usa ${found.get(name)!.label}` });
        continue;
      }
      found.set(name, { name, path, label });
    }
    return { found, errors };
  }

  async function load(entry: Located): Promise<{ ok: true; skill: ReadSkill } | { ok: false; message: string }> {
    let text: string;
    try {
      text = await readRegular(entry.path);
    } catch (err) {
      return { ok: false, message: err instanceof Problem ? err.message : "no se pudo leer" };
    }
    const parsed = parseSkillFile(text, entry.name);
    if (!parsed.ok) return { ok: false, message: parsed.error };
    return { ok: true, skill: { name: entry.name, source: "user", description: parsed.description, body: parsed.body } };
  }

  async function scan(): Promise<SkillList> {
    const { found, errors } = await locate();
    const user: SkillInfo[] = [];
    const skipped: string[] = [];
    for (const entry of found.values()) {
      if (user.length >= MAX_SKILLS) {
        skipped.push(entry.name);
        continue;
      }
      const result = await load(entry);
      if (result.ok) user.push({ name: entry.name, description: result.skill.description, source: "user" });
      else errors.push({ name: entry.name, message: result.message });
    }
    user.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    if (skipped.length) {
      errors.push({ name: skipped[0]!, message: `no se carga${skipped.length > 1 ? ` (y ${skipped.length - 1} más)` : ""}: máx. ${MAX_SKILLS} skills` });
    }
    const shown = errors.length > MAX_ERRORS ? [...errors.slice(0, MAX_ERRORS - 1), { name: "…", message: `y ${errors.length - MAX_ERRORS + 1} errores más` }] : errors;
    const builtins: SkillInfo[] = BUILTIN_SKILLS.map((s) => ({ name: s.name, description: s.description, source: "jav" }));
    return { skills: [...builtins, ...user], dir, errors: shown };
  }

  const copy = (list: SkillList): SkillList => ({ dir: list.dir, skills: list.skills.map((s) => ({ ...s })), errors: list.errors.map((e) => ({ ...e })) });

  return {
    dir,
    async list() {
      if (cache && now() - cache.at < cacheMs) return copy(cache.list);
      // Dos peticiones a la vez comparten el mismo recorrido.
      pending ??= scan().finally(() => { pending = null; });
      const list = await pending;
      cache = { at: now(), list };
      return copy(list);
    },
    async read(name) {
      if (!isSkillName(name)) return null;
      const jav = builtinSkill(name);
      if (jav) return { name: jav.name, source: "jav", description: jav.description, body: jav.body };
      const { found } = await locate();
      const entry = found.get(name);
      if (!entry) return null;
      const result = await load(entry);
      return result.ok ? result.skill : null;
    },
    invalidate() {
      cache = null;
    },
  };
}
