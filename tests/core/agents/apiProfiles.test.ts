import assert from "node:assert/strict";
import test from "node:test";
import { API_MESSAGES, ApiProfileError, destinationLabel, parseEndpoint, parseProfilePatch, parseProfileView, profileUsable, profileView } from "../../../src/core/agents/apiProfiles.ts";

const bad = (url: string, message: string) => assert.throws(() => parseEndpoint(url, new Set([4580])), (e: unknown) => e instanceof ApiProfileError && e.message === message, url);

test("endpoint: https remoto y http solo en este equipo", () => {
  assert.deepEqual(parseEndpoint("https://openrouter.ai/api/v1/"), { url: "https://openrouter.ai/api/v1", destination: { kind: "remote", host: "openrouter.ai", scheme: "https" } });
  assert.deepEqual(parseEndpoint(" http://127.0.0.1:11434/v1 ").destination, { kind: "loopback", host: "127.0.0.1:11434", scheme: "http" });
  assert.equal(parseEndpoint("http://localhost:1234/v1").destination.kind, "loopback");
  assert.equal(parseEndpoint("https://[::1]:8443").destination.kind, "loopback");
  bad("http://api.openai.com/v1", API_MESSAGES.urlHttp);
  bad("https://user:pw@openrouter.ai/api/v1", API_MESSAGES.urlCredentials);
  bad("https://openrouter.ai/api/v1?key=abc", API_MESSAGES.urlQuery);
  bad("https://openrouter.ai/api/v1#x", API_MESSAGES.urlQuery);
  bad("http://192.168.1.10:8080/v1", API_MESSAGES.urlHost);
  bad("https://10.0.0.1/v1", API_MESSAGES.urlHost);
  bad("http://0.0.0.0:8080", API_MESSAGES.urlHost);
  bad("https://169.254.169.254/latest", API_MESSAGES.urlHost);
  bad("http://127.0.0.1:4573/api", API_MESSAGES.urlJav);
  bad("http://localhost:5173", API_MESSAGES.urlJav);
  bad("http://127.0.0.1:4580", API_MESSAGES.urlJav);
  bad("https://openrouter.ai:22/v1", API_MESSAGES.urlPort);
  bad("ftp://x.example/v1", API_MESSAGES.url);
  bad("javascript:alert(1)", API_MESSAGES.url);
});

test("perfil: campos validados, clave opcional, null = borrar", () => {
  const base = { kind: "openai-compatible", label: "Ollama", baseUrl: "http://127.0.0.1:11434/v1", model: "qwen3-coder:30b" };
  assert.deepEqual(parseProfilePatch(base), { ...base });
  assert.equal(parseProfilePatch({ ...base, key: "   " }).key, undefined);
  assert.equal(parseProfilePatch({ ...base, key: null }).key, null);
  assert.equal(parseProfilePatch({ ...base, key: " sk-or-v1-abcdefgh " }).key, "sk-or-v1-abcdefgh");
  assert.throws(() => parseProfilePatch({ ...base, key: "con espacio y más" }), /clave/);
  assert.throws(() => parseProfilePatch({ ...base, model: "-rm" }), /modelo/);
  assert.throws(() => parseProfilePatch({ ...base, kind: "shell" }), /tipo/);
  assert.throws(() => parseProfilePatch({ ...base, contextTokens: 1.5 }), /números/);
  // El error nunca repite lo que se escribió.
  try {
    parseProfilePatch({ ...base, key: "sk-secret value" });
  } catch (e) {
    assert.ok(!(e as Error).message.includes("sk-secret"));
  }
});

test("vista: sin clave, destino legible y utilizable solo en local sin clave", () => {
  const local = profileView({ id: "p-abcdefghij", label: "Local", kind: "openai-compatible", baseUrl: "http://127.0.0.1:11434/v1", model: "m" }, false);
  const remote = profileView({ id: "p-bcdefghijk", label: "OR", kind: "openrouter", baseUrl: "https://openrouter.ai/api/v1", model: "m" }, false);
  assert.equal(profileUsable(local), true);
  assert.equal(profileUsable(remote), false);
  assert.equal(profileUsable({ ...remote, kind: "openai-compatible" }), true);
  assert.equal(profileUsable({ ...remote, kind: "anthropic-compatible" }), true);
  assert.equal(destinationLabel(local.destination), "Este equipo · 127.0.0.1:11434 · HTTP");
  assert.equal(destinationLabel(remote.destination), "openrouter.ai · HTTPS");
  assert.ok(!("key" in local));
  const parsed = parseProfileView({ ...remote, keyConfigured: true, key: "sk-x", extra: 1 });
  assert.ok(parsed && parsed.keyConfigured && !("key" in parsed) && !("extra" in parsed));
});
