import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ASSET_SETTINGS_MESSAGES,
  OPENAI_KEY_RE,
  UNSPLASH_KEY_RE,
  emptySettingsView,
  parseSettingsPatch,
  settingsViewOf,
} from "../../../src/core/assets/settings.ts";

const OPENAI = "sk-prueba-0123456789abcdefghij";
const UNSPLASH = "unsplash_prueba_0123456789";

test("parche: ausente o vacío = sin cambios, null = borrar, texto = sustituir (recortado)", () => {
  const r = parseSettingsPatch({ openaiKey: ` ${OPENAI} `, unsplashKey: "", localUrl: null, extra: "fuera", __proto__: { openaiKey: null } });
  assert.deepEqual(r, { ok: true, patch: { openaiKey: OPENAI, localUrl: null } });
  assert.deepEqual(parseSettingsPatch({}), { ok: true, patch: {} });
  assert.deepEqual(parseSettingsPatch({ unsplashKey: "   " }), { ok: true, patch: {} }, "solo espacios no borra");
  assert.deepEqual(parseSettingsPatch({ unsplashKey: null }), { ok: true, patch: { unsplashKey: null } });
});

test("parche inválido: mensaje fijo por campo, sin repetir el valor recibido", () => {
  const bad = "sk corta";
  const r = parseSettingsPatch({ openaiKey: bad });
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.error, ASSET_SETTINGS_MESSAGES.openaiKey);
  assert.ok(!JSON.stringify(r).includes(bad));
  const u = parseSettingsPatch({ unsplashKey: "con espacios y más de veinte caracteres" });
  assert.equal(!u.ok && u.error, ASSET_SETTINGS_MESSAGES.unsplashKey);
  assert.equal(parseSettingsPatch({ localUrl: 5 }).ok, false);
  assert.equal(parseSettingsPatch({ localUrl: "x".repeat(300) }).ok, false);
  assert.equal(parseSettingsPatch({ openaiKey: { toString: () => OPENAI } }).ok, false);
  assert.equal(parseSettingsPatch(null).ok, false);
  assert.equal(parseSettingsPatch([OPENAI]).ok, false);
  assert.ok(OPENAI_KEY_RE.test(OPENAI) && UNSPLASH_KEY_RE.test(UNSPLASH));
});

test("vista: estados sin secretos; el entorno del servidor tiene prioridad y se dice", () => {
  assert.deepEqual(emptySettingsView(), {
    openai: { configured: false, source: null },
    unsplash: { configured: false, source: null },
    local: { url: null, source: null },
  });
  const v = settingsViewOf({ openaiKey: OPENAI, localUrl: "http://127.0.0.1:1234" }, { unsplashKey: UNSPLASH });
  assert.deepEqual(v, {
    openai: { configured: true, source: "settings" },
    unsplash: { configured: true, source: "env" },
    local: { url: "http://127.0.0.1:1234", source: "settings" },
  });
  assert.ok(!JSON.stringify(v).includes(OPENAI) && !JSON.stringify(v).includes(UNSPLASH));
  const env = settingsViewOf({ openaiKey: OPENAI }, { openaiKey: "sk-entorno-0123456789abcdefghij" });
  assert.deepEqual(env.openai, { configured: true, source: "env" });
});
