import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { DocStore } from "../../../src/server/storage/documents.ts";

let dir = "";
let store: DocStore;

const LIB = { id: "lib-aaaaaaaaaa", name: "Kit Marca", publishedAt: "2026-01-01T00:00:00.000Z" };

const doc = (name: string, extra: Record<string, unknown> = {}) => ({
  format: "jav",
  version: 2,
  name,
  variables: {},
  pages: [{ id: "p1", name: "Página 1", children: [] }],
  meta: { createdWith: "Jav Design", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
  ...extra,
});

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-doclib-"));
  store = new DocStore(dir);
  await store.init();
});

afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

test("DocInfo.library solo en documentos publicados (los demás, como antes)", async () => {
  await writeFile(join(dir, "kit.jav"), JSON.stringify(doc("Kit Marca", { library: LIB })));
  await writeFile(join(dir, "app.jav"), JSON.stringify(doc("App")));
  const list = await store.list();
  const kit = list.find((d) => d.id === "kit")!;
  const app = list.find((d) => d.id === "app")!;
  assert.deepEqual(kit.library, { id: LIB.id, name: LIB.name });
  assert.equal("library" in app, false, "sin campo nuevo");
  assert.deepEqual(Object.keys(app).sort(), ["id", "name", "updatedAt"]);
  // Desde la caché por firma, igual; y mutar la respuesta no toca la caché.
  (kit.library as { name: string }).name = "otro";
  assert.deepEqual((await store.list()).find((d) => d.id === "kit")!.library, { id: LIB.id, name: LIB.name });
  // Documento en memoria.
  await store.get("kit");
  assert.deepEqual((await store.list()).find((d) => d.id === "kit")!.library, { id: LIB.id, name: LIB.name });
});

test("fileInfo: lstat sin seguir enlaces; null si no existe; ids con ruta lanzan", async () => {
  await writeFile(join(dir, "kit.jav"), JSON.stringify(doc("Kit")));
  await symlink(join(dir, "kit.jav"), join(dir, "enlace.jav"));
  assert.equal((await store.fileInfo("kit"))?.regular, true);
  assert.equal((await store.fileInfo("enlace"))?.regular, false);
  assert.equal(await store.fileInfo("nada"), null);
  for (const bad of ["../kit", "a/b", "/etc/passwd", "Kit", ""]) await assert.rejects(store.fileInfo(bad), /id de documento inválido/, bad);
});

test("readRegular: devuelve el de memoria, no retiene salvo retain y rechaza enlaces", async () => {
  await writeFile(join(dir, "kit.jav"), JSON.stringify(doc("Kit")));
  const a = await store.readRegular("kit", 1 << 20);
  assert.equal(a?.name, "Kit");
  const loaded = await store.get("kit");
  assert.equal(await store.readRegular("kit", 1 << 20), loaded, "si está en memoria, esa instancia");
  await symlink(join(dir, "kit.jav"), join(dir, "enlace.jav"));
  assert.equal(await store.readRegular("enlace", 1 << 20), null);
});

test("list(): omite enlaces simbólicos y archivos sobre el tope sin leerlos", async () => {
  const outside = await mkdtemp(join(tmpdir(), "jav-doclib-out-"));
  try {
    await writeFile(join(outside, "secreto.jav"), JSON.stringify(doc("Secreto")));
    await symlink(join(outside, "secreto.jav"), join(dir, "enlace.jav"));
    await writeFile(join(dir, "grande.jav"), JSON.stringify(doc("Grande", { pad: "x".repeat(4096) })));
    await writeFile(join(dir, "normal.jav"), JSON.stringify(doc("Normal")));
    store.maxFileBytes = 2048;
    const ids = (await store.list()).map((d) => d.id);
    assert.ok(ids.includes("normal"));
    assert.ok(!ids.includes("enlace"), "el enlace no se sigue");
    assert.ok(!ids.includes("grande"), "el archivo sobre el tope no se lee");
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
});

test("S5: importDocument quita library del documento importado", async () => {
  const { id } = await store.importDocument(JSON.stringify(doc("Kit Marca", { library: LIB })), "Kit");
  const imported = await store.get(id);
  assert.equal(imported.library, undefined);
  assert.equal((await store.list()).find((d) => d.id === id)!.library, undefined);
});
