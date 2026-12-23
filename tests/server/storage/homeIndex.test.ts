import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtemp, mkdir, readdir, readFile, rename, rm, symlink, unlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { KITS, kitSections } from "../../../src/core/library/kits.ts";
import { walk } from "../../../src/core/model/tree.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { HOME_SYSTEMS, homeFacts } from "../../../src/server/storage/homeMetadata.ts";
import { HomeIndex } from "../../../src/server/storage/homeIndex.ts";
import { MAX_HOME_PROJECTS, MAX_PROJECT_RESULTS, MAX_SEARCH_RESULTS } from "../../../src/server/storage/homeSearch.ts";

const nativePersistence = { skip: process.platform === "win32" && process.arch === "arm64"
  ? "libSQL 0.5.29 no distribuye un binario para Windows arm64." : false };

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "jav-summary-"));
  const privateDir = join(root, "private");
  const dir = join(root, "Proyectos");
  await mkdir(dir);
  const indexes: HomeIndex[] = [];
  t.after(async () => {
    for (const index of indexes) await index.close();
    await rm(root, { recursive: true, force: true });
  });
  const create = (store = new DocStore(dir)) => {
    const index = new HomeIndex(store, privateDir);
    indexes.push(index);
    return index;
  };
  return { dir, privateDir, create };
}

async function settled(index: HomeIndex) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const result = await index.summary();
    if (result.systems.every(s => s.usedBy !== null)) return result;
    await delay(10);
  }
  throw new Error("No se completó el índice.");
}

function project() {
  const doc = blankDocument("contenido privado");
  doc.meta.updatedAt = "2026-01-02T03:04:05.000Z";
  doc.pages[0]!.children = [
    { id: "label", type: "frame", width: 90, height: 20 },
    { id: "cover", type: "frame", width: 640, height: 480, children: [{ id: "nested", type: "frame" }] },
    structuredClone(KITS.jav!.kit),
  ];
  doc.pages.push({ id: "next", name: "Página privada", children: [{ id: "sh-kit-lookalike", type: "frame" }] });
  return doc;
}

test("el manifiesto de Inicio coincide con los ids, marcas y componentes de los kits reales", () => {
  for (const kit of Object.values(KITS)) {
    const doc = blankDocument("x");
    doc.pages[0]!.children = kitSections(kit).map(section => section.kit);
    assert.deepEqual(homeFacts(doc).kits, [kit.id]);
    const system = HOME_SYSTEMS.find(s => s.id === kit.id);
    if (system) {
      let count = 0;
      walk(doc.pages[0]!.children, n => { if (n.reusable) count++; });
      assert.equal(system.components, count);
      assert.equal(system.name, kit.name);
    }
  }
  const doc = blankDocument("Arc");
  for (const section of kitSections(KITS.arc!)) {
    doc.pages[0]!.children = [section.kit];
    assert.deepEqual(homeFacts(doc).kits, ["arc"]);
    doc.pages[0]!.children = [{ ...section.kit, children: section.kit.children!.slice(1) }];
    assert.deepEqual(homeFacts(doc).kits, ["arc"]);
  }
  doc.pages[0]!.children = [{ id: "arc-kit", type: "frame", name: "Arc" }];
  assert.deepEqual(homeFacts(doc).kits, []);
  doc.pages[0]!.children = [{ id: "group", type: "group", children: [KITS.jav!.kit] }];
  assert.deepEqual(homeFacts(doc).kits, ["jav"]);
  assert.equal(homeFacts(doc).screens, 0);
});

