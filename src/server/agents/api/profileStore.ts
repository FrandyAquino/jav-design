// Ajustes › Proveedores por API (Sprint 7 · R3): perfiles y claves que pone la persona desde el editor. Mismo patrón
// que `assets/settings.ts`: archivo privado fuera del repositorio (`JAV_PRIVATE_DIR` o `~/.jav-design/private`,
// carpeta 0700 y archivo 0600), lectura sin seguir enlaces y con tope, escritura en un temporal de la misma carpeta
// con `fsync` y `rename` (atómico), una a la vez. Las claves solo viven aquí y en el cierre del runtime: nunca en
// `process.env`, argumentos, respuestas, registros, el historial ni el entorno de un proceso hijo.
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import {
  API_KEY_RE,
  API_MESSAGES,
  API_PROFILE_ID,
  ApiProfileError,
  MAX_API_PROFILES,
  cleanProfile,
  parseProfilePatch,
  profileUsable,
  profileView,
  type ApiProfile,
  type ApiProfileView,
} from "../../../core/agents/apiProfiles.ts";

export const API_PROFILES_FILE = "agent-providers.json";
export const PROFILES_SAVE_FAILED = "No se pudieron guardar los proveedores en este equipo. Revisa los permisos de la carpeta privada de Jav.";
const MAX_BYTES = 64 * 1024;

export interface StoredProfiles {
  profiles: ApiProfile[];
  keys: Record<string, string>;
}

const errCode = (e: unknown) => (typeof (e as { code?: unknown })?.code === "string" ? (e as { code: string }).code : "desconocido");

function cleanStored(raw: unknown, javPorts: ReadonlySet<number>): StoredProfiles {
  const out: StoredProfiles = { profiles: [], keys: {} };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  const list = Array.isArray(r.profiles) ? r.profiles : [];
  for (const p of list.slice(0, MAX_API_PROFILES)) {
    const clean = cleanProfile(p, javPorts);
    if (clean && !out.profiles.some((x) => x.id === clean.id)) out.profiles.push(clean);
  }
  const keys = r.keys && typeof r.keys === "object" && !Array.isArray(r.keys) ? (r.keys as Record<string, unknown>) : {};
  for (const p of out.profiles) {
    const k = Object.prototype.hasOwnProperty.call(keys, p.id) ? keys[p.id] : undefined;
    if (typeof k === "string" && API_KEY_RE.test(k)) out.keys[p.id] = k;
  }
  return out;
}

export interface ProfileFile {
  load(): Promise<StoredProfiles>;
  save(values: StoredProfiles): Promise<void>;
}

/** Archivo privado de perfiles. `log` solo recibe textos fijos con el código del error (nunca contenido). */
export function createProfileFile(dir: string, javPorts: ReadonlySet<number> = new Set(), log: (m: string) => void = (m) => console.warn(m)): ProfileFile {
  const path = join(dir, API_PROFILES_FILE);
  return {
    async load() {
      let handle;
      try {
        handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        const st = await handle.stat();
        if (!st.isFile() || st.size > MAX_BYTES) {
          log("[agentes] proveedores por API ignorados: no es un archivo normal o es demasiado grande");
          return { profiles: [], keys: {} };
        }
        const bytes = Buffer.alloc(MAX_BYTES + 1);
        let length = 0;
        while (length < bytes.length) {
          const { bytesRead } = await handle.read(bytes, length, bytes.length - length);
          if (!bytesRead) break;
          length += bytesRead;
        }
        if (length > MAX_BYTES) return { profiles: [], keys: {} };
        return cleanStored(JSON.parse(bytes.subarray(0, length).toString("utf8")), javPorts);
      } catch (e) {
        if (errCode(e) !== "ENOENT") log(`[agentes] proveedores por API ignorados (${e instanceof SyntaxError ? "JSON no válido" : errCode(e)})`);
        return { profiles: [], keys: {} };
      } finally {
        await handle?.close().catch(() => {});
      }
    },
    async save(values) {
      const tmp = join(dir, `.${API_PROFILES_FILE}.${randomBytes(6).toString("hex")}.tmp`);
      let written = false;
      try {
        await mkdir(dir, { recursive: true, mode: 0o700 });
        const st = await lstat(dir);
        if (!st.isDirectory() || st.isSymbolicLink()) throw Object.assign(new Error("carpeta"), { code: "ENOTDIR" });
        await chmod(dir, st.mode & 0o700);
        const handle = await open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
        written = true;
        try {
          await handle.writeFile(`${JSON.stringify({ version: 1, profiles: values.profiles, keys: values.keys }, null, 2)}\n`, "utf8");
          await handle.sync();
        } finally {
          await handle.close();
        }
        await chmod(tmp, 0o600);
        await rename(tmp, path);
        written = false;
      } catch (e) {
        log(`[agentes] no se pudieron guardar los proveedores por API (${errCode(e)})`);
        throw new ApiProfileError(PROFILES_SAVE_FAILED);
      } finally {
        if (written) await unlink(tmp).catch(() => {});
      }
    },
  };
}

