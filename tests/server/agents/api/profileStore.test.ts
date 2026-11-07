import assert from "node:assert/strict";
import { lstat, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { API_MESSAGES } from "../../../../src/core/agents/apiProfiles.ts";
import { handleApiProviderMessage } from "../../../../src/server/agents/api/editorMessages.ts";
import { API_PROFILES_FILE, createProfileFile, createProfileStore } from "../../../../src/server/agents/api/profileStore.ts";

const SENTINEL = "sk-SENTINEL-do-not-leak-0123456789";

async function withDir(fn: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "jav-api-profiles-"));
  try {
    await fn(join(dir, "private"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

let seq = 0;
const newId = () => `p-${String(seq++).padStart(10, "0")}`;

test("perfiles: guardar, persistir 0700/0600, clave vacía en local y nunca en la vista", async () => {
  await withDir(async (dir) => {
    const logs: string[] = [];
    const store = await createProfileStore({ file: createProfileFile(dir, new Set(), (m) => logs.push(m)), newId });
    const local = await store.save({ kind: "openai-compatible", label: "Ollama", baseUrl: "http://127.0.0.1:11434/v1", model: "qwen3" });
    assert.equal(local.keyConfigured, false);
    const remote = await store.save({ kind: "openrouter", label: "OR", baseUrl: "https://openrouter.ai/api/v1", model: "x/y", key: SENTINEL });
    assert.equal(remote.keyConfigured, true);
    assert.equal(store.resolve(remote.id)!.key, SENTINEL);
    assert.equal(store.resolve(local.id)!.key, null);
    assert.ok(!JSON.stringify(store.list()).includes(SENTINEL));
    assert.equal((await lstat(dir)).mode & 0o777, 0o700);
    const file = join(dir, API_PROFILES_FILE);
    assert.equal((await lstat(file)).mode & 0o777, 0o600);
    assert.ok((await readFile(file, "utf8")).includes(SENTINEL));
    // Recargar desde disco da lo mismo.
    const again = await createProfileStore({ file: createProfileFile(dir), newId });
    assert.deepEqual(again.list(), store.list());
    assert.equal(again.resolve(remote.id)!.key, SENTINEL);
    assert.deepEqual(logs, []);
  });
});

test("perfiles: remoto sin clave no se crea; borrar clave; cambiar destino olvida la clave", async () => {
  await withDir(async (dir) => {
    const store = await createProfileStore({ file: createProfileFile(dir), newId });
    await assert.rejects(store.save({ kind: "gemini", label: "G", baseUrl: "https://generativelanguage.googleapis.com/v1beta", model: "gemini-3-pro" }), { message: API_MESSAGES.keyRequired });
    const p = await store.save({ kind: "gemini", label: "G", baseUrl: "https://generativelanguage.googleapis.com/v1beta", model: "gemini-3-pro", key: SENTINEL });
    // Editar sin clave la conserva.
    assert.equal((await store.save({ id: p.id, kind: "gemini", label: "G2", baseUrl: p.baseUrl, model: "gemini-3-flash" })).keyConfigured, true);
    // Cambiar de servidor sin clave nueva la borra: nunca viaja a otro destino.
    const moved = await store.save({ id: p.id, kind: "gemini", label: "G2", baseUrl: "https://otro.example/v1beta", model: "gemini-3-flash" });
    assert.equal(moved.keyConfigured, false);
    assert.equal(store.resolve(p.id)!.key, null);
    await store.save({ id: p.id, kind: "gemini", label: "G2", baseUrl: p.baseUrl, model: "m", key: SENTINEL });
    assert.equal((await store.save({ id: p.id, kind: "gemini", label: "G2", baseUrl: p.baseUrl, model: "m", key: null })).keyConfigured, false);
    await store.remove(p.id);
    assert.equal(store.list().length, 0);
    assert.ok(!(await readFile(join(dir, API_PROFILES_FILE), "utf8")).includes(SENTINEL));
  });
});

test("perfiles: archivo enlazado, roto o gigante se ignora sin volcar contenido", async () => {
  await withDir(async (dir) => {
    const store = await createProfileStore({ file: createProfileFile(dir), newId });
    await store.save({ kind: "openai-compatible", label: "L", baseUrl: "http://127.0.0.1:1234/v1", model: "m" });
    const file = join(dir, API_PROFILES_FILE);
    const other = join(dir, "otro.json");
    await writeFile(other, await readFile(file));
    await rm(file);
    await symlink(other, file);
    const logs: string[] = [];
    assert.deepEqual((await createProfileFile(dir, new Set(), (m) => logs.push(m)).load()).profiles, []);
    assert.equal(logs.length, 1);
    await rm(file);
    await writeFile(file, `{"profiles": [${SENTINEL}`);
    const logs2: string[] = [];
    await createProfileFile(dir, new Set(), (m) => logs2.push(m)).load();
    assert.ok(logs2.every((l) => !l.includes(SENTINEL)));
  });
});

test("WS: respuestas campo a campo, errores fijos y nunca la clave", async () => {
  await withDir(async (dir) => {
    const store = await createProfileStore({ file: createProfileFile(dir), newId });
    const saved = await handleApiProviderMessage({ type: "agent:apiProviderSave", ref: "r1", profile: { kind: "anthropic-compatible", label: "A", baseUrl: "https://api.anthropic.com/v1", model: "claude-sonnet-5-5", key: SENTINEL, extra: "x" } }, store);
    assert.equal(saved.ok, true);
    assert.ok(!JSON.stringify(saved).includes(SENTINEL));
    const bad = await handleApiProviderMessage({ type: "agent:apiProviderSave", ref: "r2", profile: { kind: "openrouter", label: "B", baseUrl: `https://${SENTINEL}@openrouter.ai/api/v1`, model: "m", key: SENTINEL } }, store);
    assert.equal(bad.ok, false);
    assert.equal(bad.error, API_MESSAGES.urlCredentials);
    assert.ok(!JSON.stringify(bad).includes(SENTINEL));
    const list = await handleApiProviderMessage({ type: "agent:apiProviders", ref: "r3" }, store);
    assert.equal(list.profiles!.length, 1);
    assert.deepEqual(Object.keys(list.profiles![0]!).sort(), ["baseUrl", "destination", "id", "keyConfigured", "kind", "label", "model"]);
    const gone = await handleApiProviderMessage({ type: "agent:apiProviderRemove", ref: "r4", id: "p-zzzzzzzzzz" }, store);
    assert.equal(gone.error, API_MESSAGES.missing);
    assert.equal((await handleApiProviderMessage({ type: "agent:apiProviders", ref: "r5" }, undefined)).ok, false);
  });
});
