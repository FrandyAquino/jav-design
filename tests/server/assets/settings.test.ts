// Ajustes › Proveedores de imágenes en el servidor: archivo privado (fuera del repositorio, 0600 en carpeta 0700,
// escritura atómica), recarga, guardar/sustituir/borrar, prioridad del entorno y cambios en vivo sin reiniciar.
// Solo carpetas temporales y proveedores falsos en 127.0.0.1: nunca la carpeta real del usuario ni red real.
import assert from "node:assert/strict";
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { ASSET_SETTINGS_MESSAGES } from "../../../src/core/assets/settings.ts";
import { createAssetHttp } from "../../../src/server/assets/http.ts";
import { createLiveAssetProviders } from "../../../src/server/assets/providers.ts";
import {
  ASSET_SETTINGS_FILE,
  AssetSettingsError,
  SETTINGS_SAVE_FAILED,
  assetEnvSnapshot,
  createAssetSettingsFile,
  createLiveAssetSettings,
  privateDirOf,
} from "../../../src/server/assets/settings.ts";
import { FAKE_OPENAI_KEY, FAKE_UNSPLASH_KEY, type FakeProviders, fakeWebp, startFakeProviders } from "./fakeProviders.ts";

const OTHER_OPENAI = "sk-otra-clave-de-prueba-0123456789";
const JAV = new Set([4573]);

let fake: FakeProviders;
let dir: string;
before(async () => {
  fake = await startFakeProviders();
});
after(() => fake.close());
beforeEach(async () => {
  fake.reset();
  dir = await mkdtemp(join(tmpdir(), "jav-asset-settings-"));
});

const cleanup = () => rm(dir, { recursive: true, force: true });
const priv = () => join(dir, "private");

async function live(env: Record<string, string | undefined> = {}, logs: string[] = []) {
  const file = createAssetSettingsFile(priv(), (m) => logs.push(m));
  return createLiveAssetSettings({ file, env: { JAV_ASSETS_TEST_ORIGIN: fake.origin.origin, ...env }, javPorts: JAV, selfAddresses: () => [] });
}

test("privateDirOf: JAV_PRIVATE_DIR o ~/.jav-design/private; el instantáneo del entorno solo copia lo de assets", () => {
  assert.equal(privateDirOf({ JAV_PRIVATE_DIR: " /tmp/x " }), "/tmp/x");
  assert.match(privateDirOf({}), /\.jav-design[\\/]private$/);
  const env = { JAV_OPENAI_API_KEY: "k", UNSPLASH_ACCESS_KEY: "u", PATH: "/bin", JAV_ASSETS: "0" };
  const snap = assetEnvSnapshot(env);
  assert.deepEqual(Object.keys(snap).sort(), ["JAV_ASSETS", "JAV_OPENAI_API_KEY", "UNSPLASH_ACCESS_KEY"]);
  delete (env as Record<string, string | undefined>).JAV_OPENAI_API_KEY;
  assert.equal(snap.JAV_OPENAI_API_KEY, "k", "copia, no referencia (main borra luego process.env)");
});

test("desde cero: sin archivo todo es válido y no se crea nada al leer", async () => {
  try {
    const s = await live();
    assert.deepEqual(s.view(), {
      openai: { configured: false, source: null },
      unsplash: { configured: false, source: null },
      local: { url: null, source: null },
    });
    assert.equal(s.config().openai, null);
    assert.equal(s.config().unsplash, null);
    assert.equal(s.config().local, null);
    await assert.rejects(stat(priv()), "leer no crea la carpeta");
  } finally {
    await cleanup();
  }
});

