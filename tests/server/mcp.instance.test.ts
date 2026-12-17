import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, stat, utimes } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { WebSocket } from "ws";
import { tsxChildEnv } from "../helpers/childEnv.ts";
import { createMcpClient, createMcpInstance, mcpDirectory, mcpProfile, managedLaunch } from "../../src/server/mcpInstance.ts";
import { createMcpRegistration } from "../../src/server/mcpRegistration.ts";
import { T3_ENVIRONMENT_SCOPE } from "../../src/core/agents/mcpConnections.ts";
import { createHttpHandler } from "../../src/server/http/router.ts";
import { createEditorMessageHandler } from "../../src/server/editor/messages.ts";

const launch = { command: process.execPath, args: ["--import", import.meta.resolve("tsx"), fileURLToPath(new URL("../../src/server/mcp.ts", import.meta.url))] };
async function fixture(t: TestContext) {
  const privateDir = await mkdtemp(join(tmpdir(), "jav-mcp-"));
  t.after(() => rm(privateDir, { recursive: true, force: true }));
  return { privateDir, launch };
}

async function serve(t: TestContext, config: Awaited<ReturnType<typeof fixture>>) {
  const registration = createMcpRegistration(config);
  const handler = createHttpHandler({
    mcpRegistration: registration,
    access: { isAllowedHost: () => true },
    rpc: {
      async getState(params: unknown) { return { document: { id: "d1" }, editorConnected: true, params }; },
      async getDesignContext() { return { capture: { status: "unavailable" } }; },
      async batch() { throw new Error("no se debe ejecutar"); },
    },
  } as unknown as Parameters<typeof createHttpHandler>[0]);
  const server = createServer(handler);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  t.after(async () => { server.close(); await registration.dispose(); });
  await registration.start(address.port);
  return { registration, port: address.port };
}

test("la app y desarrollo conservan perfiles independientes aunque desarrollo se abra primero", async t => {
  const config = await fixture(t);
  const root = config.privateDir;
  const dev = mcpDirectory(root, "source");
  assert.notEqual(dev, root);
  assert.equal(mcpDirectory(root, "desktop"), root);
  assert.equal(mcpDirectory(root, "source", root), root);
  assert.equal(mcpDirectory(root, "cli", root), root);
  await serve(t, { ...config, privateDir: dev });
  assert.equal(mcpDirectory(root, "cli"), dev);
  const desktop = createMcpClient(managedLaunch(config, "t3", T3_ENVIRONMENT_SCOPE).env.JAV_MCP_PROFILE);
  await assert.rejects(desktop.call("getState"), /Abre Jav/);
  const { registration } = await serve(t, config);
  assert.ok(await desktop.call("getState"));
  assert.equal(mcpDirectory(root, "cli"), root);
  await registration.dispose();
  await assert.rejects(desktop.call("getState"), /Abre Jav/);
  assert.ok(await createMcpClient(mcpProfile(dev)).call("getState"));
});

test("una sesión abierta antes de Jav se vincula en su primera lectura",async t=>{
  const config = await fixture(t);
  const client = createMcpClient(mcpProfile(config.privateDir));
  await assert.rejects(client.call("getState"),/Abre/);
  await serve(t,config);
  assert.ok(await client.call("getState"));
});

test("un candado abandonado se recupera y una carrera de cierre no interrumpe el guardado",async t=>{
  const options=await fixture(t);
  const lock=join(options.privateDir,"mcp","instance.json.lock");
  await mkdir(lock,{recursive:true,mode:0o700});
  const past=new Date(Date.now()-120_000);
  await utimes(lock,past,past);
  const instance=createMcpInstance(options);
  assert.ok(instance.start(4812));
  await mkdir(lock,{mode:0o700});
  assert.doesNotThrow(()=>instance.dispose());
  assert.equal(instance.current(),undefined);
  assert.ok((await stat(lock)).isDirectory());
});

test("el perfil se fija al abrir la sesión y no sigue otro puerto tras reiniciar", async t => {
  const config = await fixture(t);
  const { registration: first } = await serve(t, config);
  if (process.platform !== "win32") assert.equal((await stat(join(config.privateDir, "mcp", "instance.json"))).mode & 0o777, 0o600);
  const profile = mcpProfile(config.privateDir);
  const old = createMcpClient(profile);
  assert.ok(await old.call("getState", {}));
  const second = await serve(t, config);
  assert.equal((await second.registration.request({ client: "codex", action: "status" }, false)).availability, "busy");
  await assert.rejects(second.registration.request({ client: "codex", action: "claim" }, false));
  await first.dispose();
  await assert.rejects(old.call("getState", {}), /[Aa]bre/);
  await second.registration.start(second.port);
  await first.dispose();
  await assert.rejects(old.call("getState", {}), /sesión/);
  assert.ok(await createMcpClient(profile).call("getState", {}));
});

test("comprobación de un solo uso para la sesión y el proyecto correctos, independiente de la captura", async t => {
  const config = await fixture(t);
  const { registration } = await serve(t, config);
  const project = "mi-proyecto";
  const request = { client: "t3", project };
  const initial = await registration.request({ ...request, action: "prepare" }, false);
  assert.match(initial.instructions!, /t3_mcp_servers_read/);
  assert.match(initial.instructions!, /t3_mcp_server_update/);
  const profile = (id: string) => managedLaunch(config, "t3", id).env.JAV_MCP_PROFILE;
  assert.ok(initial.challenge);
  const params = { verificationCode: initial.challenge.code };
  await assert.rejects(createMcpClient(profile("otro")).call("getState", params));
  const client = createMcpClient(profile(project));
  await assert.rejects(client.call("batch", {}));
  await assert.rejects(client.call("getDesignContext", params));
  const status = () => registration.request({ ...request, action: "status" }, false);
  assert.equal((await status()).verifiedAt, undefined);
  const result = await client.call("getState", { ...params, agent: "falso", chat: true }) as { params: Record<string, unknown> };
  assert.notEqual(result.params.agent, "falso");
  assert.equal(result.params.chat, undefined);
  assert.equal(result.params.verificationCode, undefined);
  await assert.rejects(client.call("getState", params));
  assert.ok((await status()).verifiedAt);
  assert.equal((await status()).capture, undefined);
  await client.call("getDesignContext", {});
  assert.equal((await status()).capture, "unavailable");
  assert.equal((await registration.request({ ...request, project: "otro", action: "status" }, false)).verifiedAt, undefined);
});

