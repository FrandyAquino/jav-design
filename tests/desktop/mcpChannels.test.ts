// Recorrido real de una conexión administrada por canal: el diálogo nativo registra con la CLI (falsa) la entrada que
// construye el puente, y un cliente con esa entrada lee del servidor, que verifica con su propio lanzador.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { channelIdentity, type DesktopChannel } from "../../desktop/channel.ts";
import { packagedMcpBundle } from "../../desktop/mcpBridge.ts";
import { createDesktopRegistration } from "../../desktop/mcpRegistration.ts";
import { createMcpClient, managedLaunch, packagedMcpLaunch } from "../../src/server/mcpInstance.ts";
import { createMcpRegistration } from "../../src/server/mcpRegistration.ts";
import { createHttpHandler } from "../../src/server/http/router.ts";

const exe = (c: DesktopChannel) => `/Applications/${channelIdentity(c).productName}.app/Contents/MacOS/${channelIdentity(c).productName}`;
const resources = (c: DesktopChannel) => `/Applications/${channelIdentity(c).productName}.app/Contents/Resources`;

async function serve(t: TestContext, privateDir: string, channel: DesktopChannel) {
  // Lo mismo que `server/main.ts`: `registeredMcp` con el ejecutable y `JAV_MCP_BUNDLE` del paquete.
  const registration = createMcpRegistration({ privateDir, launch: packagedMcpLaunch(exe(channel), packagedMcpBundle(resources(channel))) });
  const handler = createHttpHandler({
    mcpRegistration: registration,
    access: { isAllowedHost: () => true },
    rpc: { async getState() { return { channel }; }, async getDesignContext() { return {}; } },
  } as unknown as Parameters<typeof createHttpHandler>[0]);
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  t.after(async () => { server.close(); await registration.dispose(); });
  await registration.start(address.port);
}

async function register(t: TestContext, channel: DesktopChannel, privateDir: string) {
  const home = await mkdtemp(join(tmpdir(), "jav-mcp-canal-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const bin = join(home, ".local/bin");
  await mkdir(bin, { recursive: true });
  const name = channelIdentity(channel).mcpServerName;
  await writeFile(join(bin, "codex"), `#!${process.execPath}
const fs = require("node:fs"), path = process.env.HOME + "/config.json";
const args = process.argv.slice(2), action = args[1], name = ${JSON.stringify(name)};
if (action === "get") {
  if (!fs.existsSync(path) || args.at(-1) !== name) { console.error("Error: No MCP server named '" + args.at(-1) + "' found."); process.exit(1); }
  process.stdout.write(fs.readFileSync(path));
} else if (action === "add" && args[2] === name) {
  const env = {};
  for (let i = 0; i < args.length; i++) if (args[i] === "--env") { const v = args[i + 1], p = v.indexOf("="); env[v.slice(0, p)] = v.slice(p + 1); }
  const [command, ...values] = args.slice(args.indexOf("--") + 1);
  fs.writeFileSync(path, JSON.stringify({ name, enabled: true, transport: { type: "stdio", command, args: values, env, env_vars: [], cwd: null } }));
} else process.exit(1);`, { mode: 0o700 });
  // Lo mismo que `desktop/mcpBridge.ts` en la app empaquetada.
  const run = createDesktopRegistration({
    home, env: { HOME: home, PATH: bin }, privateDir, name, confirm: async () => true,
    launch: packagedMcpLaunch(exe(channel), packagedMcpBundle(resources(channel))),
  });
  assert.equal((await run("codex", "connect")).registration, "managed");
  const saved = JSON.parse(await readFile(join(home, "config.json"), "utf8")) as { name: string; transport: { env: Record<string, string> } };
  assert.equal(saved.name, name);
  return saved.transport.env.JAV_MCP_PROFILE!;
}

for (const channel of ["production", "nightly"] as const) {
  test(`${channel}: la conexión registrada desde su diálogo lee de su servidor`, async (t) => {
    const privateDir = await mkdtemp(join(tmpdir(), `jav-privado-${channel}-`));
    t.after(() => rm(privateDir, { recursive: true, force: true }));
    await serve(t, privateDir, channel);
    const profile = await register(t, channel, privateDir);
    assert.deepEqual(await createMcpClient(profile).call("getState"), { channel });
  });
}

test("una entrada de un canal no lee el servidor del otro", async (t) => {
  const prodDir = await mkdtemp(join(tmpdir(), "jav-privado-p-"));
  const nightDir = await mkdtemp(join(tmpdir(), "jav-privado-n-"));
  t.after(async () => { await rm(prodDir, { recursive: true, force: true }); await rm(nightDir, { recursive: true, force: true }); });
  await serve(t, prodDir, "production");
  const nightlyProfile = await register(t, "nightly", nightDir);
  await assert.rejects(createMcpClient(nightlyProfile).call("getState"), /Abre Jav/);
});

test("un lanzador distinto del que verifica el servidor (p. ej. con JAV_PORT) se rechaza", async (t) => {
  const privateDir = await mkdtemp(join(tmpdir(), "jav-privado-x-"));
  t.after(() => rm(privateDir, { recursive: true, force: true }));
  await serve(t, privateDir, "nightly");
  const launch = packagedMcpLaunch(exe("nightly"), packagedMcpBundle(resources("nightly")));
  const drifted = managedLaunch({ privateDir, launch: { ...launch, env: { ...launch.env, JAV_PORT: "4583" } } }, "codex");
  await assert.rejects(createMcpClient(drifted.env.JAV_MCP_PROFILE).call("getState"), /no válida/);
});