test("guardar crea carpeta 0700 y archivo 0600, sin temporales; recarga desde disco; sustituir y borrar", async () => {
  try {
    await mkdir(priv(), { recursive: true, mode: 0o755 });
    await chmod(priv(), 0o755);
    const s = await live();
    const view = await s.update({ openaiKey: FAKE_OPENAI_KEY, unsplashKey: FAKE_UNSPLASH_KEY, localUrl: ` ${fake.origin.origin}/ ` });
    assert.deepEqual(view, {
      openai: { configured: true, source: "settings" },
      unsplash: { configured: true, source: "settings" },
      local: { url: fake.origin.origin, source: "settings" },
    });
    assert.ok(!JSON.stringify(view).includes(FAKE_OPENAI_KEY) && !JSON.stringify(view).includes(FAKE_UNSPLASH_KEY));
    if (process.platform !== "win32") {
      assert.equal((await stat(priv())).mode & 0o777, 0o700);
      assert.equal((await stat(join(priv(), ASSET_SETTINGS_FILE))).mode & 0o777, 0o600);
    }
    assert.deepEqual(await readdir(priv()), [ASSET_SETTINGS_FILE], "sin archivos temporales");
    assert.equal(s.config().openai?.key, FAKE_OPENAI_KEY);
    assert.equal(s.config().unsplash?.key, FAKE_UNSPLASH_KEY);

    // Recarga (otro arranque del servidor).
    const again = await live();
    assert.deepEqual(again.view(), view);
    assert.equal(again.config().openai?.key, FAKE_OPENAI_KEY);

    // Campo vacío no borra; sustituir; borrar explícito.
    await again.update({ openaiKey: "", unsplashKey: "   " });
    assert.equal(again.config().openai?.key, FAKE_OPENAI_KEY);
    assert.equal(again.config().unsplash?.key, FAKE_UNSPLASH_KEY);
    await again.update({ openaiKey: OTHER_OPENAI });
    assert.equal(again.config().openai?.key, OTHER_OPENAI);
    const cleared = await again.update({ unsplashKey: null, localUrl: null });
    assert.deepEqual(cleared.unsplash, { configured: false, source: null });
    assert.deepEqual(cleared.local, { url: null, source: null });
    const onDisk = JSON.parse(await readFile(join(priv(), ASSET_SETTINGS_FILE), "utf8")) as Record<string, unknown>;
    assert.deepEqual(Object.keys(onDisk).sort(), ["openaiKey", "version"]);
    assert.equal((await live()).config().unsplash, null);
  } finally {
    await cleanup();
  }
});

test("valores inválidos: error fijo sin el valor, nada cambia ni se escribe", async () => {
  try {
    const s = await live();
    for (const [patch, message] of [
      [{ openaiKey: "corta" }, ASSET_SETTINGS_MESSAGES.openaiKey],
      [{ unsplashKey: "con espacios no vale nunca jamás" }, ASSET_SETTINGS_MESSAGES.unsplashKey],
      [{ localUrl: "https://example.com" }, ASSET_SETTINGS_MESSAGES.localUrl],
      [{ localUrl: "http://10.9.8.7:1234" }, ASSET_SETTINGS_MESSAGES.localUrl],
      [{ localUrl: "http://127.0.0.1:1234/ruta?q=1" }, ASSET_SETTINGS_MESSAGES.localUrl],
      [{ localUrl: "http://127.0.0.1:4573" }, ASSET_SETTINGS_MESSAGES.localJavPort],
      ["texto", ASSET_SETTINGS_MESSAGES.invalid],
    ] as const) {
      await assert.rejects(s.update(patch), (e: unknown) => {
        assert.ok(e instanceof AssetSettingsError);
        assert.equal(e.message, message);
        assert.ok(!e.message.includes("corta") && !e.message.includes("example"));
        return true;
      });
    }
    await assert.rejects(stat(priv()), "nada escrito");
    assert.equal(s.config().openai, null);
  } finally {
    await cleanup();
  }
});

test("archivo hostil: enlace simbólico, demasiado grande, JSON roto o campos con formato malo se ignoran", async () => {
  try {
    await mkdir(priv(), { recursive: true, mode: 0o700 });
    const path = join(priv(), ASSET_SETTINGS_FILE);
    const real = join(dir, "real.json");
    await writeFile(real, JSON.stringify({ version: 1, openaiKey: FAKE_OPENAI_KEY }));
    await symlink(real, path);
    const logs: string[] = [];
    assert.equal((await live({}, logs)).config().openai, null, "no sigue enlaces");
    await rm(path);
    await writeFile(path, JSON.stringify({ version: 1, openaiKey: FAKE_OPENAI_KEY, pad: "x".repeat(20_000) }));
    assert.equal((await live({}, logs)).config().openai, null, "tope de tamaño");
    await writeFile(path, "{no es json");
    assert.equal((await live({}, logs)).config().openai, null);
    await writeFile(path, JSON.stringify({ version: 1, openaiKey: "corta", unsplashKey: FAKE_UNSPLASH_KEY, localUrl: "https://example.com", __proto__: { x: 1 } }));
    const s = await live({}, logs);
    assert.equal(s.config().openai, null);
    assert.equal(s.config().unsplash?.key, FAKE_UNSPLASH_KEY);
    assert.equal(s.config().local, null);
    for (const l of logs) assert.ok(!l.includes(FAKE_OPENAI_KEY) && !l.includes(dir), `registro sin secretos ni rutas: ${l}`);
  } finally {
    await cleanup();
  }
});