test("consulta fría sin lecturas de contenido, persistencia en libSQL y reemplazo externo con igual fecha lógica", nativePersistence, async t => {
  const f = await fixture(t);
  const doc = project(), file = join(f.dir, "alpha.jav");
  const raw = JSON.stringify(doc);
  await writeFile(file, raw);
  await symlink(file, join(f.dir, "link.jav"));
  const store = new DocStore(f.dir);
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  const original = store.readHomeFacts.bind(store);
  const read = t.mock.method(store, "readHomeFacts", async (id: string, signature: string) => {
    await gate;
    return original(id, signature);
  });
  const index = f.create(store);
  const first = index.summary().then(result => {
    assert.equal(read.mock.callCount(), 0);
    return result;
  });
  const [cold, concurrent] = await Promise.all([first, index.summary()]).finally(resume);
  assert.deepEqual(cold, concurrent);
  assert.deepEqual(cold.projects.map(p => [p.id, p.pages, p.kits]), [["alpha", null, null]]);
  assert.equal(cold.systems[0]!.usedBy, null);
  const warm = await settled(index);
  assert.equal(warm.folder, "Proyectos");
  assert.deepEqual(warm.projects, [{ id: "alpha", updatedAt: doc.meta.updatedAt, pages: 2, screens: 4,
    width: 640, height: 480, kits: ["jav"] }]);
  assert.deepEqual(warm.systems.map(s => [s.id, s.usedBy]), [["arc", 0], ["shadcn", 0], ["jav", 1]]);
  assert.equal(read.mock.callCount(), 1);
  assert.equal(await readFile(file, "utf8"), raw);
  await index.close();
  const dir = join(f.privateDir, "home-index");
  const filename = (await readdir(dir)).find(n => n.endsWith(".db"))!;
  const { default: Database } = await import("libsql");
  const database = new Database(join(dir, filename), { readonly: true });
  try {
    // Función vectorial de libSQL, disponible en el motor Turso embebido.
    const evidence = database.prepare("SELECT vector_distance_cos(vector32('[1,0]'), vector32('[1,0]')) AS distance FROM projects WHERE id=?").get("alpha");
    assert.equal((evidence as {distance: number}).distance, 0);
    assert.doesNotMatch(JSON.stringify(database.prepare("SELECT * FROM projects").all()), /contenido privado|Página privada|\.jav|nested/);
  } finally { database.close(); }
  const reopenedStore = new DocStore(f.dir);
  const reread = t.mock.method(reopenedStore, "readHomeFacts");
  const reopened = f.create(reopenedStore);
  assert.deepEqual(await reopened.summary(), warm);
  assert.equal(reread.mock.callCount(), 0);
  doc.pages[0]!.children = [];
  await writeFile(join(f.dir, "replacement"), JSON.stringify(doc));
  await rename(join(f.dir, "replacement"), file);
  assert.equal((await reopened.summary()).projects[0]!.screens, null);
  const changed = await settled(reopened);
  assert.deepEqual(changed.projects, [{ id: "alpha", updatedAt: doc.meta.updatedAt, pages: 2, screens: 1, kits: [] }]);
  assert.equal(changed.systems[2]!.usedBy, 0);
  await unlink(file);
  assert.deepEqual((await reopened.summary()).projects, []);
});

test("ediciones pendientes prevalecen y no se publican bajo la firma del archivo anterior", nativePersistence, async t => {
  const f = await fixture(t);
  const doc = project();
  await writeFile(join(f.dir, "alpha.jav"), JSON.stringify(doc));
  const store = new DocStore(f.dir);
  await store.init();
  try {
    const index = f.create(store);
    assert.equal((await index.summary()).projects[0]!.screens, 4);
    const edited = structuredClone(await store.get("alpha"));
    edited.pages[0]!.children = [];
    await store.commit("alpha", edited, { agent: "Tú", summary: "Editar", nodeIds: [] });
    assert.equal((await index.summary()).projects[0]!.screens, 1);
    const diskReader = f.create();
    assert.equal((await diskReader.summary()).projects[0]!.screens, 4);
    await store.flush();
    assert.equal((await settled(diskReader)).projects[0]!.screens, 1);
  } finally { await store.flush(); }
});

