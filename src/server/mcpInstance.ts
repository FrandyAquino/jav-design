import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import type { IncomingHttpHeaders } from "node:http";
import { dirname, isAbsolute, resolve } from "node:path";
import { z } from "zod";
import type { McpLaunch } from "./agents/cli.ts";
import { MCP_CLIENTS, type McpClient } from "../core/agents/mcpConnections.ts";

type Options = { privateDir: string; launch: McpLaunch; instance?: string };
const Descriptor = z.strictObject({
  protocol: z.literal(1), instance: z.string().min(1).max(128), port: z.int().min(1).max(65535),
  pid: z.int().positive(), key: z.string().regex(/^[\w-]{43}$/),
});
type Instance = z.infer<typeof Descriptor>;
const Route = z.strictObject({
  client: z.enum([...MCP_CLIENTS, "cli"]), scope: z.string().regex(/^[\w.-]{1,128}$/),
  launcher: z.string().max(64),
});
type Route = z.infer<typeof Route>;
const Profile = z.strictObject({ file: z.string().refine(isAbsolute), route: Route });
const Proof = z.strictObject({ route: Route, at: z.int(), nonce: z.uuid(), signature: z.string().length(43) });
const closed = () => new Error("Abre Jav Design y vuelve a solicitar el diseño.");
const changed = () => new Error("Cambió la instancia de Jav Design. Abre una sesión nueva del cliente.");
const descriptorFile = (dir: string) => resolve(dir, "mcp", "instance.json");
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const decode = (value: string): unknown => JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
const launcherId = (launch: McpLaunch) => createHash("sha256").update(JSON.stringify(launch)).digest("hex");

/**
 * Lanzador del MCP empaquetado (el propio ejecutable de Electron como Node). Es la identidad que firma cada ruta
 * administrada (`launcherId`): el servidor la usa para verificar y el puente nativo para registrar, así que ambos lo
 * construyen aquí y nunca por separado. Igual en producción y Nightly: los separa la carpeta privada del perfil.
 */
export function packagedMcpLaunch(execPath: string, bundle: string): McpLaunch {
  return { command: execPath, args: [bundle], env: { ELECTRON_RUN_AS_NODE: "1" } };
}

/** El servidor de desarrollo puede reiniciarse mientras la app está cerrada. Su
 * descriptor no debe ocupar el del paquete. Un perfil explícito ya está aislado. */
export function mcpDirectory(root: string, kind: "desktop" | "source" | "cli", explicit?: string) {
  if (explicit?.trim() || kind === "desktop") return root;
  if (kind === "cli") {
    // La utilidad de Node puede atender ambos modos. Elige una vez, antes de
    // enviar datos. Nunca reintentes una operación contra otra instancia.
    const packaged = read(descriptorFile(root));
    if (packaged && active(packaged.pid)) return root;
  }
  return resolve(root, "development");
}

/** En la configuración solo se publica la ruta estable. La clave de cada arranque permanece en el perfil privado. */
export function mcpProfile(privateDir: string) {
  return encode({ file: descriptorFile(privateDir), route: { client: "cli", scope: "user", launcher: "" } });
}

export function managedLaunch({ privateDir, launch }: Options, client: McpClient, scope = "user") {
  const route = { client, scope, launcher: launcherId(launch) };
  return {
    command: launch.command, args: launch.args,
    env: { ...launch.env, JAV_MCP_PROFILE: encode({ file: descriptorFile(privateDir), route }) },
  };
}

function checkPrivate(path: string, directory: boolean) {
  const s = lstatSync(path);
  if (!(directory ? s.isDirectory() : s.isFile() && s.size < 2048) ||
      (process.platform !== "win32" && ((s.mode & 0o077) !== 0 || s.uid !== process.getuid?.()))) {
    throw new Error("El perfil MCP de Jav Design no es privado.");
  }
}

function read(file: string): Instance | undefined {
  try {
    checkPrivate(dirname(file), true);
    checkPrivate(file, false);
    return Descriptor.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw new Error("No se pudo validar el perfil privado de Jav Design.", { cause: error });
  }
}

/** La confirmación nativa puede quedar abierta mientras otra ventana asume el perfil. */
export function ownsMcpProfile(privateDir: string, pid: number): boolean {
  return read(descriptorFile(privateDir))?.pid === pid;
}

function active(pid: number) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; }
}

function sign(owner: Instance, ...data: unknown[]) {
  return createHmac("sha256", owner.key).update(JSON.stringify([owner.protocol, owner.instance, ...data])).digest("base64url");
}

