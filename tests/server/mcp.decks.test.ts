import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { toolsFor } from "../../src/core/agents/settings.ts";
import { createRpc } from "../../src/server/api/rpc.ts";
import { DocStore } from "../../src/server/storage/documents.ts";
import { AttachmentStore } from "../../src/server/storage/attachments.ts";
import { createHttpHandler } from "../../src/server/http/router.ts";
import { createAccessPolicy } from "../../src/server/http/access.ts";
import { tsxChildEnv } from "../helpers/childEnv.ts";

test("deck: MCP stdio real → HTTP → RPC → commit y permisos del catálogo, sin proveedor", { timeout: 20_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "jav-deck-mcp-"));
  const store = new DocStore(dir); await store.init();
  const docId = await store.create("MCP deck", "blank"); await store.activate(docId);
  let closeClient = async () => {};
  let closeServer = async () => {};
  t.after(async () => {
    await closeClient(); await closeServer(); await store.flush(); await rm(dir, { recursive: true, force: true });
  });
  const attachments = new AttachmentStore(dir);
  const rpc = createRpc(store, { connected: () => false, request: async () => ({}) }, attachments);
  let handler: ReturnType<typeof createHttpHandler>;
  const server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  closeServer = async () => { server.closeAllConnections(); await new Promise<void>((r) => server.close(() => r())); };
  const port = (server.address() as AddressInfo).port;
  handler = createHttpHandler({
    access: createAccessPolicy(port, null), rpc, store, attachments,
    fonts: { css: async () => ({ reason: "offline" }), file: async () => null }, dist: join(dir, "dist"),
  });
  const tsx = fileURLToPath(import.meta.resolve("tsx/cli"));
  const mcp = fileURLToPath(new URL("../../src/server/mcp.ts", import.meta.url));
  const allowed = toolsFor({ level: "design", export: false, remoteImages: false }, "designer", false);
  assert.ok(allowed.includes("jav_create_deck"));
  assert.ok(!toolsFor({ level: "read", export: false, remoteImages: false }, "designer", false).includes("jav_create_deck"));
  assert.ok(!toolsFor({ level: "design", export: false, remoteImages: false }, "critic", false).includes("jav_create_deck"));
  assert.ok(!toolsFor({ level: "design", export: false, remoteImages: false }, "designer", true).includes("jav_create_deck"));
  const client = new Client({ name: "deck-test", version: "1.0.0" });
  const transport = new StdioClientTransport({ command: process.execPath, args: [tsx, mcp], env: {
    ...tsxChildEnv(), JAV_PORT: String(port), JAV_ALLOWED_TOOLS: allowed.join(","), JAV_AGENT_NAME: "Nova · Diseñador", JAV_MCP_AUTOSTART: "0",
  }, stderr: "pipe" });
  closeClient = () => client.close();
  await client.connect(transport);
  const listed = (await client.listTools()).tools;
  assert.equal(listed.filter((tool) => tool.name === "jav_create_deck").length, 1);
  const result = await client.callTool({ name: "jav_create_deck", arguments: {
    docId, page: (await store.get()).pages[0]!.id, x: 0, y: 0,
    deck: { style: "editorial", slides: [{ template: "portada", title: "Una propuesta" }, { template: "cierre", title: "Decidir el siguiente paso" }] },
  } });
  assert.notEqual(result.isError, true, JSON.stringify(result.content));
  assert.equal((await store.get()).pages[0]!.children.length, 2);
  assert.equal(store.activity.at(-1)!.agent, "Nova · Diseñador");
  assert.equal(store.undo(docId, "Tú"), true);
  assert.equal((await store.get()).pages[0]!.children.length, 0);
});