test("degradación sin base persistente, archivos inválidos y reutilización del listado validado", async t => {
  const f = await fixture(t);
  await writeFile(f.privateDir, "no es un directorio");
  await writeFile(join(f.dir, "ok.jav"), JSON.stringify(project()));
  await writeFile(join(f.dir, "bad.jav"), "contenido inválido");
  const store = new DocStore(f.dir);
  assert.deepEqual((await store.list()).map(d => d.id), ["ok"]);
  const read = t.mock.method(store, "readHomeFacts");
  const index = f.create(store);
  const warm = await settled(index);
  assert.deepEqual(warm.projects.map(p => [p.id, p.screens]), [["ok", 4]]);
  assert.deepEqual(read.mock.calls.map(call => call.arguments[0]), ["bad"]);
  assert.doesNotMatch(JSON.stringify(warm), /contenido|privad|\.jav|jav-summary-/);
});

test("documento v1 conserva sus bytes, y una fecha de contenido inválida usa la del archivo", async t => {
  const f = await fixture(t);
  const file = join(f.dir, "legacy.jav");
  const doc = blankDocument("anterior");
  const { pages, ...base } = doc;
  const raw = JSON.stringify({ ...base, version: 1, children: pages[0]!.children, meta: { updatedAt: "texto privado" } });
  await writeFile(file, raw);
  const summary = await settled(f.create());
  assert.deepEqual(summary.projects.map(p => [p.id, p.pages, p.screens]), [["legacy", 1, 0]]);
  assert.match(summary.projects[0]!.updatedAt, /^\d{4}-\d\d-\d\dT/);
  assert.equal(await readFile(file, "utf8"), raw);
});

test("el límite de inventario no convierte una muestra de la carpeta en un total exacto", async t => {
  const f = await fixture(t);
  for (let start = 0; start < 513; start += 32) {
    const count = Math.min(32, 513 - start);
    await Promise.all(Array.from({ length: count }, (_, i) => writeFile(join(f.dir, `doc-${start + i}.jav`), "{}")));
  }
  const store = new DocStore(f.dir);
  const read = t.mock.method(store, "readHomeFacts");
  const index = f.create(store);
  const summary = await index.summary();
  assert.equal(summary.projects.length, 512);
  assert.ok(summary.systems.every(system => system.usedBy === null));
  assert.equal(read.mock.callCount(), 0);
  await index.close();
});

/** Todos con la misma fecha, para que solo la decida cada prueba. */
async function writeProjects(dir: string, names: string[], raw: string) {
  const old = new Date("2026-01-02T03:04:05.000Z");
  for (let i = 0; i < names.length; i += 32) {
    await Promise.all(names.slice(i, i + 32).map(async name => {
      await writeFile(join(dir, name), raw);
      await utimes(join(dir, name), old, old);
    }));
  }
}

const numbered = (count: number) => Array.from({ length: count }, (_, i) => `doc-${String(i).padStart(4, "0")}.jav`);

test("el proyecto recién guardado figura en Recientes y Buscar aunque la carpeta lo enumere tras el límite", async t => {
  const f = await fixture(t);
  const doc = blankDocument("Proyecto");
  doc.meta.updatedAt = "2026-01-02T03:04:05.000Z";
  const names = numbered(MAX_HOME_PROJECTS + 1);
  await writeProjects(f.dir, names, JSON.stringify(doc));
  const index = f.create();
  const before = new Set((await index.summary()).projects.map(p => p.id));
  const omitted = names.map(name => name.slice(0, -4)).filter(id => !before.has(id));
  assert.equal(omitted.length, 1);
  const newest = omitted[0]!;
  doc.meta.updatedAt = "2026-01-03T00:00:00.000Z";
  await writeFile(join(f.dir, newest + ".jav"), JSON.stringify(doc));
  const summary = await index.summary();
  assert.equal(summary.projects[0]?.id, newest);
  assert.equal(summary.projects.length, MAX_HOME_PROJECTS);
  assert.ok(summary.systems.every(system => system.usedBy === null));
  const search = await index.searchIndex();
  assert.equal(search.projects[0]?.id, newest);
  assert.equal(search.complete, false);
  await unlink(join(f.dir, names.find(name => name !== newest + ".jav")!));
  const exact = await index.searchIndex();
  assert.equal(exact.projects.length, MAX_HOME_PROJECTS);
  assert.equal(exact.complete, true);
});

