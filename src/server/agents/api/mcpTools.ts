// Herramientas de un turno por API (Sprint 7 · R3): el mismo MCP de Jav que reciben los CLI, lanzado por stdio con
// el mismo entorno (`JAV_ALLOWED_TOOLS`, `JAV_EXPORT_SANDBOX`, `JAV_AGENT_NAME`… de `cli.ts · mcpEnv`), así que
// todas sus llamadas van al RPC con `chat: true` y pasan las mismas guardas (zonas, solo lectura, permisos de
// assets). Además, aquí se rechaza **antes de ejecutar** cualquier herramienta que no esté en la lista del turno:
// el modelo podría pedir una que no se le ofreció. No hay shell ni herramientas genéricas: solo `jav_*`.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { ImageInput, ToolSpec } from "../../../core/agents/api/types.ts";
import type { McpLaunch } from "../cli.ts";

export interface ToolCallOutcome {
  ok: boolean;
  text: string;
  images: ImageInput[];
}

export interface ToolSession {
  tools: ToolSpec[];
  /** Ejecuta una herramienta ya comprobada contra la lista del turno. */
  call(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<ToolCallOutcome>;
  /** Cierra el MCP (y mata su proceso). Idempotente. */
  close(): Promise<void>;
  /** Pid del proceso del MCP (para comprobar que se cierra). */
  pid?: number | null;
}

export interface ToolSessionInput {
  mcp: McpLaunch;
  /** Entorno del MCP (`mcpEnv` de `cli.ts`): sin claves; se suma al mínimo del SDK (HOME, PATH, SHELL…). */
  env: Record<string, string>;
  allowed: readonly string[];
  cwd: string;
}

export type ToolSessionFactory = (input: ToolSessionInput) => Promise<ToolSession>;

/** Topes de lo que vuelve al modelo por llamada. */
export const TOOL_LIMITS = { textChars: 100_000, images: 4, imageBase64: 6 * 1024 * 1024, callMs: 180_000, description: 2000 } as const;
const IMAGE_MIME = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const NAME = /^jav_[a-z0-9_]{1,60}$/;

/** Contenido MCP → texto e imágenes acotados (lo que no es texto ni imagen admitida se describe, no se reenvía). */
export function toolOutcome(result: unknown): ToolCallOutcome {
  const r = (result ?? {}) as { content?: unknown; isError?: unknown };
  const parts: string[] = [];
  const notes: string[] = [];
  const images: ImageInput[] = [];
  for (const c of Array.isArray(r.content) ? r.content : []) {
    const item = c as Record<string, unknown>;
    if (item?.type === "text" && typeof item.text === "string") parts.push(item.text);
    else if (item?.type === "image" && typeof item.data === "string" && typeof item.mimeType === "string" && IMAGE_MIME.has(item.mimeType)) {
      if (images.length < TOOL_LIMITS.images && item.data.length <= TOOL_LIMITS.imageBase64) images.push({ mediaType: item.mimeType, data: item.data });
      else notes.push("[imagen omitida: demasiado grande o demasiadas]");
    }
  }
  let text = parts.join("\n");
  if (text.length > TOOL_LIMITS.textChars) text = `${text.slice(0, TOOL_LIMITS.textChars)}\n[recortado: ${text.length - TOOL_LIMITS.textChars} caracteres más]`;
  if (notes.length) text = [text, ...new Set(notes)].filter(Boolean).join("\n");
  return { ok: r.isError !== true, text, images };
}

/** Sesión real con el SDK de MCP: un proceso por turno, cerrado siempre al acabar o al cancelar. */
export const createMcpToolSession: ToolSessionFactory = async (input) => {
  const transport = new StdioClientTransport({ command: input.mcp.command, args: input.mcp.args, env: input.env, cwd: input.cwd, stderr: "ignore" });
  const client = new Client({ name: "jav-api-agent", version: "1.0.0" });
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await client.close().catch(() => {});
    await transport.close().catch(() => {});
  };
  try {
    await client.connect(transport);
    const allowed = new Set(input.allowed);
    const tools: ToolSpec[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const res = await client.listTools(cursor ? { cursor } : {});
      for (const t of res.tools) {
        if (!allowed.has(t.name) || !NAME.test(t.name)) continue;
        tools.push({ name: t.name, description: String(t.description ?? "").slice(0, TOOL_LIMITS.description), schema: (t.inputSchema ?? { type: "object" }) as Record<string, unknown> });
      }
      cursor = res.nextCursor;
      if (!cursor) break;
    }
    return {
      tools,
      pid: transport.pid,
      async call(name, args, signal) {
        if (!allowed.has(name)) return { ok: false, text: `La herramienta ${name.slice(0, 64)} no está permitida en este turno.`, images: [] };
        const result = await client.callTool({ name, arguments: args }, undefined, { signal, timeout: TOOL_LIMITS.callMs });
        return toolOutcome(result);
      },
      close,
    };
  } catch (err) {
    await close();
    throw err;
  }
};
