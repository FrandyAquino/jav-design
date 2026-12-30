// Ajustes › Proveedores de imágenes: claves de OpenAI y Unsplash y URL del generador local que pone la persona
// desde el editor. Se guardan en un archivo privado del servidor, fuera del repositorio (`JAV_PRIVATE_DIR` o
// `~/.jav-design/private/assets.json`, carpeta 0700 y archivo 0600, escritura atómica). Las claves viven solo en
// este cierre y en el de `providers.ts`: nunca en `process.env`, respuestas, registros ni documentos. Solo las
// cambia el WS del editor (`assets:saveSettings`); el RPC y el MCP no las ven.
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import {
  LOCAL_URL_MAX,
  OPENAI_KEY_RE,
  UNSPLASH_KEY_RE,
  parseSettingsPatch,
  settingsViewOf,
  type AssetSettingsValues,
  type AssetSettingsView,
} from "../../core/assets/settings.ts";
import { type AssetConfig, localOriginOf, readAssetConfig } from "./providers.ts";
import { channelDirs } from "../channelHome.ts";

export const ASSET_SETTINGS_FILE = "assets.json";
export const SETTINGS_SAVE_FAILED = "No se pudieron guardar los ajustes en este equipo. Revisa los permisos de la carpeta privada de Jav.";
const MAX_BYTES = 16 * 1024;

/** Variables del entorno que afectan a los assets: se copian antes de que main.ts borre las claves de `process.env`. */
const ASSET_ENV = [
  "JAV_ASSETS",
  "JAV_OPENAI_API_KEY",
  "JAV_OPENAI_IMAGE_MODEL",
  "UNSPLASH_ACCESS_KEY",
  "JAV_IMAGE_LOCAL_URL",
  "JAV_IMAGE_LOCAL_STEPS",
  "JAV_ASSETS_TEST_ORIGIN",
] as const;

/** Error con un texto fijo de Jav (nunca rutas, detalles del sistema ni lo que escribió la persona). */
export class AssetSettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AssetSettingsError";
  }
}

/** `JAV_PRIVATE_DIR` (absoluta) o la carpeta privada del canal del paquete (`channelHome.ts`). */
export function privateDirOf(env: Record<string, string | undefined>): string {
  return channelDirs(env).privateDir;
}

export function assetEnvSnapshot(env: Record<string, string | undefined>): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const k of ASSET_ENV) if (env[k] !== undefined) out[k] = env[k];
  return out;
}

export interface AssetSettingsFile {
  load(): Promise<AssetSettingsValues>;
  save(values: AssetSettingsValues): Promise<void>;
}

const errCode = (e: unknown) => (typeof (e as { code?: unknown })?.code === "string" ? (e as { code: string }).code : "desconocido");

/** Solo los campos con formato válido; lo demás del archivo se ignora. */
function cleanValues(raw: unknown): AssetSettingsValues {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>;
  const out: AssetSettingsValues = {};
  const own = (k: string) => (Object.prototype.hasOwnProperty.call(r, k) && typeof r[k] === "string" ? (r[k] as string) : undefined);
  const openai = own("openaiKey");
  if (openai && OPENAI_KEY_RE.test(openai)) out.openaiKey = openai;
  const unsplash = own("unsplashKey");
  if (unsplash && UNSPLASH_KEY_RE.test(unsplash)) out.unsplashKey = unsplash;
  const local = own("localUrl");
  if (local && local.length <= LOCAL_URL_MAX) out.localUrl = local;
  return out;
}

/**
 * Archivo privado de ajustes. Lee sin seguir enlaces y con tope de tamaño; escribe en un temporal 0600 de la
 * misma carpeta y lo renombra (atómico). `log` recibe solo textos fijos con el código del error.
 */
