import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { cloneDocumentData } from "../../../src/core/model/clone.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { LibraryIndex, MAX_LIBRARY_FILE_BYTES } from "../../../src/server/storage/libraries.ts";

const LIB = "lib-aaaaaaaaaa";

let dir = "";
let outside = "";
let store: DocStore;

/** Documento librería con un botón (componente). */
function libraryDoc(name: string, libId = LIB, base?: JavDocument): JavDocument {
  const doc = cloneDocumentData(base ?? ({
    format: "jav",
    version: 2,
    name,
    variables: {},
    pages: [{ id: "p1", name: "Página 1", children: [] }],
    meta: { createdWith: "Jav Design", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
  } as JavDocument));
  doc.name = name;
  doc.library = { id: libId, name, publishedAt: "2026-01-01T00:00:00.000Z" };
  doc.pages[0].children = [{ id: "btn", type: "frame", name: "Botón", reusable: true, width: 120, height: 40, children: [] }];
  return doc;
}

const writeDoc = (file: string, doc: JavDocument) => writeFile(file, JSON.stringify(doc));

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-libidx-"));
  outside = await mkdtemp(join(tmpdir(), "jav-libidx-out-"));
  store = new DocStore(dir);
  await store.init();
});

afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});

test("list: solo documentos con library válido, con unidades y sin duplicados", async () => {
  await writeDoc(join(dir, "kit-marca.jav"), libraryDoc("Kit Marca"));
  const index = new LibraryIndex(store);
  const list = await index.list();
  assert.equal(list.length, 1);
  assert.deepEqual({ ...list[0], updatedAt: "" }, { id: LIB, docId: "kit-marca", name: "Kit Marca", units: 1, updatedAt: "", duplicate: false });
  // Segunda llamada: caché (mismo resultado).
  assert.deepEqual(await index.list(), list);
});

test("S2: un .jav que es enlace simbólico (aunque apunte a una librería válida fuera de la carpeta) no se lista ni se lee", async () => {
  const target = join(outside, "fuera.jav");
  await writeDoc(target, libraryDoc("Fuera"));
  await symlink(target, join(dir, "enlace.jav"));
  const index = new LibraryIndex(store);
  assert.deepEqual(await index.list(), []);
  assert.equal((await store.fileInfo("enlace"))?.regular, false);
  assert.equal(await store.readRegular("enlace", MAX_LIBRARY_FILE_BYTES), null);
  const found = await index.find({ id: LIB, docId: "enlace" });
  assert.notEqual(found.kind, "one", "nunca es un origen");
});

test("S2: archivo por encima del tope no se lee (lstat antes de leer)", async () => {
  await writeDoc(join(dir, "kit-marca.jav"), libraryDoc("Kit Marca"));
  assert.equal(await store.readRegular("kit-marca", 10), null, "con un tope menor que el archivo no se lee");
  assert.ok(await store.readRegular("kit-marca", MAX_LIBRARY_FILE_BYTES));
  // Archivo grande de verdad (> 50 MB): basta con su tamaño, no hace falta que sea JSON.
  await writeFile(join(dir, "enorme.jav"), Buffer.alloc(MAX_LIBRARY_FILE_BYTES + 1, 32));
  assert.equal(await store.readRegular("enorme", MAX_LIBRARY_FILE_BYTES), null);
  const index = new LibraryIndex(store);
  assert.deepEqual((await index.list()).map((e) => e.docId), ["kit-marca"]);
});

test("S3: library inválido no lista; documento hostil se repara sin library", async () => {
  const bad = libraryDoc("Mala");
  (bad.library as { id: string }).id = "../../etc";
  await writeDoc(join(dir, "mala.jav"), bad);
  const proto = libraryDoc("Proto");
  (proto as unknown as Record<string, unknown>).library = { id: "__proto__", name: "x", publishedAt: "y" };
  await writeDoc(join(dir, "proto.jav"), proto);
  const index = new LibraryIndex(store);
  assert.deepEqual(await index.list(), []);
});

test("S5: dos documentos con el mismo id → duplicate y find = many (nunca elige)", async () => {
  await writeDoc(join(dir, "kit-marca.jav"), libraryDoc("Kit Marca"));
  await writeDoc(join(dir, "kit-copia.jav"), libraryDoc("Kit Marca"));
  const index = new LibraryIndex(store);
  const list = await index.list();
  assert.equal(list.length, 2);
  assert.ok(list.every((e) => e.duplicate));
  assert.deepEqual(await index.find({ id: LIB, docId: "kit-marca" }), { kind: "many" });
});

test("find: one (también movido), unpublished y none", async () => {
  await writeDoc(join(dir, "kit-marca.jav"), libraryDoc("Kit Marca"));
  const index = new LibraryIndex(store);
  const one = await index.find({ id: LIB, docId: "kit-marca" });
  assert.equal(one.kind, "one");
  assert.equal(one.kind === "one" && one.source.docId, "kit-marca");
  // Movido: el vínculo apunta a un documento que ya no existe, pero hay un único candidato.
  const moved = await index.find({ id: LIB, docId: "viejo" });
  assert.equal(moved.kind === "one" && moved.source.docId, "kit-marca");
  // Ninguno con ese id: si el docId sigue en la carpeta, dejó de compartirse; si no, no se encuentra.
  assert.deepEqual(await index.find({ id: "lib-bbbbbbbbbb", docId: "kit-marca" }), { kind: "unpublished" });
  assert.deepEqual(await index.find({ id: "lib-bbbbbbbbbb", docId: "nada" }), { kind: "none" });
});

test("S1: ids hostiles en el vínculo no construyen rutas ni salen de la carpeta", async () => {
  await writeDoc(join(outside, "secreto.jav"), libraryDoc("Secreto", "lib-cccccccccc"));
  const index = new LibraryIndex(store);
  for (const docId of ["../" + outside.split("/").pop() + "/secreto", "/etc/passwd", "__proto__", "a/b"]) {
    assert.deepEqual(await index.find({ id: "lib-cccccccccc", docId }), { kind: "none" }, docId);
  }
  assert.deepEqual(await index.find({ id: "../x", docId: "kit" }), { kind: "none" });
  await assert.rejects(store.fileInfo("../x"), /id de documento inválido/);
  assert.equal(await index.source({ id: "lib-cccccccccc", docId: "../secreto" }), null);
});

test("find con `entries` ya listadas no vuelve a listar la carpeta", async () => {
  await writeDoc(join(dir, "kit-marca.jav"), libraryDoc("Kit Marca"));
  const index = new LibraryIndex(store);
  const entries = await index.list();
  let lists = 0;
  const list = index.list.bind(index);
  index.list = () => {
    lists++;
    return list();
  };
  const one = await index.find({ id: LIB, docId: "kit-marca" }, entries);
  assert.equal(one.kind === "one" && one.source.docId, "kit-marca");
  assert.equal(lists, 0);
  await index.find({ id: LIB, docId: "kit-marca" });
  assert.equal(lists, 1);
});
