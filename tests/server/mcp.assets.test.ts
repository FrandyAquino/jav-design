import assert from "node:assert/strict";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { toolsFor } from "../../src/core/agents/settings.ts";

const MCP = fileURLToPath(new URL("../../src/server/mcp.ts", import.meta.url));
const TSX = fileURLToPath(import.meta.resolve("tsx/cli"));
const NET = ["jav_generate_image", "jav_stock_photo"];
const LOCAL = ["jav_remove_background", "jav_vectorize", "jav_import_svg"];

test("assets MCP por stdio: lista cerrada por rol y llamadas firmadas sin salir del servidor local", { timeout: 30_000 }, async (t) => {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const http = createServer(async (req, res) => {
    if (req.url === "/api/health") {
      res.end("ok");
      return;
    }
    assert.equal(req.url, "/api/rpc");
    assert.equal(req.headers["x-jav-client"], "mcp");
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    calls.push(JSON.parse(Buffer.concat(chunks).toString()));
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ ok: true, result: { id: "resultado", warnings: [] } }));
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve, reject) => http.close((err) => err ? reject(err) : resolve())));
  const address = http.address();
  assert.ok(address && typeof address !== "string");

  // No se hereda process.env: ni claves ni configuración del servidor real.
  // El SDK no hereda TMPDIR: tsx debe usar el temporal privado de la comprobación,
  // también bajo sandbox, en vez de intentar crear su pipe en /tmp.
  const env = { JAV_PORT: String(address.port), JAV_AGENT_NAME: "Prueba · Diseñador", JAV_EXPORT_SANDBOX: "1", ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}) };
  async function connect(allowed: string[] | undefined) {
    const client = new Client({ name: "assets-test", version: "1.0.0" });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [TSX, MCP],
      env: { ...env, ...(allowed === undefined ? {} : { JAV_ALLOWED_TOOLS: allowed.join(",") }) },
      stderr: "pipe",
    });
    t.after(() => client.close());
    await client.connect(transport);
    return client;
  }

  const permissions = { level: "design", assets: true, export: false, remoteImages: false } as const;
  const cases = [
    { name: "Crítico", tools: toolsFor(permissions, "critic", false), local: false, net: false },
    { name: "Plan", tools: toolsFor(permissions, "designer", true), local: false, net: false },
    { name: "Grupo", tools: toolsFor(permissions, "designer", false, true), local: true, net: false },
    { name: "Sin permiso", tools: toolsFor({ ...permissions, assets: false }, "designer", false), local: true, net: false },
    { name: "Permitido", tools: toolsFor(permissions, "designer", false), local: true, net: true },
  ];
  for (const c of cases) {
    const client = await connect(c.tools);
    try {
      const names = (await client.listTools()).tools.map((tool) => tool.name);
      for (const name of NET) assert.equal(names.includes(name), c.net, `${c.name}: ${name}`);
      for (const name of LOCAL) assert.equal(names.includes(name), c.local, `${c.name}: ${name}`);
      if (!c.net) {
        const before = calls.length;
        const denied = await client.callTool({ name: "jav_generate_image", arguments: { prompt: "Prueba" } }).catch(() => ({ isError: true }));
        assert.equal(denied.isError, true);
        assert.equal(calls.length, before, "herramienta desactivada no llega al RPC");
      } else {
        const requests = [
          { name: NET[0]!, method: "generateImage", args: { prompt: "Prueba", provider: "local", docId: "destino" } },
          { name: NET[1]!, method: "stockPhoto", args: { action: "search", query: "montaña" } },
          { name: LOCAL[0]!, method: "removeBackground", args: { id: "foto" } },
          { name: LOCAL[1]!, method: "vectorize", args: { id: "foto", colors: 3 } },
        ];
        for (const r of requests) {
          const result = await client.callTool({ name: r.name, arguments: r.args });
          assert.notEqual(result.isError, true);
          assert.deepEqual(calls.at(-1), { method: r.method, params: { ...r.args, agent: env.JAV_AGENT_NAME, noRemote: true, chat: true } });
        }
        const before = calls.length;
        const invalid = await client.callTool({ name: "jav_vectorize", arguments: { id: "foto", colors: 100 } }).catch(() => ({ isError: true }));
        assert.equal(invalid.isError, true);
        assert.equal(calls.length, before, "parámetros inválidos no llegan al RPC");
      }
    } finally {
      await client.close();
    }
  }
  const external = await connect(undefined);
  const names = (await external.listTools()).tools.map((tool) => tool.name);
  assert.ok([...NET, ...LOCAL].every((name) => names.includes(name)));
  await external.close();
});
