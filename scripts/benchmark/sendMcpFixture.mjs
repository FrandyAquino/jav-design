import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

if (process.argv.includes("--version")) {
  console.log("jav-fixture");
  process.exit(0);
}

const args = process.argv.slice(2);
assert.ok(args.includes("--mcp-config"));
const spec = JSON.parse(args[args.indexOf("--mcp-config") + 1]).mcpServers["jav-design"];
assert.equal(spec.command, process.execPath);
assert.equal(spec.args.at(-1), fileURLToPath(new URL("../../src/server/mcp.ts", import.meta.url)));
assert.equal(spec.env.JAV_PORT, process.env.JAV_PORT);
// Claude Code resuelve las referencias de entorno antes de abrir el MCP por stdio.
for (const key of ["JAV_DIAGNOSTIC_TURN", "JAV_DELIVERY_TURN"]) {
  assert.equal(spec.env[key], "${" + key + "}");
  assert.equal(process.env[key]?.length, 36);
  assert.ok(!args.some(arg => arg.includes(process.env[key])));
  spec.env[key] = process.env[key];
}
for await (const _ of process.stdin) { /* Consumir sin guardar el encargo. */ }
appendFileSync(process.env.JAV_FRAME_FIXTURE_MARKER, "1\n");

const emit = event => console.log(JSON.stringify(event));
const session_id = "qa-local";
emit({ type: "system", subtype: "init", session_id });
await delay(Number(process.env.JAV_FRAME_FIXTURE_CONNECT_MS));
const client = new Client({ name: "jav-frame-fixture", version: "1" });
let seq = 0;
async function call(name, params) {
  const id = "fixture-" + ++seq;
  emit({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "mcp__jav-design__" + name }] } });
  const result = await client.callTool({ name, arguments: params });
  assert.ok(!result.isError);
}

try {
  await client.connect(new StdioClientTransport({ ...spec, env: { ...spec.env, JAV_MCP_AUTOSTART: "0" }, stderr: "ignore" }));
  const { tools } = await client.listTools();
  assert.ok(tools.some(tool => tool.name === "jav_get_state"));
  await call("jav_get_state", { detail: "concise" });
  const mode = process.env.JAV_FRAME_FIXTURE_MODE;
  if (mode === "noop") {
    await call("jav_batch_design", { ops: [{ op: "update", id: "fixture-anchor", props: { fill: "#333333" } }] });
  } else if (mode === "move") {
    await call("jav_batch_design", { ops: [{ op: "move", id: "fixture-frame", parent: "fixture-target" }] });
  } else if (mode === "foreign") {
    await delay(800);
  } else if (mode !== "read") {
    await call("jav_batch_design", { ops: [{ op: "insert", ...(mode === "offscreen" && { parent: "fixture-anchor" }), node: {
      id: "fixture-frame", type: "frame", layout: "none", x: mode === "offscreen" ? 20000 : 42, y: 42,
      width: 145, height: 96, fill: "#d521a8",
    } }] });
  }
  emit({ type: "assistant", message: { content: [{ type: "text", text: "Prueba local." }] } });
  emit({ type: "result", subtype: "success", is_error: false, session_id });
} finally {
  await client.close();
}
