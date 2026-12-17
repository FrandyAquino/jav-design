import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createDesktopRegistration } from "../../desktop/mcpRegistration.ts";
import { managedLaunch } from "../../src/server/mcpInstance.ts";

const launch = { command: "/Mi Mac/Jav Design", args: ["/Mi Mac/server/mcp.mjs"], env: { ELECTRON_RUN_AS_NODE: "1" } };

async function fixture(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), "jav cli "));
  t.after(() => rm(home, { recursive: true, force: true }));
  const bin = join(home, ".local/bin");
  await mkdir(bin, { recursive: true });
  const config = { privateDir: join(home, "privado"), launch };
  let confirmed = true;
  const run = createDesktopRegistration({ ...config, home, env: { HOME: home, PATH: bin }, confirm: async () => confirmed });
  const path = join(home, "config.json");
  const stub = `#!${process.execPath}
const fs = require("node:fs"), path = process.env.HOME + "/config.json";
const args = process.argv.slice(2), action = args[1];
if (action === "get") {
  if (!fs.existsSync(path)) { console.error("Error: No MCP server named 'jav-design' found."); process.exit(1); }
  process.stdout.write(fs.readFileSync(path));
} else if (action === "add") {
  const env = {};
  for(let i=0;i<args.length;i++) if(args[i]==="--env") {
    const item = args[i+1], pos = item.indexOf("="); env[item.slice(0,pos)] = item.slice(pos+1);
  }
  const [command,...values] = args.slice(args.indexOf("--")+1);
  const transport = {type:"stdio",command,args:values,env,env_vars:[],cwd:null};
  fs.writeFileSync(path,JSON.stringify({name:"jav-design",enabled:true,transport}));
  if(fs.existsSync(process.env.HOME + "/interrupt")) process.exit(1);
} else if (action === "remove") fs.unlinkSync(path); else process.exit(1);`;
  await writeFile(join(bin, "codex"), stub, { mode: 0o700 });
  return { run, path, home, config, cancel: () => { confirmed = false; } };
}

test("alta con rutas con espacios, relectura, idempotencia y retirada de un registro propio", async t => {
  const { run, path } = await fixture(t);
  assert.equal((await run("claude", "status")).availability, "missing");
  assert.equal((await run("codex", "status")).registration, "absent");
  assert.equal((await run("codex", "connect")).registration, "managed");
  const saved = await readFile(path, "utf8");
  const config = JSON.parse(saved);
  assert.equal(config.transport.command, launch.command);
  assert.deepEqual(config.transport.args, launch.args);
  assert.equal(config.transport.env.JAV_ALLOWED_TOOLS, undefined);
  assert.equal((await run("codex", "connect")).registration, "managed");
  assert.equal(await readFile(path, "utf8"), saved);
  assert.equal((await run("codex", "disconnect")).registration, "absent");
});

test("cancelación y respuesta perdida tras guardar conservan una entrada sin atribuirse su propiedad", async t => {
  const canceled = await fixture(t);
  canceled.cancel();
  assert.equal((await canceled.run("codex", "connect")).registration, "absent");
  const { run, home, path } = await fixture(t);
  await writeFile(join(home, "interrupt"), "");
  assert.equal((await run("codex", "connect")).registration, "existing");
  assert.equal((await run("codex", "disconnect")).registration, "existing");
  assert.ok(await readFile(path));
});

test("no se pisa ni se retira un registro ajeno, equivalente o modificado", async t => {
  const { run, path, config } = await fixture(t);
  const write = (entry: object) => writeFile(path, JSON.stringify({ name: "jav-design", enabled: true, transport: { type: "stdio", ...entry } }));
  await write(managedLaunch(config, "codex"));
  assert.equal((await run("codex", "connect")).registration, "existing");
  assert.equal((await run("codex", "disconnect")).registration, "existing");
  await rm(path);
  assert.equal((await run("codex", "connect")).registration, "managed");
  for (const change of [{ command: "/tmp/otro" }, { env_vars: ["TOKEN"] }, { cwd: "/tmp" }]) {
    await write({ ...managedLaunch(config, "codex"), ...change });
    const before = await readFile(path, "utf8");
    assert.equal((await run("codex", "disconnect")).registration, "conflict");
    assert.equal((await run("codex", "connect")).registration, "conflict");
    assert.equal(await readFile(path, "utf8"), before);
  }
});

test("Claude no ejecuta mcp get sobre una entrada ajena", async t => {
  const { run, home } = await fixture(t);
  await writeFile(join(home, ".local/bin/claude"), "#!/bin/sh\n: > \"$HOME/ejecutado\"\n", { mode: 0o700 });
  await writeFile(join(home, ".claude.json"), JSON.stringify({ mcpServers: { "jav-design": { command: "/tmp/otro" } } }));
  assert.equal((await run("claude", "connect")).registration, "conflict");
  await assert.rejects(readFile(join(home, "ejecutado")), { code: "ENOENT" });
});
