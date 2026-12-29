import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { delimiter, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { findExecutable } from "../src/server/agents/process.ts";
import { managedLaunch } from "../src/server/mcpInstance.ts";
import type { DesktopMcpRequest, McpConnectionState } from "../src/core/agents/mcpConnections.ts";

type Client = DesktopMcpRequest["client"];
type Action = DesktopMcpRequest["action"];
type Config = ReturnType<typeof managedLaunch>;
type Options = Parameters<typeof managedLaunch>[0] & {
  home: string;
  env: NodeJS.ProcessEnv;
  confirm: (client: Client, action: Exclude<Action, "status">) => Promise<boolean>;
  /** Entrada MCP del canal (`desktop/channel.ts`): «jav-design» en producción, «jav-design-nightly» en Nightly. */
  name?: string;
};
const MCP_NAME_RE = /^jav-design(?:-[a-z]+)?$/;
const scope = "user";
const unknown = () => new Error("No se pudo comprobar el registro. Revisa la CLI antes de volver a intentarlo.");

/** Solo destinos de instalación del sistema o del usuario. No se ejecuta el primer homónimo del PATH de un proyecto. */
export function registrationTools(home: string, env: NodeJS.ProcessEnv) {
  const nodeRoots = [".local/share/mise/installs/node", ".nvm/versions/node", ".volta/tools/image/node"].map(dir => join(home, dir));
  const search = (env.PATH ?? "").split(delimiter);
  const system = ["/usr/bin", "/usr/local/bin", "/opt/homebrew/bin"].filter(dir => search.includes(dir));
  const local = [join(home, ".local/bin"), join(home, ".volta/bin")];
  const bins = search.filter(path => isAbsolute(path) &&
    nodeRoots.some(root => resolve(path).startsWith(root + sep) && /^\/?[\w.-]+\/bin$/.test(resolve(path).slice(root.length))));
  const dirs = [...local, ...bins, ...system];
  const roots = [...nodeRoots, ...local, join(home, ".local/share/claude/versions"), "/usr/bin", "/usr/local", "/opt/homebrew"].flatMap(dir => {
    try { return [realpathSync(dir) + sep]; } catch { return []; }
  });
  const path = dirs.join(delimiter);
  function executable(name: Client | "node") {
    const bin = findExecutable(name, {
      home, platform: process.platform, env: { PATH: path },
      isFile(file) {
        try {
          if (!dirs.includes(dirname(file))) return false;
          const target = realpathSync(file);
          if (!roots.some(root => target.startsWith(root))) return false;
          const stat = statSync(target);
          accessSync(target, constants.X_OK);
          return stat.isFile() && !(stat.mode & 0o022) && (stat.uid === 0 || stat.uid === process.getuid?.());
        } catch { return false; }
      },
    });
    return bin ? realpathSync(bin) : null;
  }
  return { executable, path };
}

function cli(binary: string, env: NodeJS.ProcessEnv, cwd: string, NAME: string) {
  return (args: string[]) => new Promise<string | null>((resolve, reject) => {
    const child = execFile(binary, ["mcp", ...args], { cwd, env, timeout: 6_000, maxBuffer: 128 * 1024, shell: false, killSignal: "SIGKILL" },
      (error, output, stderr) => {
        if (!error) resolve(output);
        else if (args[0] === "get" && error.code === 1 && stderr.trim() === `Error: No MCP server named '${NAME}' found.`) resolve(null);
        else reject(unknown());
      });
    child.stdin?.end();
  });
}
type Cli = ReturnType<typeof cli>;

function configPath(home: string, env: NodeJS.ProcessEnv) {
  return join(env.CLAUDE_CONFIG_DIR || home, ".claude.json");
}

async function jsonFile(path: string, limit: number): Promise<unknown> {
  try {
    const s = await lstat(path);
    if (!s.isFile() || s.size > limit) throw unknown();
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw unknown();
  }
}

async function inspect(client: Client, expected: Config, run: Cli, claudeFile: string, NAME: string) {
  if (client === "claude") {
    // «claude mcp get» puede lanzar el servidor indicado. Antes de usarlo, contrastar sin ejecutar
    // la entrada de usuario completa, incluidos los límites entre argumentos con espacios.
    const file = await jsonFile(claudeFile, 16 * 1024 * 1024);
    if (file === undefined) return "absent";
    if (!file || typeof file !== "object" || Array.isArray(file)) throw unknown();
    if (!("mcpServers" in file)) return "absent";
    const entries = file.mcpServers;
    if (!entries || typeof entries !== "object" || Array.isArray(entries)) throw unknown();
    if (!(NAME in entries)) return "absent";
    const entry = (entries as Record<string, unknown>)[NAME];
    if (!isDeepStrictEqual(entry, expected) && !isDeepStrictEqual(entry, { ...expected, type: "stdio" })) return "conflict";
    const result = await run(["get", NAME]);
    if (!result?.includes("Scope: User config") || !result.includes("JAV_MCP_PROFILE=" + expected.env.JAV_MCP_PROFILE)) throw unknown();
    return "existing";
  }
  const result = await run(["get", "--json", NAME]);
  if (result === null) return "absent";
  const value = JSON.parse(result) as Record<string, unknown>;
  const { name, enabled, transport, ...other } = value;
  if (name !== NAME || enabled !== true || !transport || typeof transport !== "object" ||
      Object.values(other).some(v => v !== null)) return "conflict";
  const normalized = { env_vars: [], cwd: null, ...transport };
  return isDeepStrictEqual(normalized, { type: "stdio", env_vars: [], cwd: null, ...expected }) ? "existing" : "conflict";
}

function command(client: Client, action: "connect" | "disconnect", entry: Config, NAME: string) {
  if (action === "disconnect") return client === "claude" ? ["remove", "--scope", scope, NAME] : ["remove", NAME];
  if (client === "claude") return ["add-json", "--scope", scope, NAME, JSON.stringify(entry)];
  return ["add", NAME, ...Object.entries(entry.env).flatMap(([key, value]) => ["--env", key + "=" + value]), "--", entry.command, ...entry.args];
}

/** El recibo nunca guarda el comando de un tercero ni ninguna variable de entorno. */
export function createDesktopRegistration(options: Options) {
  const { home, env, privateDir, confirm } = options;
  const NAME = options.name ?? "jav-design";
  if (!MCP_NAME_RE.test(NAME)) throw new Error("Nombre MCP no válido.");
  const tools = registrationTools(home, env);
  const executionEnv: NodeJS.ProcessEnv = {
    HOME: home, PATH: tools.path, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1",
  };
  for (const variable of ["CLAUDE_CONFIG_DIR", "CODEX_HOME"]) {
    const value = env[variable];
    if (value && isAbsolute(value)) executionEnv[variable] = value;
  }
  const directory = join(privateDir, "mcp");
  const claudeFile = configPath(home, executionEnv);
  const busy = new Set<Client>();

  return async (client: Client, action: Action): Promise<McpConnectionState> => {
    if (busy.has(client)) throw new Error("Ya hay una solicitud en curso. Espera a que termine.");
    const base = { client, scope, registration: "unknown" } as const;
    const configured = env[client === "claude" ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME"];
    if (configured && !isAbsolute(configured)) throw unknown();
    if (action === "claim") {
      return await confirm(client, action) ? { ...base, availability: "installed" }
        : { ...base, availability: "busy", note: "Se mantuvo la otra instancia." };
    }
    const binary = tools.executable(client);
    if (!binary) return { ...base, availability: "missing", note: "Instala la CLI en una ubicación de confianza y vuelve a comprobar." };
    busy.add(client);
    let cwd: string | undefined;
    try {
      await mkdir(directory, { mode: 0o700, recursive: true });
      cwd = await mkdtemp(join(directory, "consulta-"));
      const run = cli(binary, executionEnv, cwd, NAME);
      const expected = managedLaunch(options, client);
      const profile = client === "claude" ? claudeFile : executionEnv.CODEX_HOME || join(home, ".codex");
      const receipt = { client, scope, fingerprint: createHash("sha256").update(JSON.stringify({ profile, expected })).digest("hex") };
      const path = join(directory, client + ".json");
      const read = async (): Promise<McpConnectionState> => {
        const found = await inspect(client, expected, run, claudeFile, NAME);
        const owned = isDeepStrictEqual(await jsonFile(path, 2048), receipt);
        if (owned && found !== "existing") await rm(path, { force: true });
        return { ...base, availability: "installed", registration: owned && found === "existing" ? "managed" : found };
      };
      const before = await read();
      if (action === "status") return before;
      const required = action === "connect" ? "absent" : "managed";
      if (before.registration !== required) return before;
      if (!await confirm(client, action)) return { ...before, note: "Operación cancelada. Se conservó el registro anterior." };
      const fresh = await read();
      if (fresh.registration !== required) return { ...fresh, note: "El registro cambió durante la confirmación." };
      const accepted = await run(command(client, action, expected, NAME)).then(() => true, () => false);
      const after = await read();
      if (!accepted) return { ...after, note: "La CLI no confirmó la operación. Se volvió a consultar el registro." };
      if (action === "connect" && after.registration === "existing") {
        const temp = path + "." + randomUUID();
        try {
          await writeFile(temp, JSON.stringify(receipt), { mode: 0o600, flag: "wx" });
          await rename(temp, path);
        } finally { await rm(temp, { force: true }); }
        return { ...after, registration: "managed" };
      }
      return after;
    } catch {
      throw unknown();
    } finally {
      busy.delete(client);
      if (cwd) await rm(cwd, { recursive: true, force: true });
    }
  };
}
