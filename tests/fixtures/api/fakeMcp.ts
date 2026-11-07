// MCP mínimo para probar `mcpTools.ts`: tres herramientas jav_* y una que no lo es. `jav_env` devuelve los nombres
// (no valores) de su entorno; `jav_get_state` devuelve una imagen.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({ name: "fake-jav", version: "1.0.0" });
const calls: string[] = [];
server.registerTool("jav_get_state", { description: "estado", inputSchema: { docId: z.string().optional() } }, async () => {
  calls.push("jav_get_state");
  return { content: [{ type: "text", text: "estado" }, { type: "image", data: "QUJD", mimeType: "image/png" }] };
});
server.registerTool("jav_env", { description: "entorno" }, async () => ({ content: [{ type: "text", text: Object.keys(process.env).sort().join(",") }] }));
server.registerTool("jav_calls", { description: "llamadas" }, async () => ({ content: [{ type: "text", text: calls.join(",") }] }));
server.registerTool("shell", { description: "no debería verse" }, async () => {
  calls.push("shell");
  return { content: [{ type: "text", text: "nunca" }] };
});
await server.connect(new StdioServerTransport());
