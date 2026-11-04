import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { assetEnvironment } from "../../../src/server/assets/configFile.ts";
import { readAssetConfig } from "../../../src/server/assets/providers.ts";

test("configuración privada habilita Unsplash sin modificar el entorno ni cargar variables ajenas", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-assets-config-"));
  try {
    const path = join(dir, "assets.env");
    const key = "clave_de_prueba_sin_secretos";
    await writeFile(path, `UNSPLASH_ACCESS_KEY=${key}\nexport JAV_OPENAI_API_KEY="${key}"\nNODE_OPTIONS=ignorado\nJAV_ASSETS_TEST_ORIGIN=http://localhost:1234\n`);
    const env = { JAV_OPENAI_API_KEY: "", JAV_ASSETS: "0" };
    const loaded = await assetEnvironment(env, path);
    assert.equal(readAssetConfig(loaded, new Set()).unsplash?.key, key);
    assert.equal(loaded.JAV_OPENAI_API_KEY, "");
    assert.equal(loaded.NODE_OPTIONS, undefined);
    assert.equal(loaded.JAV_ASSETS_TEST_ORIGIN, undefined);
    assert.deepEqual(env, { JAV_OPENAI_API_KEY: "", JAV_ASSETS: "0" });
    assert.equal((await assetEnvironment({ UNSPLASH_ACCESS_KEY: "override" }, path)).UNSPLASH_ACCESS_KEY, "override");
    assert.deepEqual(await assetEnvironment({}, join(dir, "ausente")), {});
    await symlink(path, join(dir, "enlace"));
    assert.deepEqual(await assetEnvironment({}, join(dir, "enlace")), {});
    await writeFile(path, "x".repeat(16385));
    assert.deepEqual(await assetEnvironment({}, path), {});
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
