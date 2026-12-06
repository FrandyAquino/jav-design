// Ajustes del navegador de captura (spec 066 · D10; F2-T3): `JAV_PRIVATE_DIR/capture.json` = `{v: 1, remember, engine}`
// (`engine`, el buscador de la barra, lo añade el navegador integrado; ausente = DuckDuckGo).
// Mismo patrón que `server/assets/settings.ts`: lectura sin seguir enlaces y con tope, escritura en un temporal 0600
// de la misma carpeta y `rename` atómico, errores con texto fijo. Solo lo cambia el WS del editor
// (`capture:saveSettings`), nunca el RPC ni el MCP.
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { LIVE_CAPTURE_LIMITS } from "../../core/editorProtocol.ts";
import { DEFAULT_SEARCH_ENGINE, isSearchEngine, type CaptureSearchEngine } from "../../core/web/captureSearch.ts";

export const CAPTURE_SETTINGS_FILE = "capture.json";
export const CAPTURE_SETTINGS_SAVE_FAILED =
  "No se pudieron guardar los ajustes del navegador de captura. Revisa los permisos de la carpeta privada de Jav.";
export const CAPTURE_SETTINGS_INVALID = "Ajuste del navegador de captura no válido.";

export interface CaptureSettings {
  /** «Recordar sesiones» (D10): perfil persistente. Activado por defecto. */
  remember: boolean;
  /** Buscador de la barra del navegador integrado (lista cerrada de `core/web/captureSearch.ts`). */
  engine: CaptureSearchEngine;
}

export const DEFAULT_CAPTURE_SETTINGS: Readonly<CaptureSettings> = Object.freeze({ remember: true, engine: DEFAULT_SEARCH_ENGINE });

/** Error con un texto fijo de Jav (nunca rutas ni detalles del sistema). */
export class CaptureSettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CaptureSettingsError";
  }
}

export interface CaptureSettingsFile {
  /** Nunca lanza: archivo ausente, enorme, enlace o JSON roto → valores por defecto. */
  load(): Promise<CaptureSettings>;
  /** Lanza `CaptureSettingsError` con texto fijo. */
  save(settings: CaptureSettings): Promise<void>;
}

const errCode = (e: unknown) => (typeof (e as { code?: unknown })?.code === "string" ? (e as { code: string }).code : "desconocido");

function cleanSettings(raw: unknown): CaptureSettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...DEFAULT_CAPTURE_SETTINGS };
  const r = raw as Record<string, unknown>;
  const remember = Object.prototype.hasOwnProperty.call(r, "remember") && typeof r.remember === "boolean" ? r.remember : DEFAULT_CAPTURE_SETTINGS.remember;
  const engine = Object.prototype.hasOwnProperty.call(r, "engine") && isSearchEngine(r.engine) ? r.engine : DEFAULT_CAPTURE_SETTINGS.engine;
  return { remember, engine };
}

export function createCaptureSettingsFile(dir: string, log: (message: string) => void = (m) => console.warn(m)): CaptureSettingsFile {
  const path = join(dir, CAPTURE_SETTINGS_FILE);
  const max = LIVE_CAPTURE_LIMITS.settingsBytes;
  return {
    async load() {
      let handle;
      try {
        handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        const st = await handle.stat();
        if (!st.isFile() || st.size > max) {
          log("[captura] ajustes ignorados: no es un archivo normal o es demasiado grande");
          return { ...DEFAULT_CAPTURE_SETTINGS };
        }
        const bytes = Buffer.alloc(max + 1);
        let length = 0;
        while (length < bytes.length) {
          const { bytesRead } = await handle.read(bytes, length, bytes.length - length);
          if (!bytesRead) break;
          length += bytesRead;
        }
        if (length > max) return { ...DEFAULT_CAPTURE_SETTINGS };
        return cleanSettings(JSON.parse(bytes.subarray(0, length).toString("utf8")));
      } catch (e) {
        if (errCode(e) !== "ENOENT") log(`[captura] ajustes ignorados (${e instanceof SyntaxError ? "JSON no válido" : errCode(e)})`);
        return { ...DEFAULT_CAPTURE_SETTINGS };
      } finally {
        await handle?.close().catch(() => {});
      }
    },
    async save(settings) {
      const tmp = join(dir, `.${CAPTURE_SETTINGS_FILE}.${randomBytes(6).toString("hex")}.tmp`);
      let written = false;
      try {
        await mkdir(dir, { recursive: true, mode: 0o700 });
        const st = await lstat(dir);
        if (!st.isDirectory() || st.isSymbolicLink()) throw Object.assign(new Error("carpeta"), { code: "ENOTDIR" });
        await chmod(dir, st.mode & 0o700);
        const handle = await open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
        written = true;
        try {
          await handle.writeFile(`${JSON.stringify({ v: 1, remember: settings.remember === true, engine: isSearchEngine(settings.engine) ? settings.engine : DEFAULT_SEARCH_ENGINE })}\n`, "utf8");
          await handle.sync();
        } finally {
          await handle.close();
        }
        await chmod(tmp, 0o600);
        await rename(tmp, path);
        written = false;
      } catch (e) {
        log(`[captura] no se pudieron guardar los ajustes (${errCode(e)})`);
        throw new CaptureSettingsError(CAPTURE_SETTINGS_SAVE_FAILED);
      } finally {
        if (written) await unlink(tmp).catch(() => {});
      }
    },
  };
}

export interface LiveCaptureSettings {
  /** Lo vigente (se lee al abrir el navegador: un cambio vale en la próxima apertura). */
  get(): CaptureSettings;
  /**
   * Valida `{remember?: boolean, engine?: CaptureSearchEngine}` (al menos uno) sin confiar en el cliente, guarda y
   * aplica. Lanza `CaptureSettingsError`.
   */
  update(raw: unknown): Promise<CaptureSettings>;
}

export async function createLiveCaptureSettings(file: CaptureSettingsFile): Promise<LiveCaptureSettings> {
  let current = await file.load();
  let queue: Promise<unknown> = Promise.resolve();
  async function apply(raw: unknown): Promise<CaptureSettings> {
    const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
    const has = (k: string) => r !== null && Object.prototype.hasOwnProperty.call(r, k) && r[k] !== undefined;
    const remember = has("remember") ? r!.remember : current.remember;
    const engine = has("engine") ? r!.engine : current.engine;
    if ((!has("remember") && !has("engine")) || typeof remember !== "boolean" || !isSearchEngine(engine)) throw new CaptureSettingsError(CAPTURE_SETTINGS_INVALID);
    if (remember !== current.remember || engine !== current.engine) {
      const next = { remember, engine };
      await file.save(next);
      current = next;
    }
    return { ...current };
  }
  return {
    get: () => ({ ...current }),
    update(raw) {
      // Una escritura a la vez: dos guardados seguidos no se pisan a medias.
      const run = queue.then(() => apply(raw));
      queue = run.catch(() => {});
      return run;
    },
  };
}
