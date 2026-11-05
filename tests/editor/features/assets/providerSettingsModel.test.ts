import assert from "node:assert/strict";
import { test } from "node:test";
import type { AssetSettingsView } from "../../../../src/core/assets/settings.ts";
import {
  EMPTY_DRAFT_REASON,
  SAVING_REASON,
  clearBlocker,
  saveBlocker,
  settingRows,
} from "../../../../src/editor/features/assets/providerSettingsModel.ts";
import { OFFLINE_REASON } from "../../../../src/editor/state/assets.ts";

const EMPTY: AssetSettingsView = { openai: { configured: false, source: null }, unsplash: { configured: false, source: null }, local: { url: null, source: null } };

test("filas: desde cero todo «Sin configurar», editable y sin «Borrar»", () => {
  const rows = settingRows(EMPTY);
  for (const r of Object.values(rows)) {
    assert.equal(r.status, "Sin configurar");
    assert.equal(r.tone, "off");
    assert.equal(r.editable, true);
    assert.equal(r.canClear, false);
  }
  assert.equal(rows.openaiKey.secret, true);
  assert.equal(rows.unsplashKey.secret, true);
  assert.equal(rows.localUrl.secret, false, "la URL local no es una clave");
  assert.equal(rows.openaiKey.label, "Clave de API de OpenAI");
  assert.equal(rows.unsplashKey.label, "Access Key de Unsplash");
  assert.equal(rows.localUrl.label, "URL del generador local");
});

test("filas: configurado en Ajustes se puede sustituir y borrar; del entorno, ni editar ni borrar", () => {
  const rows = settingRows({
    openai: { configured: true, source: "settings" },
    unsplash: { configured: true, source: "env" },
    local: { url: "http://127.0.0.1:1234", source: "settings" },
  });
  assert.equal(rows.openaiKey.status, "Configurada");
  assert.equal(rows.openaiKey.tone, "ok");
  assert.equal(rows.openaiKey.canClear, true);
  assert.equal(rows.openaiKey.placeholder, "Escribe otra clave para sustituirla");
  assert.equal(rows.unsplashKey.status, "Definida en el entorno del servidor");
  assert.equal(rows.unsplashKey.editable, false);
  assert.equal(rows.unsplashKey.canClear, false);
  assert.match(rows.unsplashKey.note ?? "", /UNSPLASH_ACCESS_KEY/);
  assert.equal(rows.localUrl.status, "Configurada · http://127.0.0.1:1234");
  assert.equal(rows.localUrl.canClear, true);

  const bad = settingRows({ ...EMPTY, openai: { configured: false, source: "env" }, local: { url: null, source: "env", problem: "La URL…" } });
  assert.equal(bad.openaiKey.status, "La variable del servidor no tiene un formato válido");
  assert.equal(bad.openaiKey.tone, "warn");
  assert.equal(bad.localUrl.status, "La URL…");
  assert.equal(bad.localUrl.tone, "warn");
  // Sin estado todavía: nada que borrar ni editar a ciegas.
  assert.equal(settingRows(null).openaiKey.editable, false);
});

test("motivos de «Guardar» y «Borrar»", () => {
  const rows = settingRows(EMPTY);
  assert.equal(saveBlocker(rows.openaiKey, "", { connected: true, saving: null }), EMPTY_DRAFT_REASON);
  assert.equal(saveBlocker(rows.openaiKey, "   ", { connected: true, saving: null }), EMPTY_DRAFT_REASON);
  assert.equal(saveBlocker(rows.openaiKey, "sk-x", { connected: false, saving: null }), OFFLINE_REASON);
  assert.equal(saveBlocker(rows.openaiKey, "sk-x", { connected: true, saving: "unsplashKey" }), SAVING_REASON);
  assert.equal(saveBlocker(rows.openaiKey, "sk-x", { connected: true, saving: null }), null);
  const set = settingRows({ ...EMPTY, openai: { configured: true, source: "settings" } });
  assert.equal(clearBlocker(set.openaiKey, { connected: true, saving: null }), null);
  assert.equal(clearBlocker(set.openaiKey, { connected: false, saving: null }), OFFLINE_REASON);
});
