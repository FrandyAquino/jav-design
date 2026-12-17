import { delimiter, isAbsolute } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DesktopMcpRequest, McpConnectionState } from "../core/agents/mcpConnections.ts";

/**
 * Fase 5 · mensajes del proceso principal de Electron al servidor por el canal IPC de `spawn`. Solo los envía el
 * padre (nadie más puede escribir en ese canal); aun así se validan antes de tocar el entorno.
 */

/** Tope del PATH recibido: holgado para cualquier PATH real, pequeño frente a un mensaje accidental. */
export const MAX_SHELL_PATH = 32 * 1024;

/**
 * `{ type: "jav:path", path }` → el PATH (texto de una línea, sin NUL y con tope) con solo entradas absolutas: una
 * vacía o relativa pondría la carpeta actual del servidor en la búsqueda de `claude`, `codex` y `npm`. Cualquier
 * otra cosa, o ninguna entrada absoluta → `null`.
 */
export function shellPathMessage(message: unknown): string | null {
  if (!message || typeof message !== "object") return null;
  const { type, path } = message as { type?: unknown; path?: unknown };
  if (type !== "jav:path" || typeof path !== "string") return null;
  if (!path || path.length > MAX_SHELL_PATH || /[\0\r\n]/.test(path)) return null;
  const entries = path.split(delimiter).filter((entry) => entry !== "" && isAbsolute(entry));
  return entries.length ? entries.join(delimiter) : null;
}

/** Spec 066 · F4-T4: 32 bytes aleatorios en base64url sin relleno (43 caracteres). */
export const CAPTURE_TOKEN_CHARS = 43;

/** ¿Es exactamente un token de captura (32 bytes en base64url canónico)? */
export function isCaptureToken(token: unknown): token is string {
  if (typeof token !== "string" || token.length !== CAPTURE_TOKEN_CHARS || !/^[A-Za-z0-9_-]+$/.test(token)) return false;
  const bytes = Buffer.from(token, "base64url");
  return bytes.length === 32 && bytes.toString("base64url") === token;
}

/**
 * `{ type: "jav:captureToken", token }` (forma exacta, sin más claves) → el token del puente de captura del
 * escritorio (spec 066 · D13, C9; F4-T4); cualquier otra cosa → `null`. Llega por el canal IPC de `spawn`, nunca por
 * el entorno (`ps eww` lo vería): un token nuevo por intento de conexión, que el puente gasta al usarse.
 */
export function captureTokenMessage(message: unknown): string | null {
  if (!message || typeof message !== "object" || Array.isArray(message)) return null;
  const keys = Object.keys(message);
  if (keys.length !== 2 || !keys.includes("type") || !keys.includes("token")) return null;
  const { type, token } = message as { type?: unknown; token?: unknown };
  return type === "jav:captureToken" && isCaptureToken(token) ? token : null;
}

const McpReply = z.strictObject({
  type: z.literal("jav:mcp-result"),
  ref: z.uuid(),
  state: z.strictObject({
    client: z.enum(["codex", "claude"]),
    scope: z.literal("user"),
    availability: z.enum(["installed", "missing", "assisted", "busy"]),
    registration: z.enum(["unknown", "absent", "existing", "managed", "conflict"]),
    note: z.string().max(512).optional(),
  }).optional(),
});

/** Solo el padre de Electron puede contestar a una solicitud nativa. No se reenvía si se pierde la respuesta. */
export function createDesktopMcpChannel() {
  const pending = new Map<string, (state?: McpConnectionState) => void>();
  function receive(message: unknown) {
    const reply = McpReply.safeParse(message);
    if (reply.success) pending.get(reply.data.ref)?.(reply.data.state);
  }
  function request(client: DesktopMcpRequest["client"], action: DesktopMcpRequest["action"]) {
    return new Promise<McpConnectionState>((resolve, reject) => {
      if (!process.send || !process.connected || pending.size >= 4) return reject(new Error("El puente de escritorio no está disponible."));
      const ref = randomUUID();
      const timeout = setTimeout(() => finish(), 80_000);
      function finish(state?: McpConnectionState) {
        clearTimeout(timeout);
        pending.delete(ref);
        if (state?.client === client) resolve(state);
        else reject(new Error("No se pudo confirmar el registro. Vuelve a consultar su estado."));
      }
      pending.set(ref, finish);
      try { process.send({ type: "jav:mcp", ref, client, action } satisfies DesktopMcpRequest, (e: Error | null) => { if (e) finish(); }); }
      catch { finish(); }
    });
  }
  return { receive, request, dispose: () => { for (const finish of pending.values()) finish(); } };
}
