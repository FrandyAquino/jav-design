/** En la raíz de una copia desechable. Servidor, HTTP y WS reales. El editor responde con un doble sin raster. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { WebSocket } from "ws";
import { assertSafePorts } from "./scripts/safePorts.ts";
import { freePort, until } from "./scripts/benchmark/harness.ts";
import { blankDocument } from "./src/core/library/starter.ts";
import { applyOps } from "./src/core/operations/ops.ts";

const version = process.argv[2];
assert.ok(["base", "candidate"].includes(version));
const modern = version === "candidate";
const port = await freePort();
assertSafePorts({ server: port });
const url = "http://127.0.0.1:" + port;
const dir = await mkdtemp(join(tmpdir(), "jav-scan-"));
const ids = Array.from({ length: 14 }, (_, i) => "f" + i);
const { doc } = applyOps(blankDocument("S10"), ids.map((id, index) => ({ op: "insert", node: {
  type: "frame", id, width: 100, height: 200, name: index < 5 ? "Tarjeta" : "Otro", x: index * 120, y: 0,
  children: [{ id: id + "-text", type: "text", text: "Ejemplo" }],
} })));
await writeFile(join(dir, "doc.jav"), JSON.stringify(doc));
const child = spawn(process.execPath, ["--import", "tsx", "src/server/main.ts"], {
  stdio: ["ignore","pipe","inherit"], env: { HOME: dir, PATH: dir, TMPDIR: tmpdir(), JAV_PRIVATE_DIR: join(dir,"private"),
    JAV_DOCS_DIR: dir, JAV_PORT: String(port), JAV_FONTS_OFFLINE: "1", JAV_WEB_IMPORT: "0", JAV_SPAWN: "0" },
});
const closed = once(child,"close");
const deadline = setTimeout(() => child.kill("SIGKILL"), 50000);
let output = "";
child.stdout.on("data", b => { output += b; });
const sockets = [];
const connect = async subscribe => {
  const ws = new WebSocket(url + "/ws", { origin: url });
  sockets.push(ws);
  const events = [];
  ws.on("message", bytes => {
    const at = performance.now(), message = JSON.parse(String(bytes));
    if (["presence","screenshot","screenshot:cancel","doc"].includes(message.type)) events.push({ ...message, at });
  });
  await once(ws, "open");
  if (subscribe) ws.send(JSON.stringify({ type: "doc:subscribe", protocol: 1, scans: 1 }));
  await until(async () => events.some(e => e.type === "doc"), 5000, 5);
  return { ws, events };
};
const call = (method, params, signal = globalThis.AbortSignal.timeout(5000)) => fetch(url + "/api/rpc", {
  method:"POST", signal, headers: { "x-jav-client":"mcp", "content-type":"application/json" },
  body: JSON.stringify({ method, params: { docId:"doc", agent:"Prueba", ...params } }),
}).then(r => r.json());
try {
  await until(async () => output.includes("Jav Design en"), 15000);
  const legacy = await connect(false), { ws, events } = await connect(true);
  const entries = () => events.filter(e => e.type === "presence");
  const wait = async n => until(async () => entries().length >= n, 3000, 2);
  const reads = [];
  for (const [method, params] of [["searchNodes", {query:"Tarjeta"}],["searchNodes",{query:"NoExiste"}],
    ["getNodes",{}],["getNodes",{ids:ids.slice(0,1)}],["getNodes",{ids:ids.slice(0,5)}],["getNodes",{ids:ids.slice(0,12)}]]) {
    events.length = 0;
    const response = await call(method,params);
    assert.ok(response.ok);
    await wait(modern ? 2 : 1);
    const frames = entries().at(-1).entry.frameIds;
    reads.push({ method, hits:response.result.total ?? response.result.nodes.length, frames });
    assert.equal(frames.length, modern ? Math.min(12, reads.at(-1).hits) : params.ids?.length ?? 0);
  }
  const samples = [], calls = new Set();
  for (let i = -2; i < 30; i++) {
    events.length = 0;
    const start = performance.now();
    const pending = call("screenshot", { id: ids[(i + 2) % 5] });
    const request = await until(async () => events.find(e => e.type === "screenshot"), 3000, 1);
    assert.equal(entries().length, modern ? 1 : 0);
    await delay(35);
    ws.send(JSON.stringify({ type:"result",reqId:request.reqId,ok:true,data:{ data:"fixture",width:100,height:200 } }));
    assert.ok((await pending).ok);
    await wait(modern ? 2 : 1);
    const first = entries()[0], last = entries().at(-1);
    if (modern) {
      assert.ok(first.at <= request.at);
      assert.deepEqual(entries().map(e => e.entry.scan.phase), ["start","done"]);
      assert.equal(first.entry.scan.id, last.entry.scan.id);
      assert.ok(!calls.has(first.entry.scan.id));
      calls.add(first.entry.scan.id);
      assert.equal(last.entry.reading, false);
    }
    if (i >= 0) samples.push({ firstMs:first.at-start, bridgeMs:request.at-start, lastMs:last.at-start, id:first.entry.scan?.id });
  }
  await until(async () => legacy.events.filter(e => e.type === "presence").length === 38, 3000);
  assert.ok(legacy.events.filter(e => e.type === "presence").every(e => !e.entry.scan));
  const outcomes = [];
  for (const abort of [false,true]) {
    events.length = 0;
    const controller = new AbortController();
    const pending = call("screenshot",{id:"f0"},controller.signal).catch(() => null);
    const request = await until(async () => events.find(e => e.type === "screenshot"), 3000, 2);
    if (abort) controller.abort();
    else ws.send(JSON.stringify({type:"result",reqId:request.reqId,ok:false,error:"Fallo simulado"}));
    assert.ok(!(await pending)?.ok);
    if (modern) {
      await wait(2);
      if (abort) await until(async () => events.some(e => e.type === "screenshot:cancel"), 2000, 2);
      assert.equal(entries().at(-1).entry.frameId, undefined);
    }
    outcomes.push(entries().map(e => e.entry.scan?.phase));
  }
  assert.deepEqual(outcomes, modern ? [["start","error"],["start","cancelled"]] : [[],[]]);
  let mcpCancelled;
  if (modern) {
    const client = new Client({ name: "prueba", version: "1" });
    try {
      await client.connect(new StdioClientTransport({
        command: process.execPath, args: ["--import", import.meta.resolve("tsx"), "src/server/mcp.ts"],
        env: { HOME: dir, PATH: dir, TMPDIR: tmpdir(), JAV_PORT: String(port), JAV_MCP_AUTOSTART: "0" }, stderr: "inherit",
      }));
      events.length = 0;
      const controller = new AbortController();
      const request = client.callTool({ name: "jav_screenshot", arguments: { id:"f0" } }, undefined, { signal:controller.signal }).catch(() => null);
      await until(async () => events.some(e => e.type === "screenshot"), 4000, 2);
      controller.abort();
      await request;
      await wait(2);
      await until(async () => events.some(e => e.type === "screenshot:cancel"), 2000, 2);
      mcpCancelled = entries().map(e => e.entry.scan.phase);
      assert.deepEqual(mcpCancelled, ["start","cancelled"]);
      assert.equal(entries()[0].entry.scan.id,entries()[1].entry.scan.id);
    } finally { await client.close(); }
  }
  const sorted = samples.map(s => s.firstMs).sort((a,b) => a-b);
  console.log(JSON.stringify({version,reads,outcomes,mcpCancelled,legacySuccesses:38,holdMs:35,firstMs:{n:30,p50:sorted[14],p95:sorted[28],max:sorted[29]},samples}));
} finally {
  for (const ws of sockets) ws.terminate();
  child.kill("SIGTERM");
  await closed;
  clearTimeout(deadline);
  await rm(dir, {recursive:true,force:true});
}
