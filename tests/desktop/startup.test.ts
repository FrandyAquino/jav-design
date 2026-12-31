import assert from "node:assert/strict";
import { test } from "node:test";
import { logTail, SERVER_START_TIMEOUT_MS, serverStartFailure, startupStatus, type DesktopStartup } from "../../desktop/startup.ts";

const expected = { buildId: "a".repeat(64), desktopPid: 10, executable: "/generated/Jav Design" };
const report: DesktopStartup = { ...expected, instance: "owned", serverPid: 11, port: 12345, rendererLoaded: true, rendererId: "11111111-2222-3333-4444-555555555555", phase: "renderer-loaded" };
const health = { app: "Jav Design", ok: true, ...expected, pid: 11, instance: "owned", editorConnected: true, nativeRendererConnected: true };

test("HTTP sano no basta: identidad, renderer cargado y WS conectado deben coincidir", () => {
  assert.equal(startupStatus(report, health, expected), "ready");
  assert.equal(startupStatus(report, { ...health, editorConnected: false }, expected), "server-ready-editor-not-connected");
  assert.equal(startupStatus(report, { ...health, nativeRendererConnected: false }, expected), "server-ready-editor-not-connected", "otra pestaña conectada no acredita la ventana nativa");
  assert.equal(startupStatus({ ...report, rendererLoaded: false }, health, expected), "server-ready-editor-not-connected");
  assert.equal(startupStatus({ ...report, phase: "server-ready" }, health, expected), "server-ready-editor-not-connected");
  for (const change of [{ pid: 99 }, { desktopPid: 99 }, { buildId: "old" }, { instance: "other" }, { app: "other" }]) {
    assert.equal(startupStatus(report, { ...health, ...change }, expected), "identity-mismatch");
  }
  for (const change of [{ desktopPid: 99 }, { buildId: "old" }, { executable: "/Applications/Jav Design" }]) {
    assert.equal(startupStatus({ ...report, ...change }, health, expected), "identity-mismatch");
  }
  assert.equal(startupStatus(null, health, expected), "launch-timeout");
  assert.equal(startupStatus(report, null, expected), "launch-timeout");
  assert.equal(startupStatus({ ...report, phase: "starting", serverPid: null, rendererLoaded: false }, health, expected), "launch-timeout", "HTTP puede responder antes de que se publique el PID del servidor; aún no hay evidencia suficiente");
  assert.equal(startupStatus({ ...report, phase: "second-instance" }, health, expected), "identity-mismatch");
  assert.equal(startupStatus({ ...report, phase: "failed" }, health, expected), "launch-failed");
});

test("el puerto provisional ocupado por desarrollo no confunde el arranque con otra app", () => {
  const provisional = { ...report, phase: "starting" as const, rendererLoaded: false, serverPid: null, port: 4573 };
  const other = { ...health, instance: "dev", pid: 777 };
  assert.equal(startupStatus(provisional, other, expected), "launch-timeout");
  assert.equal(startupStatus(provisional, other, { ...expected, desktopPid: 999 }), "identity-mismatch");
  assert.equal(startupStatus(report, other, expected), "identity-mismatch");
});

test("el servidor tiene 30 s para responder y el fallo dice por qué", () => {
  assert.equal(SERVER_START_TIMEOUT_MS, 30_000);
  const base = { productName: "Jav Design", port: 4573, timeoutMs: SERVER_START_TIMEOUT_MS, portState: "none" as const };
  const slow = serverStartFailure(base);
  assert.match(slow, /^no se pudo iniciar el servidor de Jav Design en el puerto 4573: /, "conserva el inicio que ya reconocen la persona y los scripts");
  assert.match(slow, /sin respuesta tras 30 s/);
  assert.match(slow, /sigue vivo pero no responde/);
  assert.match(serverStartFailure({ ...base, portState: "other" }), /lo ocupa otro programa/);
  assert.match(serverStartFailure({ ...base, portState: "jav" }), /otra instancia de Jav Design/);
  assert.match(serverStartFailure({ ...base, exit: { code: 1, signal: null } }), /terminó con código 1 antes de responder/);
  assert.match(serverStartFailure({ ...base, exit: { code: null, signal: "SIGKILL" } }), /por la señal SIGKILL/);
  assert.match(serverStartFailure({ ...base, exit: { code: null, signal: null } }), /código desconocido/);
  assert.match(serverStartFailure({ ...base, logHint: "/x/server.log" }), / Registro: \/x\/server\.log\.$/);
  assert.doesNotMatch(slow, /Registro:/, "sin pista no inventa una ruta");
});

test("logTail: últimas líneas no vacías, acotadas en líneas y caracteres", () => {
  const text = Array.from({ length: 50 }, (_, i) => `línea ${i}`).join("\r\n") + "\n\n";
  const tail = logTail(text, 3);
  assert.equal(tail, "línea 47\nlínea 48\nlínea 49");
  assert.equal(logTail(""), "");
  assert.equal(logTail("\n \n"), "");
  const long = logTail("x".repeat(10_000), 20, 100);
  assert.equal(long.length, 100, "una línea enorme se corta por el principio");
  assert.ok(logTail(text).split("\n").length <= 20);
});