test("con fechas iguales el límite elige siempre los mismos proyectos por id", async t => {
  const f = await fixture(t);
  const names = numbered(MAX_HOME_PROJECTS + 8);
  await writeProjects(f.dir, names, "{}");
  const expected = names.slice(0, MAX_HOME_PROJECTS).map(name => name.slice(0, -4));
  assert.deepEqual((await f.create().summary()).projects.map(p => p.id), expected);
});

test("el recorrido de la carpeta sigue acotado e indica cobertura parcial", async t => {
  const f = await fixture(t);
  await writeProjects(f.dir, Array.from({ length: 8192 }, (_, i) => `nota-${i}.txt`), "");
  const index = f.create();
  assert.deepEqual(await index.searchIndex(), { projects: [], complete: true });
  await writeFile(join(f.dir, "nota-extra.txt"), "");
  assert.deepEqual(await index.searchIndex(), { projects: [], complete: false });
});

test("el listado visual reutiliza la versión validada tras reiniciar y detecta sustituciones", nativePersistence, async t => {
  const f = await fixture(t);
  const file = join(f.dir, "alpha.jav");
  const doc = project();
  await writeFile(file, JSON.stringify(doc));
  const first = f.create();
  const expected = await first.listForEditor();
  await first.summary();
  await first.close();
  const store = new DocStore(f.dir);
  const second = f.create(store);
  assert.deepEqual(await second.listForEditor(), expected);
  // Una lectura completa habría poblado los metadatos de DocStore.
  const { statSig } = await import("../../../src/server/storage/historyFiles.ts");
  const { lstat } = await import("node:fs/promises");
  assert.equal(store.cachedHomeFacts("alpha", statSig(await lstat(file))), undefined);
  assert.deepEqual(await store.list(), expected);
  assert.ok(store.cachedHomeFacts("alpha", statSig(await lstat(file))));
  doc.name = "Otro nombre";
  await writeFile(join(f.dir, "temp"), JSON.stringify(doc));
  await rename(join(f.dir, "temp"), file);
  assert.equal((await second.listForEditor())[0]?.name, "Otro nombre");
  await unlink(file);
  await symlink(join(f.dir, "temp"), file);
  assert.deepEqual(await second.listForEditor(), []);
});

test("un bloqueo temporal de libSQL no pierde la actualización pendiente", nativePersistence, async t => {
  const f = await fixture(t);
  const file = join(f.dir, "alpha.jav");
  const doc = project();
  await writeFile(file, JSON.stringify(doc));
  const index = f.create();
  await index.listForEditor();
  const dir = join(f.privateDir, "home-index");
  const { default: Database } = await import("libsql");
  const writer = new Database(join(dir, (await readdir(dir)).find(name => name.endsWith(".db"))!));
  try {
    writer.exec("BEGIN IMMEDIATE");
    assert.equal((await index.summary()).projects[0]?.pages, 2);
    writer.exec("ROLLBACK");
    await index.summary();
    assert.equal((writer.prepare("SELECT count(*) AS n FROM projects").get() as { n: number }).n, 1);
  } finally { writer.close(); }
});

