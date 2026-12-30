/**
 * Carpetas escribibles por canal (producción y Nightly) derivadas del **paquete**, no de variables heredadas.
 *
 * El servidor, el MCP y la utilidad de entrega empaquetados viven en `<Resources>/server/*.mjs`, junto a
 * `<Resources>/build-identity.json`, que guarda el canal fijado al compilar. Cualquier proceso lanzado desde ese
 * paquete (también un cliente MCP externo con solo `ELECTRON_RUN_AS_NODE` y `JAV_MCP_PROFILE`) obtiene así sus
 * carpetas sin depender del entorno. Fuera del paquete (desarrollo, `npm start`) no hay identidad: producción.
 *
 * Las variables `JAV_PRIVATE_DIR`, `JAV_EXPORT_ROOT` y `JAV_AGENT_WORKDIR` siguen siendo sustituciones explícitas
 * (pruebas aisladas); una sustitución presente pero no válida es un error, nunca la carpeta de producción.
 */
import { lstatSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";

export type ServerChannel = "production" | "nightly";

const DATA_ROOT: Record<ServerChannel, string> = { production: ".jav-design", nightly: ".jav-design-nightly" };

/** Canal del paquete al que pertenece `entry` (`…/Resources/server/x.mjs`), o `null` si no es un paquete. */
export function packagedChannelOf(entry: string | undefined): ServerChannel | null {
  if (!entry || !isAbsolute(entry) || !entry.endsWith(".mjs") || basename(dirname(entry)) !== "server") return null;
  const file = join(dirname(entry), "..", "build-identity.json");
  let size: number;
  try {
    const s = lstatSync(file);
    if (!s.isFile()) throw new Error(`${file} no es un archivo normal.`);
    size = s.size;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  if (size > 64 * 1024) throw new Error(`${file} es demasiado grande.`);
  const channel = (JSON.parse(readFileSync(file, "utf8")) as { channel?: unknown }).channel;
  if (channel === undefined || channel === "production") return "production";
  if (channel === "nightly") return "nightly";
  throw new Error(`Canal desconocido en ${file}.`);
}

let cached: ServerChannel | undefined;
/** Canal de este proceso (por su punto de entrada); producción fuera de un paquete. */
export function runtimeChannel(): ServerChannel {
  cached ??= packagedChannelOf(process.argv[1]) ?? "production";
  return cached;
}

/** Sustitución explícita: ausente o vacía = `undefined`; presente y no absoluta (o con NUL) = error. */
export function explicitDir(env: NodeJS.ProcessEnv, name: "JAV_PRIVATE_DIR" | "JAV_EXPORT_ROOT" | "JAV_AGENT_WORKDIR"): string | undefined {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return undefined;
  const value = raw.trim();
  if (!isAbsolute(value) || value.includes("\0")) throw new Error(`${name} debe ser una ruta absoluta (recibido: ${JSON.stringify(value.slice(0, 200))}).`);
  return value;
}

export function channelDataRoot(channel: ServerChannel, home = homedir()): string {
  return join(home, DATA_ROOT[channel]);
}

export interface ChannelDirs { privateDir: string; exports: string; agentWorkdir: string }

export function channelDirs(env: NodeJS.ProcessEnv, channel: ServerChannel = runtimeChannel(), home = homedir()): ChannelDirs {
  const root = channelDataRoot(channel, home);
  return {
    privateDir: explicitDir(env, "JAV_PRIVATE_DIR") ?? join(root, "private"),
    exports: explicitDir(env, "JAV_EXPORT_ROOT") ?? join(root, "exports"),
    agentWorkdir: explicitDir(env, "JAV_AGENT_WORKDIR") ?? join(root, "agent"),
  };
}
