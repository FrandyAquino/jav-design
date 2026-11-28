import assert from "node:assert/strict";
import { test } from "node:test";
import { delimiter, resolve } from "node:path";
import { MAX_SHELL_PATH, shellPathMessage } from "../../src/server/desktopIpc.ts";

test("solo un `jav:path` con texto de una línea, sin NUL y con tope cambia el PATH", () => {
  assert.equal(shellPathMessage({ type: "jav:path", path: "/opt/homebrew/bin:/usr/bin" }), "/opt/homebrew/bin:/usr/bin");
  for (const bad of [null, "jav:path", { type: "jav:shutdown" }, { type: "jav:path" }, { type: "jav:path", path: 3 }, { type: "jav:path", path: "" },
    { type: "jav:path", path: "/a\0/b" }, { type: "jav:path", path: "/a\n/b" }, { type: "jav:path", path: "/a".repeat(MAX_SHELL_PATH) }]) {
    assert.equal(shellPathMessage(bad), null, JSON.stringify(bad));
  }
});

test("el PATH recibido conserva solo entradas absolutas: una vacía o relativa buscaría binarios en la carpeta actual", () => {
  const abs = (p: string) => resolve(p);
  const join = (...parts: string[]) => parts.join(delimiter);
  assert.equal(shellPathMessage({ type: "jav:path", path: join(abs("/opt/bin"), "", ".", "bin", abs("/usr/bin")) }), join(abs("/opt/bin"), abs("/usr/bin")));
  assert.equal(shellPathMessage({ type: "jav:path", path: join(".", "bin", "") }), null);
});