test("Buscar proyecta destinos reales de todas las páginas y comparte la lectura del listado", async t => {
  const f = await fixture(t);
  const doc = blankDocument("Proyecto");
  const text = "contenido de capa privado";
  doc.pages = [
    { id: "inicio", name: "Página inicial", children: [
      { id: "portada", type: "frame", name: "Portada", children: [
        { id: "grupo", type: "frame", name: "Contenedor", children: [
          { id: "accion", type: "frame", reusable: true, name: "Botón primario" },
          { id: "texto", type: "text", text },
        ] },
        { id: "inst", type: "instance", ref: "accion", name: "Instancia" },
      ] },
    ] },
    { id: "kit", name: "Biblioteca", children: [
      { id: "tarjeta", type: "frame", reusable: true, name: "Tarjeta" },
      { id: "ejemplo", type: "frame", name: "<p>privado</p>" },
    ] },
  ];
  const font = { family: "Privada", weight: 400, style: "normal", format: "woff2", data: "d09GMg==" } as const;
  doc.fonts = { privada: font };
  await writeFile(join(f.dir, "alpha.jav"), JSON.stringify(doc));
  const store = new DocStore(f.dir);
  const read = t.mock.method(store, "readHomeFacts");
  const index = f.create(store);
  await index.listForEditor();
  const expected = {
    projects: [{ id: "alpha", updatedAt: doc.meta.updatedAt, entries: [
      { kind: "page", name: "Página inicial", pageId: "inicio" },
      { kind: "screen", name: "Portada", pageId: "inicio", nodeId: "portada" },
      { kind: "component", name: "Botón primario", pageId: "inicio", nodeId: "accion" },
      { kind: "page", name: "Biblioteca", pageId: "kit" },
      { kind: "component", name: "Tarjeta", pageId: "kit", nodeId: "tarjeta" },
      { kind: "screen", name: "ejemplo", pageId: "kit", nodeId: "ejemplo" },
    ] }], complete: true,
  };
  assert.deepEqual(await index.searchIndex(), expected);
  assert.deepEqual(await index.searchIndex(), expected);
  assert.equal(read.mock.callCount(), 0);
  assert.doesNotMatch(JSON.stringify(await index.summary()), /Portada|Botón|Tarjeta|Biblioteca/);
});

test("Buscar vuelve a usar libSQL al reiniciar y reconstruye una proyección corrupta o sustituida", nativePersistence, async t => {
  const f = await fixture(t);
  const file = join(f.dir, "alpha.jav");
  const doc = blankDocument("Proyecto");
  doc.pages[0]!.name = "Antes";
  await writeFile(file, JSON.stringify(doc));
  const first = f.create();
  const expected = await first.searchIndex();
  await first.close();
  const store = new DocStore(f.dir);
  const read = t.mock.method(store, "readHomeFacts");
  const second = f.create(store);
  assert.deepEqual(await second.searchIndex(), expected);
  assert.equal(read.mock.callCount(), 0);
  await second.close();
  const folder = join(f.privateDir, "home-index");
  const { default: Database } = await import("libsql");
  const db = new Database(join(folder, (await readdir(folder)).find(n => n.endsWith(".db"))!));
  try {
    db.prepare("UPDATE search_targets SET targets=? WHERE id=?").run(JSON.stringify({ entries: [
      { kind: "page", name: "Fila corrupta", pageId: "../invalido" },
    ], complete: true }), "alpha");
  } finally { db.close(); }
  const third = f.create(store);
  assert.deepEqual(await third.searchIndex(), expected);
  assert.equal(read.mock.callCount(), 1);
  doc.pages[0]!.name = "Ahora";
  await writeFile(join(f.dir, "new"), JSON.stringify(doc));
  await rename(join(f.dir, "new"), file);
  assert.equal((await third.searchIndex()).projects[0]?.entries[0]?.name, "Ahora");
  assert.equal(read.mock.callCount(), 2);
  await rename(file, join(f.dir, "origen"));
  await symlink(join(f.dir, "origen"), file);
  assert.deepEqual(await third.searchIndex(), { projects: [], complete: true });
});

