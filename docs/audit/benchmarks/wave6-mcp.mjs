// Ejecutar en una copia desechable con Node y tsx. --reference reproduce los cuatro pares originales.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { assertSafePorts } from "../../../scripts/safePorts.ts";
import { freePort, until } from "../../../scripts/benchmark/harness.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";

const reference = process.argv[2] === "--reference";
const pairs = reference ? 4 : 20;
const src = { command:process.execPath, args:["--import", import.meta.resolve("tsx"), resolve("src/server/mcp.ts")] };
const bundle = reference ? { command:process.execPath, args:[resolve("build/desktop/server/mcp.mjs")] }
  : await (await import("../../../src/server/mcpWeb.ts")).webMcpLaunch();
assert.ok(bundle, "Falta un MCP web vigente");
const port = await freePort();
assertSafePorts({ server:port });
const root = await mkdtemp(join(tmpdir(), "jav-mcp-"));
const env = { HOME:root, PATH:root, TMPDIR:tmpdir(), JAV_PRIVATE_DIR:join(root,"private"), JAV_DOCS_DIR:root, JAV_PORT:String(port),
  JAV_MCP_AUTOSTART:"0", JAV_WEB_IMPORT:"0", JAV_FONTS_OFFLINE:"1", JAV_SPAWN:"0" };
await writeFile(join(root, "startup.jav"), JSON.stringify(blankDocument("Inicio")));
const server = spawn(process.execPath, ["--import","tsx","src/server/main.ts", ...reference ? [] : ["--web-mcp"]], {
  env, stdio:["ignore","pipe","inherit"],
});
const closed = once(server, "close");
let output = "";
server.stdout.on("data", bytes => { output += bytes; });

async function sample(launch, i) {
  const client = new Client({ name:"audit", version:"1" });
  const profile = await mkdtemp(join(root, "client-"));
  const transport = new StdioClientTransport({ ...launch, env:{ ...env, ...launch.env, HOME:profile, JAV_PRIVATE_DIR:profile,
    JAV_ALLOWED_TOOLS:"jav_get_state", JAV_EXPORT_SANDBOX:"1", JAV_AGENT_NAME:"Prueba" + i } });
  const start = performance.now();
  try {
    await client.connect(transport);
    const init = performance.now() - start;
    const tools = await client.listTools();
    assert.deepEqual(tools.tools.map(t => t.name), ["jav_get_state"]);
    const list = performance.now() - start;
    const result = await client.callTool({ name:"jav_get_state", arguments:{ detail:"concise" } });
    const first = performance.now() - start;
    assert.ok(!result.isError);
    assert.equal(JSON.parse(result.content[0].text).document.id, "startup");
    return { i, pid:transport.pid, init, list, first };
  } finally {
    await client.close();
  }
}

const observations = [];
try {
  await until(async () => output.includes("Jav Design en"), 15000);
  const health = await fetch("http://127.0.0.1:" + port + "/api/health").then(r => r.json());
  assert.equal(health.pid, server.pid);
  for (let j=0; j<pairs; j++) for (const n of [1,5]) for (const kind of j%2 ? ["bundle","src"] : ["src","bundle"]) {
    const values = await Promise.all(Array.from({length:n}, (_,i) => sample(kind === "src" ? src : bundle, i)));
    assert.equal(new Set(values.map(v => v.pid)).size, n);
    observations.push({ j, n, kind, values });
  }
} finally {
  server.kill("SIGTERM");
  const timeout = setTimeout(() => server.kill("SIGKILL"), 6000);
  const [code] = await closed;
  clearTimeout(timeout);
  await rm(root, { recursive:true, force:true });
  assert.equal(code, 0);
}

function stats(times) {
  times.sort((a,b) => a-b);
  return { count:times.length, median:(times[times.length/2-1]+times[times.length/2])/2, p95:times[Math.ceil(times.length*.95)-1] };
}
const summary = [1,5].map(n => {
  const rows = kind => observations.filter(o => o.n===n && o.kind===kind).map(o => o.values.map(v => v.first));
  const src = stats(rows("src").flat()), bundle = stats(rows("bundle").flat());
  return { n, src, bundle, medianReduction:1-bundle.median/src.median, p95Change:bundle.p95/src.p95-1,
    lastClient:{ src:stats(rows("src").map(t => Math.max(...t))), bundle:stats(rows("bundle").map(t => Math.max(...t))) } };
});
console.log(JSON.stringify({ node:process.version, pairs, reference, summary, observations }, null, 2));
if (!reference && summary.some(s => s.medianReduction < .25 || s.p95Change > .05)) process.exitCode = 1;