test("no se puede escribir: error saneado (sin ruta ni detalle del sistema) y lo anterior sigue en memoria", async () => {
  if (process.platform === "win32") return;
  try {
    const logs: string[] = [];
    const s = await live({}, logs);
    await s.update({ openaiKey: FAKE_OPENAI_KEY });
    await chmod(priv(), 0o500);
    await assert.rejects(s.update({ openaiKey: OTHER_OPENAI }), (e: unknown) => {
      assert.ok(e instanceof AssetSettingsError);
      assert.equal(e.message, SETTINGS_SAVE_FAILED);
      return true;
    });
    assert.equal(s.config().openai?.key, FAKE_OPENAI_KEY, "si no se guarda, no cambia");
    for (const l of logs) assert.ok(!l.includes(dir) && !l.includes(FAKE_OPENAI_KEY) && !l.includes(OTHER_OPENAI), l);
    await chmod(priv(), 0o700);
    // Carpeta privada que es un enlace simbólico: se rechaza.
    await rm(priv(), { recursive: true });
    await mkdir(join(dir, "otra"));
    await symlink(join(dir, "otra"), priv());
    await assert.rejects(s.update({ unsplashKey: FAKE_UNSPLASH_KEY }), AssetSettingsError);
    assert.deepEqual(await readdir(join(dir, "otra")), []);
    assert.ok((await lstat(priv())).isSymbolicLink());
  } finally {
    await chmod(priv(), 0o700).catch(() => {});
    await cleanup();
  }
});

test("el entorno del servidor tiene prioridad (desarrollo y pruebas) y se informa como tal", async () => {
  try {
    const s = await live({ JAV_OPENAI_API_KEY: OTHER_OPENAI, JAV_IMAGE_LOCAL_URL: "" });
    await s.update({ openaiKey: FAKE_OPENAI_KEY, localUrl: fake.origin.origin });
    assert.equal(s.config().openai?.key, OTHER_OPENAI);
    assert.deepEqual(s.view().openai, { configured: true, source: "env" });
    assert.deepEqual(s.view().local, { url: fake.origin.origin, source: "settings" }, "vacía en el entorno = no definida");
    const bad = await live({ JAV_IMAGE_LOCAL_URL: "https://example.com" });
    assert.equal(bad.view().local.source, "env");
    assert.equal(bad.view().local.url, null);
    assert.ok(bad.view().local.problem);
  } finally {
    await cleanup();
  }
});

test("en vivo: guardar habilita Unsplash y OpenAI sin reiniciar; un trabajo en curso conserva la clave con la que empezó", async () => {
  try {
    const s = await live();
    const http = createAssetHttp({ javPorts: () => JAV, selfAddresses: () => [] });
    const providers = createLiveAssetProviders(() => s.config(), http, {
      modelStatus: async () => ({ available: false, label: "Quitar fondo", reason: "sin modelo" }),
      progressMs: 20,
    });
    const before = await providers.status();
    assert.equal(before.unsplash.available, false);
    assert.equal(before.openai.available, false);
    assert.match(before.unsplash.reason ?? "", /Ajustes › Proveedores de imágenes/);
    assert.match(before.openai.reason ?? "", /Ajustes › Proveedores de imágenes/);
    assert.equal(providers.stock, null);
    assert.equal(providers.image("openai"), null);

    await s.update({ openaiKey: FAKE_OPENAI_KEY, unsplashKey: FAKE_UNSPLASH_KEY });
    const after = await providers.status();
    assert.equal(after.unsplash.available, true);
    assert.equal(after.openai.available, true);
    assert.ok(providers.stock);

    fake.imageBytes = fakeWebp(1536, 1024);
    const running = providers.image("openai")!;
    await s.update({ openaiKey: OTHER_OPENAI });
    await running.generate({ prompt: "gato", size: "landscape", signal: new AbortController().signal, onProgress: () => {} });
    await providers.image("openai")!.generate({ prompt: "gato", size: "landscape", signal: new AbortController().signal, onProgress: () => {} });
    const auths = fake.hits.filter((h) => h.path.startsWith("/v1/images")).map((h) => h.headers.authorization);
    assert.deepEqual(auths, [`Bearer ${FAKE_OPENAI_KEY}`, `Bearer ${OTHER_OPENAI}`]);

    await s.update({ unsplashKey: null });
    assert.equal(providers.stock, null, "borrar deshabilita al momento");
    assert.equal((await providers.status()).unsplash.available, false);
  } finally {
    await cleanup();
  }
});
