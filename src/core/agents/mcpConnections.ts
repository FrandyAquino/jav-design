import { z } from "zod";

export const MCP_CLIENTS = ["codex", "claude", "t3"] as const;
export type McpClient = typeof MCP_CLIENTS[number];
export const MCP_CLIENT_NAMES: Record<McpClient, string> = { codex: "Codex CLI", claude: "Claude Code", t3: "T3" };

/** El alcance global se solicita explícitamente, nunca escribiendo el nombre de un proyecto. */
export const T3_ENVIRONMENT_SCOPE = "environment";
export const isT3Project = (id: string) => id !== T3_ENVIRONMENT_SCOPE && /^[\w.-]{1,128}$/.test(id);

export const McpConnectionRequestSchema = z.strictObject({
  client: z.enum(MCP_CLIENTS),
  action: z.enum(["status", "prepare", "connect", "disconnect", "verify", "claim"]),
  project: z.string().refine(isT3Project).optional(),
  allProjects: z.literal(true).optional(),
}).refine(r => {
  if (r.client !== "t3") return r.project === undefined && !r.allProjects;
  if (r.allProjects) return r.project === undefined;
  return r.action === "status" || !!r.project;
});

export type McpConnectionRequest = z.infer<typeof McpConnectionRequestSchema>;
export interface McpConnectionState {
  client: McpClient;
  scope: string;
  availability: "installed" | "missing" | "assisted" | "busy";
  canClaim?: boolean;
  registration: "unknown" | "absent" | "existing" | "managed" | "conflict";
  note?: string;
  instructions?: string;
  challenge?: { code: string; expires: number };
  verifiedAt?: number;
  capture?: "ready" | "unavailable";
}

/** El proceso principal solo acepta estas acciones. Ningún mensaje lleva rutas, argumentos o entorno. */
export const DesktopMcpRequestSchema = z.strictObject({
  type: z.literal("jav:mcp"),
  ref: z.uuid(),
  client: z.enum(["codex", "claude"]),
  action: z.enum(["status", "connect", "disconnect", "claim"]),
});
export type DesktopMcpRequest = z.infer<typeof DesktopMcpRequestSchema>;
