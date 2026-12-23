import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { toolsFor } from "../../src/core/agents/settings.ts";
import { encodePng } from "../../src/server/cli/png.ts";
import { createAccessPolicy } from "../../src/server/http/access.ts";
import { createHttpHandler } from "../../src/server/http/router.ts";
import { tsxChildEnv } from "../helpers/childEnv.ts";
import { reader, referenceDeliveryFixture } from "../helpers/referenceDelivery.ts";

test("el MCP del chat en solo lectura devuelve PNG y metadatos sin abrir el editor", { timeout: 20_000 }, async (t) => {
  const data = Buffer.from(encodePng({ width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]) })).toString("base64");
  const f = await referenceDeliveryFixture({ render: async () => ({ data, width: 1, height: 1, limitations: [] }) });
  const client = new Client({ name: "reference-test", version: "1.0.0" });
  let handle: ReturnType<typeof createHttpHandler>;
  const server = createServer((req, res) => void handle(req, res));
  t.after(async () => {
    try {
      await client.close();
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    } finally { await f.close(); }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  handle = createHttpHandler({
    access: createAccessPolicy(port, null), rpc: f.rpc, store: f.store, attachments: f.attachments,
    fonts: { css: async () => ({ reason: "offline" }), file: async () => null }, dist: join(f.dir, "dist"),
  });
  const allowed = toolsFor({ level: "read", export: false, remoteImages: false }, "designer", false);
  const tsx = fileURLToPath(import.meta.resolve("tsx/cli"));
  const mcp = fileURLToPath(new URL("../../src/server/mcp.ts", import.meta.url));
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [tsx, mcp], stderr: "pipe", env: {
    ...tsxChildEnv(), JAV_PORT: String(port), JAV_ALLOWED_TOOLS: allowed.join(","), JAV_AGENT_NAME: reader, JAV_MCP_AUTOSTART: "0",
  } }));
  const { tools } = await client.listTools();
  const listed = tools.find(tool => tool.name === "jav_get_reference");
  assert.equal(listed?.annotations?.readOnlyHint, true);
  assert.equal(listed?.annotations?.openWorldHint, false);
  assert.ok(!tools.some(tool => tool.name === "jav_import_kit"));
  const result = await client.callTool({ name: "jav_get_reference", arguments: { id: "rf-set", mode: "oscuro" } });
  assert.notEqual(result.isError, true, JSON.stringify(result.content));
  assert.ok(Array.isArray(result.content));
  assert.deepEqual(result.content[0], { type: "image", mimeType: "image/png", data });
  const metadata = JSON.parse(result.content[1].text);
  assert.equal(metadata.mode, "oscuro");
  assert.equal(metadata.structure.layout, "horizontal");
  assert.equal(metadata.verification, "canonical-reference-only");
  assert.ok(!Object.hasOwn(metadata, "data"));
  assert.equal(f.stats.commits, 0);
  assert.equal(f.stats.screenshotRenders, 0);
});
