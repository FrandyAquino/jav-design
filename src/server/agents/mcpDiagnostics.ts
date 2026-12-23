import { randomUUID } from "node:crypto";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import type { McpDiagnosticStage } from "../../core/agents/diagnosticEvents.ts";

/** Solo MCP del chat y solo una señal por hito. El tráfico diagnóstico no bloquea herramientas. */
export function mcpDiagnostics(base: string, token: string | undefined) {
  const transport = new StdioServerTransport();
  if (!token) return { transport, headers: () => ({}) as Record<string, string>, initialized: undefined };
  const headers = { "x-jav-client": "mcp", "x-jav-diagnostic-turn": token };
  const report = (phase: McpDiagnosticStage) => {
    void fetch(`${base}/api/mcp-diagnostic`, {
      method: "POST", headers: { ...headers, "x-jav-diagnostic-stage": phase }, signal: AbortSignal.timeout(1000),
    }).catch(() => {});
  };

  const send = transport.send.bind(transport), start = transport.start.bind(transport);
  let listRequest: string | number | undefined, listed = false, connected = false;
  transport.start = async () => {
    const receive = transport.onmessage;
    transport.onmessage = (message: JSONRPCMessage) => {
      if (!listed && "method" in message && message.method === "tools/list" && "id" in message) listRequest = message.id;
      receive?.(message);
    };
    await start();
  };
  transport.send = async (message) => {
    await send(message);
    if (!listed && listRequest !== undefined && "id" in message && message.id === listRequest && "result" in message) {
      listed = true;
      report("mcp-listed");
    }
  };
  return { transport, headers: (): Record<string, string> => ({ ...headers, "x-jav-diagnostic-call": randomUUID() }),
    initialized: () => {
      if (connected) return;
      connected = true;
      report("mcp-connected");
    } };
}
