import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { unsafePort } from "../../scripts/safePorts.ts";
import { isExternalOnly, TOOL_NAMES } from "../../src/core/agents/tools.ts";
import { buildWebMcp, webMcpLaunch, webMcpPath } from "../../src/server/mcpWeb.ts";
import { tsxChildEnv } from "../helpers/childEnv.ts";

const repo = resolve(import.meta.dirname, "../..");

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "jav-mcp-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "scripts"));
  for (const file of ["package.json", "package-lock.json", "tsconfig.json", "scripts/build-mcp.ts"]) {
    copyFileSync(join(repo, file), join(root, file));
  }
  cpSync(join(repo, "src/server"), join(root, "src/server"), { recursive: true });
  for (const dir of ["node_modules", "src/core"]) symlinkSync(join(repo, dir), join(root, dir), "junction");
  return root;
}

test("el MCP web rechaza artefactos ajenos, enlaces y cambios después de seleccionar el lanzador", async t => {
  const root = fixture(t);
  const entry = join(root, "src/server/mcp.ts");
  const dependency = join(root, "src/server/dependency.ts");
  writeFileSync(entry, 'import { value } from "./dependency.ts"; console.log(value, import.meta.url.endsWith(".mjs"));');
  writeFileSync(dependency, 'export const value = "inicial";');
  assert.equal(await webMcpLaunch(root), undefined);
  await buildWebMcp(root);
  const launch = await webMcpLaunch(root);
  assert.ok(launch);
  const run = () => execFileSync(launch.command, launch.args, {
    cwd: tmpdir(), env: { ...tsxChildEnv(), HOME: root, JAV_MCP_AUTOSTART: "0" }, encoding: "utf8", timeout: 15_000,
  }).trim();
  assert.equal(run(), "inicial true");
  writeFileSync(dependency, 'export const value = "vigente";');
  assert.equal(await webMcpLaunch(root), undefined);
  assert.equal(run(), "vigente false");
  writeFileSync(dependency, 'export const value = "inicial";');
  const lock = join(root, "package-lock.json");
  const original = readFileSync(lock);
  writeFileSync(lock, Buffer.concat([original, Buffer.from(" ")]));
  assert.equal(await webMcpLaunch(root), undefined);
  assert.equal(run(), "inicial false");
  writeFileSync(lock, original);
  const file = webMcpPath(root);
  const contents = readFileSync(file);
  writeFileSync(file, Buffer.concat([contents, Buffer.from('\nthrow Error("no ejecutar");')]));
  assert.equal(await webMcpLaunch(root), undefined);
  assert.equal(run(), "inicial false");
  writeFileSync(file, contents);
  renameSync(join(root, "build"), join(root, "other"));
  symlinkSync(join(root, "other"), join(root, "build"), "junction");
  assert.equal(await webMcpLaunch(root), undefined);
  assert.equal(run(), "inicial false");
  assert.equal(await webMcpLaunch(root, true), undefined);
  await assert.rejects(buildWebMcp(root), /Directorio/);
});

test("la selección de entrada de un paquete se vuelve a comprobar en cada proceso", async t => {
  const root = fixture(t);
  const pkg = join(root, "src/node_modules/fixture");
  mkdirSync(pkg, {recursive:true});
  const manifest = (file:string) => writeFileSync(join(pkg, "package.json"), JSON.stringify({type:"module", exports:"./" + file}));
  manifest("one.js");
  writeFileSync(join(pkg, "one.js"), 'export const value = 1;');
  writeFileSync(join(pkg, "two.js"), 'export const value = 2;');
  writeFileSync(join(root, "src/server/mcp.ts"), 'import {value} from "fixture"; console.log(value);');
  const launch = await webMcpLaunch(root, true);
  assert.ok(launch);
  const run = () => execFileSync(launch.command, launch.args, {cwd:tmpdir(), env:tsxChildEnv(), encoding:"utf8", timeout:15000}).trim();
  assert.equal(run(), "1");
  manifest("two.js");
  assert.equal(run(), "2");
  assert.equal(await webMcpLaunch(root), undefined);
  manifest("one.js");
  const closer = join(root, "src/server/node_modules/fixture");
  mkdirSync(closer, {recursive:true});
  writeFileSync(join(closer, "package.json"), JSON.stringify({type:"module",exports:"./three.js"}));
  writeFileSync(join(closer, "three.js"), "export const value = 3;");
  assert.equal(run(), "3", "una dependencia nueva más próxima invalida el paquete anterior");
});

