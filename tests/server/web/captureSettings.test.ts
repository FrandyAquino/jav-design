import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import {
  CAPTURE_SETTINGS_FILE,
  CAPTURE_SETTINGS_INVALID,
  CAPTURE_SETTINGS_SAVE_FAILED,
  CaptureSettingsError,
  createCaptureSettingsFile,
  createLiveCaptureSettings,
} from "../../../src/server/web/captureSettings.ts";

const root = mkdtempSync(join(tmpdir(), "jav-capture-settings-test-"));
after(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
const fresh = () => join(root, `priv-${++n}`);
const quiet = () => {};

test("load: sin archivo → remember true", async () => {
  assert.deepEqual(await createCaptureSettingsFile(fresh(), quiet).load(), { remember: true, engine: "duckduckgo" });
});

test("save: {v: 1, remember}, archivo 0600, carpeta 0700, sin temporales", async () => {
  const dir = fresh();
  const file = createCaptureSettingsFile(dir, quiet);
  await file.save({ remember: false, engine: "duckduckgo" });
  const path = join(dir, CAPTURE_SETTINGS_FILE);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { v: 1, remember: false, engine: "duckduckgo" });
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.deepEqual(readdirSync(dir), [CAPTURE_SETTINGS_FILE]);
  assert.deepEqual(await file.load(), { remember: false, engine: "duckduckgo" });
});

test("load: gigante, enlace, JSON roto o tipos raros → por defecto sin lanzar", async () => {
  const cases: [string, (path: string) => void][] = [
    ["gigante", (p) => writeFileSync(p, JSON.stringify({ v: 1, remember: false, pad: "x".repeat(5000) }))],
    ["roto", (p) => writeFileSync(p, "{remember: false")],
    ["tipo", (p) => writeFileSync(p, JSON.stringify({ v: 1, remember: "no" }))],
    ["lista", (p) => writeFileSync(p, "[false]")],
    ["enlace", (p) => {
      const target = join(root, `destino-${n}.json`);
      writeFileSync(target, JSON.stringify({ v: 1, remember: false }));
      symlinkSync(target, p);
    }],
    ["carpeta", (p) => mkdirSync(p)],
  ];
  for (const [name, seed] of cases) {
    const dir = fresh();
    mkdirSync(dir, { mode: 0o700 });
    seed(join(dir, CAPTURE_SETTINGS_FILE));
    const logs: string[] = [];
    assert.deepEqual(await createCaptureSettingsFile(dir, (m) => logs.push(m)).load(), { remember: true, engine: "duckduckgo" }, name);
    for (const m of logs) assert.doesNotMatch(m, new RegExp(dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
});

test("save: carpeta privada como enlace → error con texto fijo", async () => {
  const outside = mkdtempSync(join(root, "fuera-"));
  const dir = fresh();
  symlinkSync(outside, dir);
  await assert.rejects(
    createCaptureSettingsFile(dir, quiet).save({ remember: false, engine: "duckduckgo" }),
    (e: unknown) => e instanceof CaptureSettingsError && e.message === CAPTURE_SETTINGS_SAVE_FAILED,
  );
  assert.deepEqual(readdirSync(outside), []);
});

test("createLiveCaptureSettings: valida remember booleano y guarda", async () => {
  const dir = fresh();
  const file = createCaptureSettingsFile(dir, quiet);
  const live = await createLiveCaptureSettings(file);
  assert.deepEqual(live.get(), { remember: true, engine: "duckduckgo" });
  for (const bad of [null, {}, { remember: "false" }, { remember: 0 }, [true], "x"]) {
    await assert.rejects(live.update(bad), (e: unknown) => e instanceof CaptureSettingsError && e.message === CAPTURE_SETTINGS_INVALID);
  }
  assert.deepEqual(await live.update({ remember: false, extra: "ignorado" }), { remember: false, engine: "duckduckgo" });
  assert.deepEqual(live.get(), { remember: false, engine: "duckduckgo" });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, CAPTURE_SETTINGS_FILE), "utf8")), { v: 1, remember: false, engine: "duckduckgo" });
  // Lo devuelto es una copia.
  const got = live.get();
  got.remember = true;
  assert.equal(live.get().remember, false);
});

test("buscador (navegador integrado): se guarda campo a campo y un valor fuera de la lista se rechaza", async () => {
  const dir = fresh();
  const live = await createLiveCaptureSettings(createCaptureSettingsFile(dir, quiet));
  assert.deepEqual(await live.update({ engine: "brave" }), { remember: true, engine: "brave" });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, CAPTURE_SETTINGS_FILE), "utf8")), { v: 1, remember: true, engine: "brave" });
  for (const bad of [{ engine: "https://evil.example/?q=" }, { engine: "__proto__" }, { engine: 1 }, { engine: "brave", remember: "x" }]) {
    await assert.rejects(live.update(bad), (e: unknown) => e instanceof CaptureSettingsError, JSON.stringify(bad));
  }
  assert.equal(live.get().engine, "brave");
  // Un archivo con un buscador desconocido vuelve al de por defecto.
  writeFileSync(join(dir, CAPTURE_SETTINGS_FILE), JSON.stringify({ v: 1, remember: false, engine: "evil" }));
  assert.deepEqual(await createCaptureSettingsFile(dir, quiet).load(), { remember: false, engine: "duckduckgo" });
});
