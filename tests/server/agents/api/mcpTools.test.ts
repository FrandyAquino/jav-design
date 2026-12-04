import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createMcpToolSession, toolOutcome, TOOL_LIMITS } from "../../../../src/server/agents/api/mcpTools.ts";
import { tsxChildEnv } from "../../../helpers/childEnv.ts";

const fixture = fileURLToPath(new URL("../../../fixtures/api/fakeMcp.ts", import.meta.url));
const tsx = fileURLToPath(import.meta.resolve("tsx/cli"));

test("MCP por stdio: solo las herramientas del turno, entorno mínimo y el proceso muere al cerrar", { timeout: 30_000 }, async () => {
  process.env.JAV_TEST_SECRET_KEY = "no-debe-llegar";
  try {
    const session = await createMcpToolSession({
      mcp: { command: process.execPath, args: [tsx, fixture] },
      env: { ...tsxChildEnv(), JAV_ALLOWED_TOOLS: "jav_get_state,jav_env,jav_calls,shell" },
      allowed: ["jav_get_state", "jav_env", "jav_calls", "shell"],
      cwd: process.cwd(),
    });
    // `shell` no es jav_*: nunca se ofrece aunque esté en la lista.
    assert.deepEqual(session.tools.map((t) => t.name).sort(), ["jav_calls", "jav_env", "jav_get_state"]);
    const state = await session.call("jav_get_state", {}, new AbortController().signal);
    assert.deepEqual(state, { ok: true, text: "estado", images: [{ mediaType: "image/png", data: "QUJD" }] });
    const env = (await session.call("jav_env", {}, new AbortController().signal)).text.split(",");
    assert.ok(env.includes("JAV_ALLOWED_TOOLS"));
    assert.ok(!env.includes("JAV_TEST_SECRET_KEY"), "el MCP no hereda el entorno del servidor");
    await session.close();
    await session.close();
  } finally {
    delete process.env.JAV_TEST_SECRET_KEY;
  }
});

test("MCP: una herramienta fuera de la lista se rechaza sin ejecutarse", { timeout: 30_000 }, async () => {
  const session = await createMcpToolSession({ mcp: { command: process.execPath, args: [tsx, fixture] }, env: tsxChildEnv(), allowed: ["jav_calls"], cwd: process.cwd() });
  try {
    const refused = await session.call("jav_get_state", {}, new AbortController().signal);
    assert.equal(refused.ok, false);
    assert.match(refused.text, /no está permitida/);
    assert.equal((await session.call("jav_calls", {}, new AbortController().signal)).text, "");
  } finally {
    await session.close();
  }
});

test("MCP: cerrar mata el proceso hijo", { timeout: 30_000 }, async () => {
  const session = await createMcpToolSession({ mcp: { command: process.execPath, args: [tsx, fixture] }, env: tsxChildEnv(), allowed: ["jav_calls"], cwd: process.cwd() });
  const pid = session.pid!;
  assert.ok(pid > 0);
  process.kill(pid, 0);
  await session.close();
  assert.throws(() => process.kill(pid, 0), /ESRCH/, "el proceso del MCP ya no existe");
  await assert.rejects(session.call("jav_calls", {}, new AbortController().signal));
});

test("toolOutcome: recorta texto e imágenes y respeta isError", () => {
  const big = "x".repeat(TOOL_LIMITS.textChars + 10);
  const out = toolOutcome({ isError: true, content: [{ type: "text", text: big }, ...Array.from({ length: 6 }, () => ({ type: "image", data: "QQ==", mimeType: "image/png" })), { type: "image", data: "QQ==", mimeType: "text/html" }, { type: "resource", resource: {} }] });
  assert.equal(out.ok, false);
  assert.equal(out.images.length, TOOL_LIMITS.images);
  assert.match(out.text, /recortado: 10 caracteres más/);
  assert.match(out.text, /imagen omitida/);
});