export function createAssetSettingsFile(dir: string, log: (message: string) => void = (m) => console.warn(m)): AssetSettingsFile {
  const path = join(dir, ASSET_SETTINGS_FILE);
  return {
    async load() {
      let handle;
      try {
        handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        const st = await handle.stat();
        if (!st.isFile() || st.size > MAX_BYTES) {
          log("[assets] ajustes de proveedores ignorados: no es un archivo normal o es demasiado grande");
          return {};
        }
        const bytes = Buffer.alloc(MAX_BYTES + 1);
        let length = 0;
        while (length < bytes.length) {
          const { bytesRead } = await handle.read(bytes, length, bytes.length - length);
          if (!bytesRead) break;
          length += bytesRead;
        }
        if (length > MAX_BYTES) return {};
        return cleanValues(JSON.parse(bytes.subarray(0, length).toString("utf8")));
      } catch (e) {
        if (errCode(e) !== "ENOENT") log(`[assets] ajustes de proveedores ignorados (${e instanceof SyntaxError ? "JSON no válido" : errCode(e)})`);
        return {};
      } finally {
        await handle?.close().catch(() => {});
      }
    },
    async save(values) {
      const tmp = join(dir, `.${ASSET_SETTINGS_FILE}.${randomBytes(6).toString("hex")}.tmp`);
      let written = false;
      try {
        await mkdir(dir, { recursive: true, mode: 0o700 });
        const st = await lstat(dir);
        if (!st.isDirectory() || st.isSymbolicLink()) throw Object.assign(new Error("carpeta"), { code: "ENOTDIR" });
        // Una carpeta ya existente puede tener permisos de grupo; conservar solo los del propietario.
        await chmod(dir, st.mode & 0o700);
        const handle = await open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
        written = true;
        try {
          await handle.writeFile(`${JSON.stringify({ version: 1, ...values }, null, 2)}\n`, "utf8");
          await handle.sync();
        } finally {
          await handle.close();
        }
        await chmod(tmp, 0o600);
        await rename(tmp, path);
        written = false;
      } catch (e) {
        log(`[assets] no se pudieron guardar los ajustes de proveedores (${errCode(e)})`);
        throw new AssetSettingsError(SETTINGS_SAVE_FAILED);
      } finally {
        if (written) await unlink(tmp).catch(() => {});
      }
    },
  };
}

export interface LiveAssetSettings {
  /** Configuración efectiva: el entorno (si trae valor) gana a lo guardado. Cambia de identidad al guardar. */
  config(): AssetConfig;
  /** Estado para el editor, sin secretos. */
  view(): AssetSettingsView;
  /** Valida un parche (`AssetSettingsPatch` sin validar), lo guarda y aplica. Lanza `AssetSettingsError`. */
  update(raw: unknown): Promise<AssetSettingsView>;
}

export async function createLiveAssetSettings(o: {
  file: AssetSettingsFile;
  /** Instantáneo de `assetEnvSnapshot` (o el entorno de una prueba). */
  env: Record<string, string | undefined>;
  javPorts: ReadonlySet<number>;
  selfAddresses?: () => Iterable<string>;
}): Promise<LiveAssetSettings> {
  const env = { ...o.env };
  const fromEnv: AssetSettingsValues = {
    ...(env.JAV_OPENAI_API_KEY ? { openaiKey: env.JAV_OPENAI_API_KEY } : {}),
    ...(env.UNSPLASH_ACCESS_KEY ? { unsplashKey: env.UNSPLASH_ACCESS_KEY } : {}),
    ...(env.JAV_IMAGE_LOCAL_URL?.trim() ? { localUrl: env.JAV_IMAGE_LOCAL_URL.trim() } : {}),
  };
  let saved = await o.file.load();
  // Una URL guardada que ya no vale (p. ej. ahora es un puerto de Jav) no se usa.
  if (saved.localUrl && "problem" in localOriginOf(saved.localUrl, o.javPorts, o.selfAddresses)) {
    const { localUrl: _drop, ...rest } = saved;
    saved = rest;
  }
  const compute = (): AssetConfig =>
    readAssetConfig(
      {
        ...env,
        JAV_OPENAI_API_KEY: fromEnv.openaiKey ?? saved.openaiKey,
        UNSPLASH_ACCESS_KEY: fromEnv.unsplashKey ?? saved.unsplashKey,
        JAV_IMAGE_LOCAL_URL: fromEnv.localUrl ?? saved.localUrl,
      },
      o.javPorts,
      o.selfAddresses,
    );
  let config = compute();
  let queue: Promise<unknown> = Promise.resolve();

  const view = (): AssetSettingsView => {
    const v = settingsViewOf(saved, fromEnv);
    const local = config.local;
    if (local && "problem" in local) v.local = { url: null, source: v.local.source, problem: local.problem };
    return v;
  };

  async function apply(raw: unknown): Promise<AssetSettingsView> {
    const parsed = parseSettingsPatch(raw);
    if (!parsed.ok) throw new AssetSettingsError(parsed.error);
    const next: AssetSettingsValues = { ...saved };
    for (const [field, value] of Object.entries(parsed.patch) as [keyof AssetSettingsValues, string | null][]) {
      if (value === null) {
        delete next[field];
        continue;
      }
      if (field === "localUrl") {
        const checked = localOriginOf(value, o.javPorts, o.selfAddresses);
        if ("problem" in checked) throw new AssetSettingsError(checked.problem);
        next.localUrl = checked.origin.origin;
      } else next[field] = value;
    }
    const changed = (["openaiKey", "unsplashKey", "localUrl"] as const).some((k) => next[k] !== saved[k]);
    if (changed) {
      await o.file.save(next);
      saved = next;
      config = compute();
    }
    return view();
  }

  return {
    config: () => config,
    view,
    update(raw) {
      // Una escritura a la vez: dos guardados seguidos no se pisan a medias.
      const run = queue.then(() => apply(raw));
      queue = run.catch(() => {});
      return run;
    },
  };
}

