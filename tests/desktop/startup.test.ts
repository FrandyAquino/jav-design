import assert from "node:assert/strict";
import { test } from "node:test";
import { startupStatus, type DesktopStartup } from "../../desktop/startup.ts";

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