test("T3 global solo por solicitud explícita, sin projectId y con prueba separada del proyecto", async t => {
  const config = await fixture(t);
  const { registration } = await serve(t, config);
  const global = { client: "t3", action: "prepare", allProjects: true };
  for (const request of [
    { ...global, project: "uno" }, { ...global, client: "codex" }, { ...global, client: "claude" },
    { client: "t3", action: "prepare", project: T3_ENVIRONMENT_SCOPE },
  ]) await assert.rejects(registration.request(request, false), /no válida/);
  const local = { client: "t3", action: "prepare", project: "uno" };
  const project = await registration.request(local, false);
  const payload = (text: string) => JSON.parse(text.slice(text.indexOf("{")));
  assert.equal(payload(project.instructions!).projectId, local.project);
  const env = await registration.request(global, false);
  const launch = managedLaunch(config, "t3", T3_ENVIRONMENT_SCOPE);
  assert.deepEqual(payload(env.instructions!), { name: "jav-design", server: launch });
  assert.equal(env.scope, T3_ENVIRONMENT_SCOPE);
  const client = createMcpClient(launch.env.JAV_MCP_PROFILE);
  const projectClient = createMcpClient(managedLaunch(config, "t3", local.project).env.JAV_MCP_PROFILE);
  await assert.rejects(client.call("getState", { verificationCode: project.challenge!.code }));
  const proof = { verificationCode: env.challenge!.code };
  await assert.rejects(projectClient.call("getState", proof));
  await client.call("getState", proof);
  assert.ok((await registration.request({ client: "t3", action: "status" }, false)).verifiedAt);
  assert.equal((await registration.request({ ...local, action: "status" }, false)).verifiedAt, undefined);
  await assert.rejects(client.call("batch"));
});

test("el canal web solo asiste y el perfil administrado no cae al RPC manual si falta la prueba", async t => {
  const config = await fixture(t);
  const { registration, port } = await serve(t, config);
  for (const action of ["connect", "disconnect", "claim"]) {
    await assert.rejects(registration.request({ client: "claude", action }, false));
  }
  for (const request of [{ client: "t3", action: "prepare" }, { client: "codex", action: "connect", command: "/tmp/no" }]) {
    await assert.rejects(registration.request(request, true));
  }
  const response = await fetch(`http://127.0.0.1:${port}/api/rpc`, {
    method: "POST", headers: { "x-jav-client": "mcp-managed" }, body: JSON.stringify({ method: "getState" }),
  });
  assert.equal((await response.json() as { ok: boolean }).ok, false);
  const replies: { type: string; ref: string; ok: boolean }[] = [];
  const ws = { send: (raw: string) => replies.push(JSON.parse(raw)) } as unknown as WebSocket;
  const handle = createEditorMessageHandler({
    hub: { isNativeEditor: () => false }, rpc: {}, mcpRegistration: registration,
  } as unknown as Parameters<typeof createEditorMessageHandler>[0]);
  for (const action of ["status", "connect", "disconnect", "claim"]) {
    await handle(ws, { type: "mcp:request", ref: action, request: { client: "codex", action } });
  }
  assert.deepEqual(replies.map(r => [r.type, r.ref, r.ok]), [
    ["mcp:result", "status", true], ["mcp:result", "connect", false], ["mcp:result", "disconnect", false], ["mcp:result", "claim", false],
  ]);
});

test("el cliente stdio administrado solo anuncia lecturas y rechaza una prueba sustituida o caducada", { timeout: 20_000 }, async t => {
  const config = await fixture(t);
  const { registration } = await serve(t, config);
  const client = new Client({ name: "jav-test", version: "1" });
  t.after(() => client.close());
  const managed = managedLaunch(config, "codex");
  await client.connect(new StdioClientTransport({ ...managed, env: { ...tsxChildEnv(), ...managed.env, JAV_PORT: "1" }, stderr: "pipe" }));
  assert.deepEqual((await client.listTools()).tools.map(tool => tool.name).sort(), ["jav_get_design_context", "jav_get_state"]);
  const prepare = () => registration.request({ client: "codex", action: "prepare" }, false);
  const read = (verificationCode: string) => client.callTool({ name: "jav_get_state", arguments: { verificationCode } });
  const previous = await prepare();
  const current = await prepare();
  assert.equal((await read(previous.challenge!.code)).isError, true);
  assert.notEqual((await read(current.challenge!.code)).isError, true);
  const status = () => registration.request({ client: "codex", action: "status" }, false);
  assert.ok((await status()).verifiedAt);
  const expires = await prepare();
  const clock = t.mock.method(Date, "now", () => expires.challenge!.expires + 1);
  try {
    const stale = await status();
    assert.equal(stale.challenge, undefined);
    assert.equal(stale.verifiedAt, undefined);
  } finally { clock.mock.restore(); }
  assert.equal((await read(expires.challenge!.code)).isError, true);
});