test("MCP web y fuentes mantienen catálogo, límites, firma, permisos de turno y cancelación", { timeout: 30_000 }, async t => {
  const root = fixture(t);
  await buildWebMcp(root);
  const bundle = await webMcpLaunch(root);
  assert.ok(bundle);
  const source = { command:process.execPath, args:["--import", import.meta.resolve("tsx"), join(root, "src/server/mcp.ts")] };
  const server = createServer((req, res) => {
    if (req.url === "/api/health") return res.end("{}");
    let body = "";
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      const request = JSON.parse(body);
      if (request.method === "getNodes") {
        res.once("close", () => server.emit("cancelled"));
        server.emit("pending");
      } else {
        res.end(JSON.stringify({ ok: true, result: request }));
      }
    });
  });
  t.after(() => { server.close(); server.closeAllConnections(); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const port = address.port;
  assert.equal(unsafePort({ server: port }), null);

  const clients: Client[] = [];
  const pids = new Set<number>();
  t.after(async () => { for (const client of clients) await client.close(); });
  async function connect(launch: typeof source, name: string, tools: string) {
    const client = new Client({ name: "test", version: "1" });
    clients.push(client);
    const transport = new StdioClientTransport({ ...launch, cwd: tmpdir(), stderr: "ignore", env: {
      ...tsxChildEnv(), HOME:root, JAV_MCP_AUTOSTART:"0", JAV_PORT:String(port),
      JAV_ALLOWED_TOOLS:tools, JAV_AGENT_NAME:name, JAV_EXPORT_SANDBOX:"1",
    } });
    await client.connect(transport);
    assert.ok(transport.pid && !pids.has(transport.pid));
    pids.add(transport.pid);
    return client;
  }

  const catalog = TOOL_NAMES.join(",");
  const fromSource = await connect(source, "Uno", catalog);
  const fromBundle = await connect(bundle, "Dos", catalog);
  const listed = await fromBundle.listTools();
  assert.deepEqual(listed, await fromSource.listTools());
  assert.deepEqual(listed.tools.map(tool => tool.name).sort(), TOOL_NAMES.filter(name => !isExternalOnly(name)).sort());
  const restricted = await connect(bundle, "Tres", "jav_get_state,jav_spawn_agents");
  assert.deepEqual((await restricted.listTools()).tools.map(tool => tool.name), ["jav_get_state"]);
  assert.ok((await restricted.callTool({ name:"jav_search_nodes", arguments:{} })).isError);
  for (const [client, name] of [[fromSource, "Uno"], [fromBundle, "Dos"], [restricted, "Tres"]] as const) {
    const response = await client.callTool({ name:"jav_get_state", arguments:{ agent:"otro", chat:false, detail:"concise" } });
    const content = response.content as { text:string }[];
    assert.deepEqual(JSON.parse(content[0]!.text), { method:"getState", params:{ agent:name, chat:true, detail:"concise" } });
    if (client === restricted) continue;
    const controller = new AbortController();
    const pending = once(server, "pending");
    const cancelled = once(server, "cancelled");
    const reading = client.callTool({ name:"jav_get_nodes", arguments:{} }, undefined, { signal:controller.signal });
    await pending;
    controller.abort();
    await assert.rejects(reading);
    await cancelled;
  }
  for (const client of clients) await client.close();
  for (const pid of pids) assert.throws(() => process.kill(pid, 0), /ESRCH/);
});
