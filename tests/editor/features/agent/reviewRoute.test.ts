import assert from "node:assert/strict";
import { test } from "node:test";
import { API_PROVIDER, PROVIDERS, type ProviderInfo } from "../../../../src/core/agents/chat.ts";
import { defaultSettings } from "../../../../src/core/agents/settings.ts";
import { normalizeSettings, settingsToSend } from "../../../../src/editor/features/agent/modes.ts";
import { reviewChoices, reviewRoute, withReviewer } from "../../../../src/editor/features/agent/reviewRoute.ts";

const cli = (...installed: string[]) => PROVIDERS.map(p => ({ ...p, available: installed.includes(p.id) }));
const both = cli("claude", "codex");

test("el resumen del próximo mensaje respeta la instalación y conserva la preferencia implícita", () => {
  for (const criticProvider of [undefined, "other", "same"] as const) {
    const settings = normalizeSettings("codex", { criticProvider });
    const route = (providers: ProviderInfo[], review = 1) => reviewRoute("codex", settings, providers, review);
    for (const providers of [cli(), cli("claude")]) {
      assert.equal(route(providers).available, false);
      assert.equal(route(providers).summary, "Codex no disponible");
    }
    assert.equal(route(cli("codex")).summary, "Diseña Codex · Revisa Codex");
    assert.equal(route(both).summary, criticProvider === "same" ? "Diseña Codex · Revisa Codex" : "Diseña Codex · Revisa Claude");
    assert.equal(route(both, 0).summary, "Diseña Codex · Sin revisión automática");
    const sent = settingsToSend(route(both).settings, "designer");
    assert.equal(sent.criticProvider, criticProvider);
    assert.equal(Object.hasOwn(sent, "criticProvider"), criticProvider !== undefined);
  }
});

test("los nombres de los controles identifican el proveedor del hilo y la alternativa", () => {
  assert.deepEqual(reviewChoices("codex").map(c => [c.value, c.label]), [
    ["same", "Revisar solo con Codex"], ["other", "Preferir Claude"],
  ]);
  assert.deepEqual(reviewChoices("claude").map(c => [c.value, c.label]), [
    ["same", "Revisar solo con Claude"], ["other", "Preferir Codex"],
  ]);
  assert.deepEqual(reviewChoices("api"), []);
});

test("al reanudar Codex, elegir el mismo proveedor conserva las preferencias de los demás chats", () => {
  const settings = {
    claude: defaultSettings("claude"),
    codex: normalizeSettings("codex", { model: "gpt-6.1-sol", effort: "medium" }),
    api: defaultSettings("api"),
  };
  const next = withReviewer(settings, "codex", "same");
  assert.equal(next.claude, settings.claude);
  assert.equal(next.api, settings.api);
  assert.equal(settings.codex.criticProvider, undefined);
  assert.deepEqual(next.codex, { ...settings.codex, criticProvider: "same" });
  assert.equal(reviewRoute("codex", next.codex, both, 1).summary, "Diseña Codex · Revisa Codex");
});

test("no promete cruce de familia en grupos, crítica directa o solo lectura", () => {
  const settings = defaultSettings("claude");
  assert.equal(reviewRoute("claude", settings, both, 1).summary, "Diseña Claude · Revisa Codex");
  assert.equal(reviewRoute("claude", settings, both, 1, { grouped: true }).summary, "Diseña Claude · Revisa Claude");
  assert.equal(reviewRoute("claude", settings, both, 0, { critic: true }).summary, "Solo revisión · Claude");
  settings.permissions.level = "read";
  assert.equal(reviewRoute("claude", settings, both, 1).summary, "Solo lectura · Claude · Sin revisión automática");
});

test("API muestra destino y modelo del perfil, sin inferir proveedor por el nombre ni cambiar el perfil guardado", () => {
  const local = { id: "p-aaaaaaaaaa", label: "Claude", hint: "modelo · Este equipo · 127.0.0.1:11434 · HTTP" };
  const locked = { id: "p-bbbbbbbbbb", label: "Codex", hint: "modelo · example.invalid · HTTPS", needsKey: true as const };
  const providers = [...both, { ...API_PROVIDER, available: true, models: [locked, local] }];
  const settings = normalizeSettings("api", { criticProvider: "other" });
  const route = reviewRoute("api", settings, providers, 1);
  assert.equal(route.summary, `Diseño y revisión · API · ${local.hint}`);
  assert.equal(route.settings.model, local.id);
  assert.equal(settings.model, "");
  assert.equal(route.available, true);
  assert.equal(reviewRoute("api", route.settings, providers, 0).summary, `Diseña API · ${local.hint} · Sin revisión automática`);
  for (const model of [locked.id, "p-cccccccccc"]) {
    const unavailable = reviewRoute("api", { ...settings, model }, providers, 1);
    assert.equal(unavailable.available, false);
    assert.equal(unavailable.summary, model === locked.id ? "Perfil API sin clave" : "Perfil API no disponible");
  }
});

test("la versión del perfil acompaña al envío y distingue un cambio detrás del mismo id", () => {
  const profile = { id:"p-aaaaaaaaaa", hint:"modelo · equipo", label:"Prueba", apiTarget:"a".repeat(64) };
  const providers = [{ ...API_PROVIDER, available:true, models:[profile] }];
  const sent = settingsToSend(reviewRoute("api", defaultSettings("api"), providers, 1).settings, "designer");
  assert.equal(sent.apiTarget,profile.apiTarget);
  assert.equal(sent.model,profile.id);
  profile.apiTarget = "b".repeat(64);
  assert.equal(reviewRoute("api",sent,providers,1).available,false);
});