/** La comprobación, el reemplazo y la retirada del descriptor forman una sola sección crítica. */
export function createMcpInstance({ privateDir, instance = randomUUID(), launch }: Options) {
  const file = descriptorFile(privateDir);
  const directory = dirname(file);
  const lock = file + ".lock";
  let owner: Instance | undefined;
  const used = new Map<string, number>();

  function locked<T>(operation: () => T) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    checkPrivate(directory, true);
    try { mkdirSync(lock, { mode: 0o700 }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const state = lstatSync(lock);
      // El candado es un directorio vacío. Solo recuperar el que sobrevivió a una salida abrupta.
      if (!state.isDirectory() || Date.now()-state.mtimeMs < 60_000) throw error;
      rmdirSync(lock);
      mkdirSync(lock,{mode:0o700});
    }
    try { return operation(); }
    finally { rmdirSync(lock); }
  }

  function start(port: number, replace = false) {
    return locked(() => {
      const current = read(file);
      if (current && current.key !== owner?.key && active(current.pid) && !replace) return false;
      const next = Descriptor.parse({ protocol: 1, instance, port, pid: process.pid, key: randomBytes(32).toString("base64url") });
      const tmp = file + "." + randomUUID();
      try {
        writeFileSync(tmp, JSON.stringify(next), { mode: 0o600, flag: "wx" });
        renameSync(tmp, file);
      } finally { rmSync(tmp, { force: true }); }
      owner = next;
      used.clear();
      return true;
    });
  }

  function current() {
    if (!owner) return;
    const descriptor = read(file);
    if (descriptor?.key === owner.key && descriptor.instance === owner.instance && descriptor.port === owner.port) return owner;
  }

  function dispose() {
    if (!owner) return;
    try { locked(() => { if (current()) rmSync(file, { force: true }); }); }
    catch { console.warn("[jav] No se pudo retirar el perfil de conexión. Se comprobará en el próximo inicio."); }
    finally { owner = undefined; used.clear(); }
  }

  function authorize(headers: IncomingHttpHeaders, method: string, params: Record<string, unknown>) {
    const owner = current();
    if (!owner) throw changed();
    const raw = headers["x-jav-proof"];
    const invalid = () => new Error("Prueba MCP no válida o caducada.");
    if (headers["x-jav-client"] !== "mcp-managed" || headers.origin !== undefined ||
        typeof raw !== "string" || raw.length > 1024 || !["getState", "getDesignContext"].includes(method)) throw invalid();
    let proof: z.infer<typeof Proof>;
    try { proof = Proof.parse(decode(raw)); }
    catch { throw invalid(); }
    const { at, nonce, route, signature } = proof;
    const now = Date.now();
    for (const [key, expiry] of used) if (expiry < now) used.delete(key);
    const expected = sign(owner, "request", at, nonce, route, method, params);
    if (Math.abs(now - at) > 30_000 || used.has(nonce) || used.size >= 1024 ||
        Buffer.byteLength(signature) !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected)) ||
        (route.client !== "cli" && route.launcher !== launcherId(launch)) ||
        (route.client !== "t3" && route.scope !== "user")) throw invalid();
    used.set(nonce, at + 30_000);
    return {
      route,
      receipt(result: unknown) {
        if (current() !== owner) throw changed();
        return sign(owner, "response", nonce, result);
      },
    };
  }

  return { start, current, dispose, authorize };
}

/** Jav respondió y rechazó la operación: el resultado es cierto (nada se aplicó). Cualquier otro error es incierto. */
export class JavRejected extends Error {}

/** Nunca sigue al servidor que ocupe el puerto anterior ni inicia un almacén propio. */
export function createMcpClient(profile: string) {
  let selected: z.infer<typeof Profile> | undefined;
  let initial: Instance | undefined;
  try { selected = Profile.parse(decode(profile)); initial = read(selected.file); }
  catch { /* La lista de herramientas sigue disponible para explicar el problema al primer uso. */ }

  function check() {
    if (!selected) throw closed();
    const now = read(selected.file);
    if (!now) throw closed();
    initial ??= now;
    if (initial.key !== now.key || initial.port !== now.port || initial.instance !== now.instance) throw changed();
    return { owner: initial, route: selected.route };
  }

  return {
    async call(method: string, params: Record<string, unknown> = {}, timeoutMs = 75_000, signal?: AbortSignal): Promise<unknown> {
      signal?.throwIfAborted();
      const { owner, route } = check();
      if (!["getState", "getDesignContext"].includes(method)) throw new Error("El perfil MCP solo permite leer el diseño.");
      const at = Date.now();
      const nonce = randomUUID();
      const signature = sign(owner, "request", at, nonce, route, method, params);
      const response = await fetch(`http://127.0.0.1:${owner.port}/api/rpc`, {
        method: "POST", redirect: "error", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
        headers: { "content-type": "application/json", "x-jav-client": "mcp-managed", "x-jav-proof": encode({ at, nonce, route, signature }) },
        body: JSON.stringify({ method, params }),
      }).catch(error => {
        if (signal?.aborted) throw new Error("Lectura de Jav Design cancelada.", { cause: error });
        if (error instanceof Error && error.name === "TimeoutError") throw new Error("La lectura de Jav Design agotó el plazo.", { cause: error });
        throw closed();
      });
      check();
      const body = await response.json() as { ok: boolean; result?: unknown; error?: string };
      if (!body.ok) throw new JavRejected(body.error ?? "Jav Design rechazó la lectura.");
      if (response.headers.get("x-jav-receipt") !== sign(owner, "response", nonce, body.result)) throw changed();
      return body.result;
    },
  };
}
