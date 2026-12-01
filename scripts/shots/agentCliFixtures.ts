import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * CLI simulados de Claude y Codex (delante en el PATH del servidor aislado): ui-shots nunca lanza modelos reales.
 * Leen el prompt por stdin, «trabajan» unos segundos (para ver la barra y los contornos en vivo) y terminan.
 */
export function writeFakeClis(dir: string, control: string) {
  mkdirSync(dir, { recursive: true });
  // Claude simulado en Node (spec 022): sin `FAKE_CONTROL` hace lo de siempre (8 s y una respuesta). Con él, un
  // estado puede pedir otra espera, lotes por RPC firmados como el agente (JAV_AGENT_NAME del --mcp-config, como
  // haría el MCP) y un registro de cada llamada (firma, stdin recortado) para comprobar lo que llegó.
  const claude = `#!/usr/bin/env node
const fs = require("fs");
let ctl = {};
try { ctl = JSON.parse(fs.readFileSync(${JSON.stringify(control)}, "utf8")); } catch {}
let input = "";
process.stdin.on("data", (d) => (input += d));
process.stdin.on("end", () => void main());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
async function main() {
  const args = process.argv.slice(2);
  let env = {};
  try { env = JSON.parse(args[args.indexOf("--mcp-config") + 1]).mcpServers["jav-design"].env; } catch {}
  const r = args.indexOf("--resume");
  const session = r >= 0 ? args[r + 1] : "shots-" + Date.now().toString(36);
  if (ctl.log) fs.appendFileSync(ctl.log, JSON.stringify({ agent: env.JAV_AGENT_NAME ?? "", resume: r >= 0, stdin: input.replace(/"data":"[^"]*"/g, '"data":"…"').slice(0, 6000) }) + "\\n");
  out({ type: "system", subtype: "init", session_id: session });
  for (const ops of ctl.batches ?? []) {
    await sleep(ctl.gap ?? 400);
    const res = await fetch("http://127.0.0.1:" + env.JAV_PORT + "/api/rpc", {
      method: "POST",
      headers: { "content-type": "application/json", "x-jav-client": "mcp" },
      body: JSON.stringify({ method: "batch", params: { ops, agent: env.JAV_AGENT_NAME, chat: true } }),
    }).then((x) => x.json()).catch((e) => ({ ok: false, error: String(e) }));
    if (ctl.log) fs.appendFileSync(ctl.log, JSON.stringify({ batch: res.ok === true, error: res.error }) + "\\n");
  }
  await sleep((ctl.sleep ?? 8) * 1000);
  const usage = { input_tokens: 1200, cache_creation_input_tokens: 2000, cache_read_input_tokens: 30000, output_tokens: 400 };
  out({ type: "assistant", message: { id: "msg_" + session, content: [{ type: "text", text: ctl.reply ?? "Simulado por ui-shots: no se lanzó ningún modelo." }], ...(ctl.batches ? { usage } : {}) }, session_id: session });
  out({ type: "result", subtype: "success", is_error: false, total_cost_usd: ctl.batches ? 0.03 : 0, session_id: session });
}
`;
  const codex = `#!/bin/sh\ncat > /dev/null\nsleep 8\n`;
  writeFileSync(join(dir, "claude"), claude, { mode: 0o755 });
  writeFileSync(join(dir, "codex"), codex, { mode: 0o755 });
}

