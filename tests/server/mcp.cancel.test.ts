import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { tsxChildEnv } from "../helpers/childEnv.ts";
import { managedLaunch } from "../../src/server/mcpInstance.ts";
import { createMcpRegistration } from "../../src/server/mcpRegistration.ts";
import { createHttpHandler } from "../../src/server/http/router.ts";
import { DESIGN_ABORT } from "../../src/server/api/designContext.ts";

const launch = { command: process.execPath, args: ["--import", import.meta.resolve("tsx"), fileURLToPath(new URL("../../src/server/mcp.ts", import.meta.url))] };

/** RPC simulado: la primera captura espera hasta que la cancelen (como el puente del editor); la segunda responde. */
async function serve(t: TestContext) {
  const privateDir = await mkdtemp(join(tmpdir(), "jav-mcp-cancel-"));
  t.after(() => rm(privateDir, { recursive: true, force: true }));
  const config = { privateDir, launch };
  const registration = createMcpRegistration(config);
  const calls: { aborted: Promise<void>; started: number }[] = [];
  let release: (() => void) | undefined;
  const started = new Promise<void>(resolve => { release = resolve; });
  const handler = createHttpHandler({
    mcpRegistration: registration,
    access: { isAllowedHost: () => true },
    rpc: {
      async health() { return { ok: true }; },
      async getState() { return { document: { id: "d1" } }; },
      async getDesignContext(params: Record<PropertyKey, unknown>) {
        const signal = params[DESIGN_ABORT] as AbortSignal;
        if (calls.length > 0) return { capture: { status: "ok" }, call: calls.length + 1 };
        const aborted = new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
        calls.push({ aborted, started: Date.now() });
        release?.();
        // Sin cancelación esto ocupa el puente hasta su plazo.
        await Promise.race([aborted, new Promise(resolve => setTimeout(resolve, 20_000).unref())]);
        throw new Error("captura cancelada");
      },
    },
  } as unknown as Parameters<typeof createHttpHandler>[0]);
  const server = createServer(handler);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  t.after(async () => { server.closeAllConnections(); server.close(); await registration.dispose(); });
  await registration.start(address.port);
  return { config, registration, port: address.port, calls, started };
}

async function cancelThenRetry(t: TestContext, client: Client, ctx: Awaited<ReturnType<typeof serve>>, args: () => Promise<Record<string, unknown>>) {
  const controller = new AbortController();
  const first = client.callTool({ name: "jav_get_design_context", arguments: { ...await args(), capture: true } }, undefined, { signal: controller.signal });
  await ctx.started;
  controller.abort();
  await assert.rejects(first);
  const timer = new Promise<"vivo">(resolve => { const id = setTimeout(() => resolve("vivo"), 3000); t.after(() => clearTimeout(id)); });
  assert.notEqual(await Promise.race([ctx.calls[0]!.aborted.then(() => "cancelado" as const), timer]), "vivo", "la señal del RPC debe abortarse");
  const second = await client.callTool({ name: "jav_get_design_context", arguments: { ...await args(), capture: true } });
  assert.notEqual(second.isError, true);
  assert.match(JSON.stringify(second.content), /\\"call\\":2/);
}

test("cancelar jav_get_design_context por stdio directo cierra el RPC y permite otra captura", { timeout: 30_000 }, async t => {
  const ctx = await serve(t);
  const client = new Client({ name: "jav-test", version: "1" });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({ ...launch, env: { ...tsxChildEnv(), JAV_PORT: String(ctx.port) }, stderr: "pipe" }));
  await cancelThenRetry(t, client, ctx, async () => ({}));
});

test("cancelar jav_get_design_context por stdio administrado cierra el RPC y permite otra captura", { timeout: 30_000 }, async t => {
  const ctx = await serve(t);
  const client = new Client({ name: "jav-test", version: "1" });
  t.after(() => client.close());
  const managed = managedLaunch(ctx.config, "codex");
  await client.connect(new StdioClientTransport({ ...managed, env: { ...tsxChildEnv(), ...managed.env, JAV_PORT: "1" }, stderr: "pipe" }));
  const code = async () => ({ verificationCode: (await ctx.registration.request({ client: "codex", action: "prepare" }, false)).challenge!.code });
  await cancelThenRetry(t, client, ctx, code);
});
