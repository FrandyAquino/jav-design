#!/usr/bin/env node
// FIXTURE (no es un agente real): imita el protocolo `claude -p --output-format stream-json` para probar `jav`
// sin cuentas ni red. Lee el encargo por stdin, toma JAV_PORT/JAV_AGENT_NAME del `--mcp-config` que le pasa el
// runner y, según FAKE_AGENT_MODE, edita el documento por el RPC (como haría el MCP), no hace nada, falla o se cuelga.
import { appendFileSync, writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
const mode = process.env.FAKE_AGENT_MODE ?? "edit";
const config = JSON.parse(argv[argv.indexOf("--mcp-config") + 1] ?? "{}");
const env = config.mcpServers?.["jav-design"]?.env ?? {};
const out = (ev) => process.stdout.write(`${JSON.stringify(ev)}\n`);
if (process.env.FAKE_AGENT_LOG) appendFileSync(process.env.FAKE_AGENT_LOG, `${JSON.stringify({ pid: process.pid, mode, argv: argv.filter((a) => !a.startsWith("{")) })}\n`);

let prompt = "";
for await (const chunk of process.stdin) prompt += chunk;
out({ type: "system", subtype: "init", session_id: "fake-session-1" });

if (mode === "hang") {
  if (process.env.FAKE_AGENT_PID) writeFileSync(process.env.FAKE_AGENT_PID, String(process.pid));
  setInterval(() => {}, 1 << 30);
} else if (mode === "error") {
  out({ type: "result", subtype: "error_during_execution", is_error: true, result: "fallo simulado del fixture", session_id: "fake-session-1" });
  process.exit(1);
} else {
  if (mode === "edit") {
    const res = await fetch(`http://127.0.0.1:${env.JAV_PORT}/api/rpc`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-jav-client": "fake-agent" },
      body: JSON.stringify({
        method: "batch",
        params: {
          agent: env.JAV_AGENT_NAME,
          chat: true,
          intent: "Fixture",
          ops: [{ op: "insert", node: { id: "fake-agent-badge", type: "rect", name: "Fixture", x: 360, y: 0, width: 120, height: 80, fill: "#16A34A" } }],
        },
      }),
    });
    const body = await res.json();
    if (!body.ok) {
      out({ type: "result", subtype: "error_during_execution", is_error: true, result: `batch: ${body.error}`, session_id: "fake-session-1" });
      process.exit(1);
    }
  }
  out({ type: "assistant", message: { content: [{ type: "text", text: `FIXTURE ${mode}: ${prompt.length} caracteres recibidos` }] } });
  out({ type: "result", subtype: "success", is_error: false, result: "ok", session_id: "fake-session-1", total_cost_usd: 0 });
}
