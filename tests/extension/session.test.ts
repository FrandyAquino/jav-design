import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionEnv } from "../../extension/src/session.ts";

test("el servidor de la sesión no hereda claves ni JAV_* del host", () => {
  const env = sessionEnv(
    { PATH: "/bin", HOME: "/h", OPENAI_API_KEY: "sk-x", ANTHROPIC_API_KEY: "y", JAV_DOCS_DIR: "/real/documents", JAV_SPAWN: "1", VSCODE_PID: "1", ELECTRON_RUN_AS_NODE: "1" },
    { JAV_PORT: "5000" },
  );
  assert.deepEqual(env, { PATH: "/bin", HOME: "/h", JAV_PORT: "5000" });
});
