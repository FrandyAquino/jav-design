import assert from "node:assert/strict";
import test from "node:test";
import { API_MESSAGES, profileView } from "../../../../src/core/agents/apiProfiles.ts";
import { apiCapabilities, changeKind, draftDestination, draftFromView, draftPatch, emptyDraft, profileStatus, saveBlocker } from "../../../../src/editor/features/agent/apiProvidersModel.ts";

const ctx = { connected: true, saving: false };

test("borrador: tipo cambia URL y nombre si no se tocaron; destino legible", () => {
  const d = emptyDraft("openrouter");
  assert.equal(d.baseUrl, "https://openrouter.ai/api/v1");
  const g = changeKind(d, "gemini");
  assert.equal(g.baseUrl, "https://generativelanguage.googleapis.com/v1beta");
  assert.equal(g.label, "Google Gemini");
  const custom = changeKind({ ...d, baseUrl: "https://mi-proxy.example/v1", label: "Mío" }, "anthropic-compatible");
  assert.equal(custom.baseUrl, "https://mi-proxy.example/v1");
  assert.equal(custom.label, "Mío");
  assert.deepEqual(draftDestination(emptyDraft("openai-compatible")), { label: "Este equipo · 127.0.0.1:11434 · HTTP", local: true });
  assert.deepEqual(draftDestination({ ...d, baseUrl: "http://api.example.com" }), { problem: API_MESSAGES.urlHttp });
});

test("guardar: clave obligatoria en remoto nuevo, opcional en local o si ya hay una", () => {
  const remote = { ...emptyDraft("openrouter"), model: "x/y" };
  assert.equal(saveBlocker(remote, null, ctx), API_MESSAGES.keyRequired);
  assert.equal(saveBlocker({ ...remote, key: "sk-or-1234567890" }, null, ctx), null);
  assert.equal(saveBlocker({ ...emptyDraft("openai-compatible"), model: "qwen" }, null, ctx), null);
  assert.equal(saveBlocker({ ...emptyDraft("openai-compatible"), baseUrl: "https://models.example.com/v1", model: "qwen" }, null, ctx), null);
  const saved = profileView({ id: "p-aaaaaaaaaa", label: "OR", kind: "openrouter", baseUrl: "https://openrouter.ai/api/v1", model: "x/y" }, true);
  assert.equal(saveBlocker(draftFromView(saved), saved, ctx), null);
  assert.equal(saveBlocker(remote, null, { connected: false, saving: false }), "Sin conexión con el servidor de Jav");
  assert.equal(saveBlocker({ ...remote, model: "" }, null, ctx), "Escribe el modelo");
});

test("parche: campo a campo y la clave solo si se escribió", () => {
  const d = { ...emptyDraft("gemini"), id: "p-aaaaaaaaaa", model: " gemini-3-pro ", contextTokens: "1000000", key: "" };
  assert.deepEqual(draftPatch(d), { id: "p-aaaaaaaaaa", kind: "gemini", label: "Google Gemini", baseUrl: d.baseUrl, model: "gemini-3-pro", contextTokens: 1_000_000 });
  assert.equal(draftPatch({ ...d, key: " AIzaKEY12345 " }).key, "AIzaKEY12345");
});

test("estado y capacidades del proveedor api", () => {
  const remote = profileView({ id: "p-aaaaaaaaaa", label: "OR", kind: "openrouter", baseUrl: "https://openrouter.ai/api/v1", model: "x/y" }, false);
  assert.deepEqual(profileStatus(remote), { text: "Falta la clave", tone: "warn" });
  assert.equal(apiCapabilities(undefined).models[0]!.hint, "Sin configurar");
  assert.deepEqual(apiCapabilities({ models: [{ id: "p-aaaaaaaaaa", label: "OR", hint: "x" }] }).efforts, []);
});
