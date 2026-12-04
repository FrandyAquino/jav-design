import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { toolsFor } from "../../src/core/agents/settings.ts";
import { serializePptx } from "../../src/server/export/pptx.ts";
import { tsxChildEnv } from "../helpers/childEnv.ts";

// MCP stdio real, HTTP de fixture y HOME temporal; ningún proveedor ni directorio del usuario.
test("MCP PPTX: permiso, schema, formato, extensión incompatible y escritura sandbox", { timeout: 20000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "jav-mcp-pptx-"));
  const pptx = await serializePptx({ docId: "d", pageId: "p", revision: "r", documentHash: "a".repeat(64), warnings: [], slides: [{ id: "s", name: "Editable", width: 1280, height: 720, objects: [{ kind: "text", name: "Título", x: 10, y: 10, width: 100, height: 40, rotation: 0, opacity: 1, text: "Editable", fontFace: "Arial", fontSize: 20, color: "123456", bold: false, italic: false, align: "left" }] }] });
  let captures = 0;
  let last: Record<string, unknown> = {};
  const server = createServer((req, res) => {
    if (req.url === "/api/health") { res.end("{}"); return; }
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString()) as { method: string; params: Record<string, unknown> };
      captures++; last = body.params;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ok: true, result: { pptx: pptx.data.toString("base64"), pdf: Buffer.from("%PDF fixture").toString("base64"), pages: 1, scale: 2, warnings: [] } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const client = new Client({ name: "pptx-test", version: "1" });
  t.after(async () => { await client.close(); server.closeAllConnections(); await new Promise<void>((r) => server.close(() => r())); await rm(dir, { recursive: true, force: true }); });
  const permitted = toolsFor({ level: "design", export: true, remoteImages: false }, "designer", false);
  assert.ok(permitted.includes("jav_export_presentation"));
  assert.ok(!toolsFor({ level: "design", export: false, remoteImages: false }, "designer", false).includes("jav_export_presentation"));
  const transport = new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(import.meta.resolve("tsx/cli")), fileURLToPath(new URL("../../src/server/mcp.ts", import.meta.url))], env: { ...tsxChildEnv(), HOME: dir, JAV_PORT: String((server.address() as AddressInfo).port), JAV_MCP_AUTOSTART: "0", JAV_ALLOWED_TOOLS: "jav_export_presentation", JAV_AGENT_NAME: "Prueba" }, stderr: "pipe" });
  await client.connect(transport);
  const listed = (await client.listTools()).tools;
  assert.deepEqual(listed.map((tool) => tool.name), ["jav_export_presentation"]);
  const invalid = await client.callTool({ name: "jav_export_presentation", arguments: { format: "pptx", path: "wrong.pdf" } });
  assert.equal(invalid.isError, true); assert.equal(captures, 0);
  const out = await client.callTool({ name: "jav_export_presentation", arguments: { format: "pptx", path: "deck.pptx", includeNotes: true } });
  assert.notEqual(out.isError, true, JSON.stringify(out));
  assert.equal(last.format, "pptx"); assert.equal(last.includeNotes, true);
  assert.deepEqual(await readFile(join(dir, ".jav-design", "exports", "deck.pptx")), pptx.data);
  const second = await client.callTool({ name: "jav_export_presentation", arguments: { format: "pptx", path: "deck.pptx" } }); assert.equal(second.isError, true);
  const pdf = await client.callTool({ name: "jav_export_presentation", arguments: { path: "default.pdf" } }); assert.notEqual(pdf.isError, true); assert.equal(last.format, "pdf");
});
