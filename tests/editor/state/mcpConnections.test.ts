import assert from "node:assert/strict";
import { test } from "node:test";
import { connectionView } from "../../../src/editor/state/mcpConnections.ts";

test("distingue registro, lectura y captura, y olvida la verificación al perder conexión", () => {
  const registered = { client: "codex", availability: "installed", registration: "managed", scope: "user" } as const;
  const view = connectionView(registered, true);
  assert.equal(view.status, "Registrado");
  assert.equal(view.primary.action, "verify");
  assert.equal(view.canDisconnect, true);
  const verified = { ...registered, verifiedAt: 123, capture: "unavailable" } as const;
  assert.equal(connectionView(verified, true).status, "Verificado");
  assert.match(connectionView(verified, true).capture, /sin imagen/i);
  assert.equal(connectionView(verified, false).status, "Editor desconectado");
  assert.equal(connectionView({ ...registered, registration: "existing" }, true).canDisconnect, false);
});

test("ausencia, conflicto y espera de T3 ofrecen acciones distintas de la conexión nativa", () => {
  const base = { client: "claude", availability: "installed", registration: "absent", scope: "user" } as const;
  assert.equal(connectionView(base, true).primary.action, "connect");
  assert.equal(connectionView({ ...base, availability: "missing" }, true).primary.action, "status");
  const conflict = connectionView({ ...base, registration: "conflict", verifiedAt: 123 }, true);
  assert.equal(conflict.primary.action, "status");
  assert.equal(conflict.canDisconnect, false);
  const host = connectionView({ ...base, client: "t3", availability: "assisted" }, true);
  assert.equal(host.status, "Pendiente en T3");
  assert.equal(host.primary.action, "prepare");
});
