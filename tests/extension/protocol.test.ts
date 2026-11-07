import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_WEBVIEW_MESSAGE, parseWebviewMessage, unionOrigins } from "../../extension/src/protocol.ts";

const TOKEN = "t".repeat(32);
const WEBVIEW = "vscode-webview://0hpa70mga3l5pr62hrdja2b568aletsrekhgeb6266jhh5f5uovn";
const ready = { type: "ready", token: TOKEN, origin: WEBVIEW, ancestors: ["vscode-file://vscode-app"] };

test("acepta ready, save y frame-error con el token de la vista", () => {
  assert.deepEqual(parseWebviewMessage(ready, TOKEN), { ok: true, message: { type: "ready", origins: [WEBVIEW, "vscode-file://vscode-app"] } });
  assert.deepEqual(parseWebviewMessage({ type: "save", token: TOKEN }, TOKEN), { ok: true, message: { type: "save" } });
  assert.deepEqual(parseWebviewMessage({ type: "frame-error", token: TOKEN }, TOKEN), { ok: true, message: { type: "frame-error" } });
});

test("rechaza token ajeno, formas raras, orígenes inválidos y mensajes grandes", () => {
  const cases: [unknown, string][] = [
    [null, "shape"],
    ["ready", "shape"],
    [[], "shape"],
    [{ ...ready, token: "u".repeat(32) }, "token"],
    [{ type: "save" }, "token"],
    [{ type: "load", token: TOKEN }, "shape"],
    [{ type: "save", token: TOKEN, url: "https://evil.example" }, "shape"],
    [{ ...ready, extra: 1 }, "shape"],
    [{ ...ready, origin: "https://evil.example" }, "origins"],
    [{ ...ready, ancestors: ["http://127.0.0.1:4573"] }, "origins"],
    [{ ...ready, ancestors: [] }, "origins"],
    [{ type: "save", token: TOKEN, pad: "x".repeat(MAX_WEBVIEW_MESSAGE) }, "size"],
  ];
  for (const [raw, reason] of cases) assert.deepEqual(parseWebviewMessage(raw, TOKEN), { ok: false, reason }, JSON.stringify(raw)?.slice(0, 80));
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  assert.deepEqual(parseWebviewMessage(cyclic, TOKEN), { ok: false, reason: "shape" });
});

test("unionOrigins es estable y sin duplicados", () => {
  assert.deepEqual(unionOrigins([[WEBVIEW, "vscode-file://vscode-app"], ["vscode-file://vscode-app", WEBVIEW]]), ["vscode-file://vscode-app", WEBVIEW].sort());
  assert.deepEqual(unionOrigins([]), []);
});