/** Perfil con su clave, solo para el runtime del servidor. */
export interface ResolvedProfile {
  profile: ApiProfile;
  key: string | null;
}

/** Lo que usa el runtime (inyectable en pruebas). */
export interface ProfileSource {
  list(): ApiProfileView[];
  resolve(id: string): ResolvedProfile | null;
}

export interface ProfileStore extends ProfileSource {
  /** Crea (sin `id`) o edita un perfil. `key`: ausente = no tocar, `null` = borrar. Lanza `ApiProfileError`. */
  save(raw: unknown): Promise<ApiProfileView>;
  remove(id: unknown): Promise<void>;
  /** Se llama tras cada cambio (para volver a mandar la lista de proveedores al editor). */
  onChange(fn: () => void): () => void;
}

export async function createProfileStore(o: { file: ProfileFile; javPorts?: ReadonlySet<number>; newId?: () => string }): Promise<ProfileStore> {
  const javPorts = o.javPorts ?? new Set<number>();
  const newId = o.newId ?? (() => `p-${randomBytes(8).toString("hex").slice(0, 10)}`);
  let state = await o.file.load();
  let queue: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();
  const view = (p: ApiProfile) => profileView(p, Object.hasOwn(state.keys, p.id));
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  };
  const commit = async (next: StoredProfiles) => {
    await o.file.save(next);
    state = next;
    for (const fn of listeners) fn();
  };

  return {
    list: () => state.profiles.map(view),
    resolve(id) {
      const profile = state.profiles.find((p) => p.id === id);
      if (!profile) return null;
      return { profile, key: Object.hasOwn(state.keys, id) ? state.keys[id]! : null };
    },
    save(raw) {
      return serial(async () => {
        const patch = parseProfilePatch(raw, javPorts);
        const { key, id: wantedId, ...fields } = patch;
        const profiles = [...state.profiles];
        const keys = { ...state.keys };
        let id = wantedId;
        if (id) {
          const i = profiles.findIndex((p) => p.id === id);
          if (i === -1) throw new ApiProfileError(API_MESSAGES.missing);
          // Cambiar el destino sin dar clave nueva borra la anterior: una clave nunca viaja a otro servidor.
          if (profiles[i]!.baseUrl !== fields.baseUrl && key === undefined) delete keys[id];
          profiles[i] = { id, ...fields };
        } else {
          if (profiles.length >= MAX_API_PROFILES) throw new ApiProfileError(API_MESSAGES.tooMany);
          do id = newId();
          while (!API_PROFILE_ID.test(id) || profiles.some((p) => p.id === id));
          profiles.push({ id, ...fields });
        }
        if (key === null) delete keys[id];
        else if (key !== undefined) keys[id] = key;
        const saved = profiles.find((p) => p.id === id)!;
        const v = profileView(saved, Object.hasOwn(keys, id));
        // Al crear uno remoto hace falta la clave; al editarlo se puede borrar (queda sin usar hasta poner otra).
        if (!wantedId && !profileUsable(v)) throw new ApiProfileError(API_MESSAGES.keyRequired);
        await commit({ profiles, keys });
        return view(saved);
      });
    },
    remove(raw) {
      return serial(async () => {
        const id = typeof raw === "string" && API_PROFILE_ID.test(raw) ? raw : "";
        if (!state.profiles.some((p) => p.id === id)) throw new ApiProfileError(API_MESSAGES.missing);
        const keys = { ...state.keys };
        delete keys[id];
        await commit({ profiles: state.profiles.filter((p) => p.id !== id), keys });
      });
    },
    onChange(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
}
