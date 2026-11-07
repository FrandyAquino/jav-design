import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { frameAncestorsDirective, frameOriginsOf, isFrameAncestor } from "../../../src/server/ide/framePolicy.ts";
import { securityHeaders } from "../../../src/server/http/static.ts";

const WEBVIEW = "vscode-webview://1sv7g9ropqbjggpukeu227t1nkod60o8j2j4nfc4g8do7aqfll93";

test("solo orígenes de webview o del workbench pueden enmarcar", () => {
  assert.ok(isFrameAncestor(WEBVIEW));
  assert.ok(isFrameAncestor("vscode-file://vscode-app"));
  for (const bad of ["*", "vscode-webview:", "vscode-webview://", "vscode-webview://ABC", "vscode-webview://a b", "http://127.0.0.1:4573", "https://evil.example", "vscode-file://otra", "'self'", `${WEBVIEW};script-src *`, 5, null]) {
    assert.equal(isFrameAncestor(bad), false, String(bad));
  }
});

test("frameOriginsOf exige origen de webview y ancestros válidos", () => {
  assert.deepEqual(frameOriginsOf(WEBVIEW, ["vscode-file://vscode-app"]), [WEBVIEW, "vscode-file://vscode-app"]);
  assert.deepEqual(frameOriginsOf(WEBVIEW, [WEBVIEW, "vscode-file://vscode-app"]), [WEBVIEW, "vscode-file://vscode-app"]);
  assert.equal(frameOriginsOf("vscode-file://vscode-app", []), null);
  assert.equal(frameOriginsOf(WEBVIEW, []), null);
  assert.equal(frameOriginsOf(WEBVIEW, ["https://evil.example"]), null);
  assert.equal(frameOriginsOf(WEBVIEW, "vscode-file://vscode-app"), null);
  assert.equal(frameOriginsOf(WEBVIEW, Array(9).fill("vscode-file://vscode-app")), null);
});

test("la directiva es 'none' por defecto y descarta lo que no sea válido", () => {
  assert.equal(frameAncestorsDirective(undefined), "'none'");
  assert.equal(frameAncestorsDirective([]), "'none'");
  assert.equal(frameAncestorsDirective(["https://evil.example", "*"]), "'none'");
  assert.equal(frameAncestorsDirective([WEBVIEW, "*", "vscode-file://vscode-app", WEBVIEW]), `${WEBVIEW} vscode-file://vscode-app`);
});

test("securityHeaders: sin lista sigue 'none'; con lista de sesión IDE, solo esos orígenes", async (t) => {
  let ancestors: string[] | undefined;
  const server = createServer((req, res) => {
    securityHeaders(res, req.headers.host!, ancestors);
    res.end("ok");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => new Promise<void>((r) => server.close(() => r())));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  const csp = async () => (await fetch(url)).headers.get("content-security-policy")!;
  assert.match(await csp(), /frame-ancestors 'none';/);
  ancestors = [WEBVIEW, "vscode-file://vscode-app", "https://evil.example"];
  const ide = await csp();
  assert.match(ide, new RegExp(`frame-ancestors ${WEBVIEW} vscode-file://vscode-app;`));
  assert.doesNotMatch(ide, /evil/);
  // El resto del CSP no cambia.
  assert.match(ide, /script-src 'self' 'wasm-unsafe-eval';/);
});
