import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultSettings, toolsFor } from "../../../../src/core/agents/settings.ts";
import { canUseAssets, normalizeSettings, settingsToSend, toggleAssets, withMode } from "../../../../src/editor/features/agent/modes.ts";

const base = () => withMode(defaultSettings("claude"), "edit");

test("toggleAssets enciende y apaga (apagado = ausente)", () => {
  const on = toggleAssets(base());
  assert.equal(on.permissions.assets, true);
  const off = toggleAssets(on);
  assert.equal("assets" in off.permissions, false);
});

test("Solo lectura apaga el permiso y no deja activarlo", () => {
  const on = toggleAssets(base());
  const read = withMode(on, "read");
  assert.equal(read.permissions.assets, undefined);
  assert.equal(canUseAssets(read), false);
  assert.deepEqual(toggleAssets(read), read);
});

test("withMode conserva el permiso entre Editar y Acceso completo", () => {
  const on = toggleAssets(base());
  assert.equal(withMode(on, "full").permissions.assets, true);
  assert.equal(withMode(withMode(on, "full"), "edit").permissions.assets, true);
  assert.equal(withMode(base(), "full").permissions.assets, undefined);
});

test("settingsToSend lo envía tal cual y nunca activa imágenes remotas", () => {
  const on = toggleAssets(base());
  const sent = settingsToSend({ ...on, permissions: { ...on.permissions, remoteImages: true } }, "designer");
  assert.equal(sent.permissions.assets, true);
  assert.equal(sent.permissions.remoteImages, false);
  assert.equal(settingsToSend(base(), "designer").permissions.assets, undefined);
});

test("normalizeSettings conserva assets guardado salvo en Solo lectura", () => {
  const saved = { ...base(), permissions: { level: "design", export: false, remoteImages: false, assets: true } };
  assert.equal(normalizeSettings("claude", saved).permissions.assets, true);
  const read = { ...saved, permissions: { ...saved.permissions, level: "read" } };
  assert.equal(normalizeSettings("claude", read).permissions.assets, undefined);
  const junk = { ...saved, permissions: { ...saved.permissions, assets: "yes" } };
  assert.equal(normalizeSettings("claude", junk).permissions.assets, undefined);
});

test("con la casilla, el diseñador recibe las herramientas de red; sin ella, no", () => {
  const on = settingsToSend(toggleAssets(base()), "designer");
  assert.ok(toolsFor(on.permissions, "designer", false, false).includes("jav_generate_image"));
  assert.ok(!toolsFor(settingsToSend(base(), "designer").permissions, "designer", false, false).includes("jav_generate_image"));
});
