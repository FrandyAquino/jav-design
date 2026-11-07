import assert from "node:assert/strict";
import { homedir, tmpdir } from "node:os";
import { test } from "node:test";
import { serverOrigin, shellHtml } from "../../extension/src/html.ts";

const NONCE = "n".repeat(32);
const TOKEN = "k".repeat(32);

test("CSP del shell: nonce, frame-src exacto y nada más", () => {
  const html = shellHtml({ port: 51234, nonce: NONCE, token: TOKEN, title: "a.jav" });
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)![1]!;
  assert.equal(csp, `default-src 'none'; script-src 'nonce-${NONCE}'; style-src 'nonce-${NONCE}'; frame-src http://127.0.0.1:51234/; img-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'`);
  assert.equal(html.match(/<script /g)!.length, 1);
  assert.match(html, new RegExp(`<script nonce="${NONCE}">`));
  assert.ok(!html.includes(homedir()) && !html.includes(tmpdir()));
  // El iframe va aislado del webview y no puede navegar el marco superior.
  assert.match(html, /sandbox", "allow-scripts allow-same-origin allow-downloads"/);
  assert.doesNotMatch(html, /allow-top-navigation|allow-popups/);
});

test("el título se escapa y la configuración no puede cerrar el script", () => {
  const html = shellHtml({ port: 51234, nonce: NONCE, token: TOKEN, title: `<img src=x onerror=alert(1)>"</script>` });
  assert.ok(!html.includes("<img src=x"));
  assert.equal(html.split("</script>").length, 2);
});

test("rechaza puertos, nonces y tokens inválidos", () => {
  assert.throws(() => serverOrigin(80));
  assert.throws(() => serverOrigin(70000));
  assert.throws(() => shellHtml({ port: 51234, nonce: "corto", token: TOKEN, title: "x" }));
  assert.throws(() => shellHtml({ port: 51234, nonce: NONCE, token: "a'b".repeat(12), title: "x" }));
});

test("con el documento oculto el shell fuerza su layout para que el iframe del editor reciba su tamaño", () => {
  const html = shellHtml({ port: 51234, nonce: NONCE, token: TOKEN, title: "a.jav" });
  // Sin frames (ventana tapada) Chromium no manda el tamaño al iframe de otro proceso hasta un layout del padre.
  assert.match(html, /function syncFrame\(\) \{ if \(frame\) frame\.getBoundingClientRect\(\); \}/);
  assert.match(html, /setInterval\(function \(\) \{ if \(document\.visibilityState === "hidden"\) syncFrame\(\); \}, 1000\)/);
  assert.match(html, /document\.body\.appendChild\(frame\);\s*syncFrame\(\);/);
  // Nada nuevo hacia fuera: sigue habiendo solo los mensajes de siempre.
  assert.deepEqual([...html.matchAll(/vscode\.postMessage\(\{ type: "([a-z-]+)"/g)].map((m) => m[1]).sort(), ["frame-error", "ready", "save"]);
});
