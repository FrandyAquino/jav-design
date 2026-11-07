import assert from "node:assert/strict";
import test from "node:test";
import {
  clearApiProviderKey,
  getApiProviders,
  handleApiProvidersReply,
  requestApiProviders,
  resetApiProvidersForTests,
  saveApiProvider,
  setApiProvidersTransport,
} from "../../../src/editor/state/apiProviders.ts";

const view = { id: "p-aaaaaaaaaa", label: "OR", kind: "openrouter", baseUrl: "https://openrouter.ai/api/v1", model: "x/y", destination: { kind: "remote", host: "openrouter.ai", scheme: "https" }, keyConfigured: true };

test("estado: un envío a la vez, respuesta campo a campo y aviso al guardar", () => {
  resetApiProvidersForTests();
  const sent: Record<string, unknown>[] = [];
  setApiProvidersTransport((m) => (sent.push(m), true));
  assert.equal(requestApiProviders(), true);
  assert.equal(saveApiProvider({ kind: "openrouter" }), false, "espera la respuesta anterior");
  assert.equal(getApiProviders().loading, true);
  handleApiProvidersReply({ type: "agent:apiProviders", ref: sent[0]!.ref, ok: true, profiles: [{ ...view, key: "sk-filtrada", extra: 1 }] });
  const s = getApiProviders();
  assert.equal(s.loaded, true);
  assert.equal(s.profiles.length, 1);
  assert.ok(!JSON.stringify(s).includes("sk-filtrada"));
  assert.equal(saveApiProvider({ kind: "openrouter", key: "sk-or-1234567890" }), true);
  assert.deepEqual(sent[1], { type: "agent:apiProviderSave", profile: { kind: "openrouter", key: "sk-or-1234567890" }, ref: sent[1]!.ref });
  assert.equal(handleApiProvidersReply({ ref: sent[1]!.ref, ok: true, savedId: view.id, profiles: [view] }), true);
  assert.equal(getApiProviders().notice, "Proveedor guardado");
  assert.equal(getApiProviders().savedId, view.id);
  clearApiProviderKey(getApiProviders().profiles[0]!);
  assert.equal((sent[2]!.profile as Record<string, unknown>).key, null);
  handleApiProvidersReply({ ref: sent[2]!.ref, ok: false, error: "Ese proveedor ya no existe." });
  assert.equal(getApiProviders().error, "Ese proveedor ya no existe.");
});

test("estado: sin conexión no envía y perder el socket libera lo pendiente", () => {
  resetApiProvidersForTests();
  assert.equal(requestApiProviders(), false);
  setApiProvidersTransport(() => true);
  requestApiProviders();
  setApiProvidersTransport(null);
  assert.equal(getApiProviders().loading, false);
  assert.match(getApiProviders().error!, /Sin conexión/);
});
