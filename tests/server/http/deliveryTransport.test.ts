import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createMcpToolSession } from "../../../src/server/agents/api/mcpTools.ts";
import { DELIVERY_TURN_ENV, DELIVERY_TURN_HEADER } from "../../../src/server/api/deliveryCall.ts";
import { createAccessPolicy } from "../../../src/server/http/access.ts";
import { createHttpHandler } from "../../../src/server/http/router.ts";
import { APPROVED, AUDIT, deliveryFixture, SHOT } from "../../helpers/deliveryReuse.ts";

test("MCP stdio lleva la identidad del turno por HTTP; los argumentos y el editor no pueden aportarla", { timeout: 15_000 }, async t => {
  const fixture = await deliveryFixture();
  const { store, attachments, rpc } = fixture;
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await fixture.close();
  });
  const { port } = server.address() as { port: number };
  server.on("request", createHttpHandler({
    access: createAccessPolicy(port, null), rpc, store, attachments, dist: store.dir,
    fonts: { css: async () => ({ reason: "offline" }), file: async () => null },
  }));
  const runReads = async (turn: Awaited<ReturnType<typeof fixture.begin>>) => {
    const tools = ["jav_screenshot", "jav_audit_design"];
    const session = await createMcpToolSession({
      mcp: { command: process.execPath, args: ["--import", import.meta.resolve("tsx"), fileURLToPath(new URL("../../../src/server/mcp.ts", import.meta.url))] },
      cwd: store.dir, allowed: tools, env: {
        JAV_PORT: String(port), JAV_AGENT_NAME: turn.agent, JAV_ALLOWED_TOOLS: tools.join(","),
        JAV_MCP_AUTOSTART: "0", [DELIVERY_TURN_ENV]: turn.call.token!,
      },
    });
    try {
      const screenshot = await session.call("jav_screenshot", SHOT, turn.call.signal);
      const audit = await session.call("jav_audit_design", AUDIT, turn.call.signal);
      assert.equal(screenshot.ok, true, screenshot.text);
      assert.equal(audit.ok, true, audit.text);
      assert.equal(screenshot.images.length, 1);
      return { screenshot, audit };
    } finally { await session.close(); }
  };
  const designer = await fixture.begin({ provider: "claude" });
  const config = JSON.parse(designer.args[designer.args.indexOf("--mcp-config") + 1]!);
  assert.equal(config.mcpServers["jav-design"].env[DELIVERY_TURN_ENV], "${" + DELIVERY_TURN_ENV + "}");
  assert.ok(designer.args.every(arg => !arg.includes(designer.call.token!)));
  await fixture.edit(designer.agent);
  const original = await runReads(designer);
  const critic = await fixture.finish(designer);
  assert.equal(critic.role, "critic");
  const base = `http://127.0.0.1:${port}`;
  for (const [headers, params] of [
    [{ "x-jav-client": "mcp" }, { ...SHOT, [DELIVERY_TURN_HEADER]: critic.call.token }],
    [{ "x-jav-client": "editor", origin: base, [DELIVERY_TURN_HEADER]: critic.call.token! }, SHOT],
  ] as const) {
    const response = await fetch(`${base}/api/rpc`, {
      method: "POST", headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ method: "screenshot", params: { ...params, agent: critic.agent, chat: true } }),
    });
    assert.equal((await response.json() as { ok: boolean }).ok, true);
  }
  assert.equal(fixture.reads.length, 2);
  assert.deepEqual(await runReads(critic), original);
  assert.deepEqual(fixture.state.physical, { screenshot: 3, auditDesign: 1 }, "solo las llamadas ajenas renderizan de nuevo");
  assert.equal(fixture.reads.length, 4);
  await fixture.finish(critic, APPROVED);
  assert.equal(critic.thread.items.at(-1)?.text, "El Crítico aprobó el diseño");
});