test("el listado WS y Buscar en vuelo leen una sola vez el mismo archivo frío", async t => {
  const f = await fixture(t);
  await writeFile(join(f.dir, "alpha.jav"), JSON.stringify(blankDocument("Compartido")));
  const store = new DocStore(f.dir), index = f.create(store);
  let enter!: () => void, resume!: () => void;
  const entered = new Promise<void>(resolve => { enter = resolve; });
  const gate = new Promise<void>(resolve => { resume = resolve; });
  const info = store.fileInfo.bind(store);
  const fileRead = t.mock.method(store, "fileInfo", async (id: string) => {
    enter();
    await gate;
    return info(id);
  });
  const read = store.readHomeFacts.bind(store);
  t.mock.method(store, "readHomeFacts", (id: string, signature: string) => {
    const metadata = read(id, signature);
    resume();
    return metadata;
  });
  const listing = index.listForEditor();
  await entered;
  const [docs, search] = await Promise.all([listing, index.searchIndex()]);
  assert.equal(docs[0]?.name, "Compartido");
  assert.equal(search.projects[0]?.entries[0]?.kind, "page");
  assert.equal(fileRead.mock.callCount(), 1);
});

test("Buscar prioriza el documento pendiente sin guardar los destinos bajo la firma anterior", nativePersistence, async t => {
  const f = await fixture(t);
  const doc = blankDocument("Prueba");
  doc.pages[0]!.name = "Guardada";
  await writeFile(join(f.dir, "alpha.jav"), JSON.stringify(doc));
  const store = new DocStore(f.dir);
  await store.init();
  try {
    const index = f.create(store);
    await index.searchIndex();
    const edited = structuredClone(await store.get("alpha"));
    edited.pages[0]!.name = "Editada";
    await store.commit("alpha", edited, { agent: "Tú", summary: "Editar", nodeIds: [] });
    assert.equal((await index.searchIndex()).projects[0]?.entries[0]?.name, "Editada");
    const disk = f.create();
    assert.equal((await disk.searchIndex()).projects[0]?.entries[0]?.name, "Guardada");
    await store.flush();
    assert.equal((await disk.searchIndex()).projects[0]?.entries[0]?.name, "Editada");
  } finally { await store.flush(); }
});

test("Buscar distingue los topes exactos del truncamiento por proyecto y por respuesta, incluso sin base", async t => {
  const f = await fixture(t);
  await writeFile(f.privateDir, "sin base");
  const doc = blankDocument("x");
  const page = doc.pages[0]!;
  page.children = Array.from({ length: MAX_PROJECT_RESULTS - 1 }, (_, i) => ({ id: "frame-" + i, type: "frame" }));
  const raw = JSON.stringify(doc);
  const file = join(f.dir, "doc-0.jav");
  await writeFile(file, raw);
  const index = f.create();
  assert.equal((await index.searchIndex()).complete, true);
  page.children.push({ id: "uno-mas", type: "frame" });
  await writeFile(file, JSON.stringify(doc));
  const truncated = await index.searchIndex();
  assert.equal(truncated.complete, false);
  assert.equal(truncated.projects[0]?.entries.length, MAX_PROJECT_RESULTS);
  const count = MAX_SEARCH_RESULTS / MAX_PROJECT_RESULTS;
  await Promise.all(Array.from({ length: count }, (_, i) => writeFile(join(f.dir, `doc-${i}.jav`), raw)));
  const exact = await index.searchIndex();
  assert.equal(exact.complete, true);
  assert.equal(exact.projects.flatMap(p => p.entries).length, MAX_SEARCH_RESULTS);
  await writeFile(join(f.dir, "mas.jav"), JSON.stringify(blankDocument("Extra")));
  const capped = await index.searchIndex();
  assert.equal(capped.complete, false);
  assert.equal(capped.projects.flatMap(p => p.entries).length, MAX_SEARCH_RESULTS);
});

test("cancelar un lector no interrumpe la búsqueda de otro editor", async t => {
  const f = await fixture(t);
  await writeFile(join(f.dir, "prueba.jav"), JSON.stringify(project()));
  const index = f.create();
  const owner = new AbortController();
  const cancelled = index.searchIndex(owner.signal);
  const other = index.searchIndex();
  owner.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
  assert.equal((await other).projects[0]?.id, "prueba");
  await assert.rejects(index.searchIndex(owner.signal), { name: "AbortError" });
});
