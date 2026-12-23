/** Ejecutar en la raíz de una copia desechable, sin navegador, modelos ni datos de usuario. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { WebSocket } from "ws";
import { freePort, until } from "./scripts/benchmark/harness.ts";
import { assertSafePorts } from "./scripts/safePorts.ts";
import { blankDocument } from "./src/core/library/starter.ts";
import { applyOps } from "./src/core/operations/ops.ts";
import { connect } from "./src/editor/services/net.ts";
import { useEditor } from "./src/editor/state/store.ts";
import { framePresenceModel } from "./src/editor/features/teams/teamModel.ts";

const [, , version, mode] = process.argv;
assert.ok(["base", "candidate"].includes(version) && ["same", "named", "legacy"].includes(mode));
const dir = await mkdtemp(join(tmpdir(), "jav-s07-"));
const port = await freePort();
assertSafePorts({ server: port });
const host = "127.0.0.1:" + port;
const ids = ["a", "b"];
const { doc } = applyOps(blankDocument("Prueba"), ids.map((id, i) => ({ op: "insert", node: {
  type: "frame", id, x: i * 400, y: 10, width: 300, height: 500,
} })));
await writeFile(join(dir, "doc.jav"), JSON.stringify(doc));
const env = { HOME: dir, PATH: dir, TMPDIR: tmpdir(), JAV_PORT: String(port), JAV_DOCS_DIR: dir,
  JAV_PRIVATE_DIR: join(dir, "private"), JAV_SPAWN: "0", JAV_WEB_IMPORT: "0", JAV_FONTS_OFFLINE: "1",
  JAV_MCP_AUTOSTART: "0", ...(mode === "legacy" ? { JAV_MCP_PRESENCE_SESSION: "0" } : {}) };
const server = spawn(process.execPath, ["--import", "tsx", "src/server/main.ts"], { env, stdio: ["ignore", "pipe", "inherit"] });
const done = once(server, "close");
let output = "";
server.stdout.on("data", chunk => { output += chunk; });
const clients = ids.map(id => new Client({ name: "prueba-" + id, version: "1" }));
let dispose, unsubscribe;
const deadline = setTimeout(() => server.kill("SIGKILL"), 60000);
try {
  await until(async () => output.includes("Jav Design en"), 15000);
  globalThis.location = { protocol: "http:", host };
  globalThis.WebSocket = class extends WebSocket {
    constructor(url) { super(url, { origin: "http://" + host }); }
  };
  dispose = connect();
  await until(async () => useEditor.getState().docId === "doc", 5000);
  await Promise.all(clients.map((client, i) => client.connect(new StdioClientTransport({
    command: process.execPath, args: ["--import", import.meta.resolve("tsx"), resolve("src/server/mcp.ts")],
    env: { ...env, ...(mode === "named" ? { JAV_AGENT_NAME: "Prueba " + i } : {}) }, stderr: "inherit",
  }))));
  const changed = new Map(), sessions = new Set(), samples = [];
  let events = 0;
  unsubscribe = useEditor.subscribe((state, prev) => {
    if (state.presence === prev.presence) return;
    for (const [key, p] of Object.entries(state.presence)) if (prev.presence[key] !== p) {
      events++;
      if (p.sessionId) sessions.add(p.sessionId);
      changed.get(p.frameId)?.(performance.now());
    }
  });
  const marks = () => {
    const state = useEditor.getState();
    return framePresenceModel([], {}, state.presence, {}, state.docId, state.pageId, Date.now()).map(p => [p.frameId, p.name]).sort();
  };
  const two = mode === "named" || (version === "candidate" && mode !== "legacy");
  for (let i = -2; i < 30; i++) {
    await Promise.all(clients.map(async (client, j) => {
      const frameId = ids[j];
      const start = performance.now();
      const receipt = new Promise(resolve => changed.set(frameId, resolve));
      const response = await client.callTool({ name: "jav_get_nodes", arguments: { docId: "doc", ids: [frameId] } });
      assert.ok(!response.isError, JSON.stringify(response.content));
      const end = await Promise.race([receipt, new Promise((_, reject) => setTimeout(() => reject(Error("Sin presencia")), 2500).unref())]);
      if (i >= 0) samples.push(end - start);
    }));
    assert.equal(marks().length, two ? 2 : 1);
    if (two) assert.deepEqual(marks().map(([id]) => id), ids);
  }
  assert.equal(events, 64);
  assert.equal(sessions.size, version === "candidate" && mode !== "legacy" ? 2 : 0);
  const sorted = samples.toSorted((a, b) => a - b);
  const p = q => sorted[Math.ceil(sorted.length * q) - 1];
  console.log(JSON.stringify({ version, mode, events, sessions: sessions.size, marks: marks(),
    callToStoreMs: { n: samples.length, p50: p(.5), p95: p(.95), max: p(1), samples } }));
} finally {
  unsubscribe?.();
  dispose?.();
  await Promise.allSettled(clients.map(client => client.close()));
  if (server.exitCode === null && !server.signalCode) server.kill("SIGTERM");
  await done;
  clearTimeout(deadline);
  await rm(dir, { recursive: true, force: true });
}
