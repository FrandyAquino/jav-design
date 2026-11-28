import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_SHELL_PATH, shellPathMessage } from "../../src/server/desktopIpc.ts";

test("solo un `jav:path` con texto de una línea, sin NUL y con tope cambia el PATH", () => {
  assert.equal(shellPathMessage({ type: "jav:path", path: "/opt/homebrew/bin:/usr/bin" }), "/opt/homebrew/bin:/usr/bin");
  for (const bad of [null, "jav:path", { type: "jav:shutdown" }, { type: "jav:path" }, { type: "jav:path", path: 3 }, { type: "jav:path", path: "" },
    { type: "jav:path", path: "/a\0/b" }, { type: "jav:path", path: "/a\n/b" }, { type: "jav:path", path: "/a".repeat(MAX_SHELL_PATH) }]) {
    assert.equal(shellPathMessage(bad), null, JSON.stringify(bad));
  }
});
