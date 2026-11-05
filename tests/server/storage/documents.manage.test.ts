import assert from "node:assert/strict";
import { lstat, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { cloneDocumentData } from "../../../src/core/model/clone.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

// Sprint 6 · renombrar, duplicar y borrar documentos en `DocStore` (solo carpetas temporales).

let dir = "";
let opened: DocStore[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-manage-"));
});

afterEach(async () => {
  for (const s of opened) await s.flush();
  opened = [];
  await rm(dir, { recursive: true, force: true });
});

async function store(): Promise<DocStore> {
  const s = new DocStore(dir);
  opened.push(s);
  await s.init();
  return s;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const onDisk = async (id: string) => JSON.parse(await readFile(join(dir, `${id}.jav`), "utf8")) as JavDocument;
const exists = (id: string) => lstat(join(dir, `${id}.jav`)).then(() => true, () => false);

/** Documento con fuentes propias, una imagen embebida, vínculo de librería y publicado como librería. */
function richDocument(name: string): JavDocument {
  const doc = blankDocument(name);
  doc.pages[0].children.push({ type: "image", id: "foto", name: "Foto", width: 10, height: 10, src: "data:image/png;base64,iVBORw0KGgo=" } as never);
  doc.fonts = { "f-0123456789ab": { family: "Mía", weight: 400, style: "normal", format: "woff2", data: "AAAA" } } as never;
  doc.library = { id: "lib-abcdefgh", name: "Marca", publishedAt: "2026-01-01T00:00:00.000Z" } as never;
  return doc;
}

test("rename: cambia el nombre (no el id), se lista y persiste, y es un paso de deshacer", async () => {
  const s = await store();
  const id = await s.create("Landing");
  const before = await s.get(id);
  const r = await s.rename(id, "  Landing v2  ", "Tú");
  assert.deepEqual(r, { id, name: "Landing v2", changed: true });
  assert.equal((await s.get(id)).name, "Landing v2");
  assert.notEqual((await s.get(id)).meta.updatedAt < before.meta.updatedAt, true);
  assert.equal((await s.list()).find((d) => d.id === id)?.name, "Landing v2");
  await s.flush();
  assert.equal((await onDisk(id)).name, "Landing v2");
  // Mismo id en disco y en la lista; las referencias (nodos) no cambian.
  assert.deepEqual((await readdir(dir)).filter((f) => f.endsWith(".jav")).sort(), ["jav-starter.jav", `${id}.jav`].sort());
  assert.equal(s.undo(id, "Tú"), true);
  assert.equal((await s.get(id)).name, "Landing");
});

test("rename: el mismo nombre no crea un paso de deshacer; nombres inválidos se rechazan sin tocar nada", async () => {
  const s = await store();
  const id = await s.create("Landing");
  assert.equal((await s.rename(id, "Landing", "Tú")).changed, false);
  assert.equal(s.undo(id, "Tú"), false);
  for (const bad of ["", "   ", "a\nb", "x".repeat(121)]) {
    await assert.rejects(s.rename(id, bad, "Tú"));
  }
  assert.equal((await s.get(id)).name, "Landing");
});

test("rename de un documento que no está abierto (sin caché) también persiste y emite documents", async () => {
  const s = await store();
  const id = await s.create("Otro");
  await s.flush();
  let documents = 0;
  s.on("documents", () => documents++);
  const fresh = await store();
  fresh.on("documents", () => documents++);
  await fresh.rename(id, "Otro renombrado", "Tú");
  await fresh.flush();
  assert.equal((await onDisk(id)).name, "Otro renombrado");
  assert.equal(documents, 1);
});

test("rename e ids inválidos o inexistentes: error sin ruta", async () => {
  const s = await store();
  await assert.rejects(s.rename("../fuera", "x", "Tú"), /id de documento inválido/);
  await assert.rejects(s.rename("no-existe", "x", "Tú"), /no existe/);
});

test("duplicate: copia íntegra con id nuevo, sin librería publicada, sin historial y sin mutar el origen", async () => {
  const s = await store();
  const id = await s.importDocument(JSON.stringify(richDocument("Marca")), "Marca").then((r) => r.id);
  // `importDocument` quita `library` (S5): se publica a mano después.
  const src = await s.get(id);
  const published = cloneDocumentData(src);
  published.library = { id: "lib-abcdefgh", name: "Marca", publishedAt: "2026-01-01T00:00:00.000Z" } as never;
  await s.commit(id, published, { agent: "Tú", summary: "Publicar", nodeIds: [] });
  const original = cloneDocumentData(await s.get(id));

  const copy = await s.duplicate(id);
  assert.notEqual(copy.id, id);
  assert.equal(copy.name, "Marca (copia)");
  const dup = await s.get(copy.id);
  assert.equal(dup.library, undefined, "la copia no se publica con el id de la original");
  assert.deepEqual(dup.fonts, original.fonts);
  assert.deepEqual(dup.pages, original.pages);
  assert.equal((dup.pages[0].children[0] as { src?: string }).src, "data:image/png;base64,iVBORw0KGgo=");
  assert.equal(s.undo(copy.id, "Tú"), false, "sin historial heredado");
  // Independencia: editar la copia no toca el origen.
  const edited = cloneDocumentData(dup);
  edited.pages[0].children = [];
  await s.commit(copy.id, edited, { agent: "Tú", summary: "x", nodeIds: [] });
  assert.deepEqual(await s.get(id), original);
  await s.flush();
  assert.equal((await onDisk(copy.id)).pages[0].children.length, 0);
  assert.equal((await onDisk(id)).pages[0].children.length, 1);
  assert.deepEqual((await onDisk(id)).library, original.library);
});

test("duplicate: copia la versión en memoria (cambios sin guardar) y dos copias no chocan de id", async () => {
  const s = await store();
  const id = await s.create("Base");
  const next = cloneDocumentData(await s.get(id));
  next.pages[0].name = "Sin guardar";
  await s.commit(id, next, { agent: "Tú", summary: "x", nodeIds: [] });
  const [a, b] = await Promise.all([s.duplicate(id), s.duplicate(id)]);
  assert.notEqual(a.id, b.id);
  assert.equal((await s.get(a.id)).pages[0].name, "Sin guardar");
});

test("remove: borra el archivo, lo quita de la lista y de las cachés, y no reutiliza el id", async () => {
  const s = await store();
  const id = await s.create("Borrar");
  await s.flush();
  await s.remove(id);
  assert.equal(await exists(id), false);
  assert.equal((await s.list()).some((d) => d.id === id), false);
  await assert.rejects(s.get(id), /no existe/);
  assert.equal(s.undo(id, "Tú"), false);
  // Crear otro con el mismo nombre no recupera el id borrado (puntos de control y clientes tardíos).
  const again = await s.create("Borrar");
  assert.notEqual(again, id);
});

test("remove: un guardado pendiente no resucita el documento", async () => {
  const s = await store();
  const id = await s.create("Pendiente");
  await s.flush();
  const next = cloneDocumentData(await s.get(id));
  next.pages[0].name = "cambio";
  await s.commit(id, next, { agent: "Tú", summary: "x", nodeIds: [] });
  // El reloj de 250 ms está armado: borrar ahora y esperar a que vencería.
  await s.remove(id);
  await wait(400);
  await s.flush();
  assert.equal(await exists(id), false);
  assert.deepEqual((await readdir(dir)).filter((f) => f.includes(".tmp")), []);
});

test("remove: deshacer durante el borrado no rearma el guardado", async () => {
  const s = await store();
  const id = await s.create("Carrera");
  const next = cloneDocumentData(await s.get(id));
  next.pages[0].name = "cambio";
  await s.commit(id, next, { agent: "Tú", summary: "x", nodeIds: [] });
  const removing = s.remove(id);
  s.undo(id, "Tú");
  await removing;
  await wait(400);
  await s.flush();
  assert.equal(await exists(id), false);
});

test("remove: no borra el documento activo, ni enlaces simbólicos, ni ids inválidos o inexistentes", async () => {
  const s = await store();
  await assert.rejects(s.remove(s.active), /activo/);
  await writeFile(join(dir, "fuera.txt"), "no tocar");
  await symlink(join(dir, "fuera.txt"), join(dir, "enlace.jav"));
  await assert.rejects(s.remove("enlace"), /no existe/);
  assert.equal(await readFile(join(dir, "fuera.txt"), "utf8"), "no tocar");
  assert.equal((await lstat(join(dir, "enlace.jav"))).isSymbolicLink(), true);
  await assert.rejects(s.remove("../fuera"), /id de documento inválido/);
  await assert.rejects(s.remove("nada"), /no existe/);
});

test("remove: no toca adjuntos, otros documentos ni el estado de los demás; olvida su página activa", async () => {
  const s = await store();
  const keep = await s.create("Queda");
  const gone = await s.create("Se va");
  await s.setActivePage(gone, (await s.get(gone)).pages[0].id);
  await s.flush();
  const attachmentsDir = join(dir, ".attachments");
  await rm(attachmentsDir, { recursive: true, force: true });
  await import("node:fs/promises").then((fs) => fs.mkdir(attachmentsDir)).then(() => writeFile(join(attachmentsDir, "abc.png"), "x"));
  let emitted = 0;
  const removed: [string, unknown][] = [];
  s.on("documents", () => emitted++);
  s.on("removed", (id: string, doc: unknown) => removed.push([id, doc]));
  await s.remove(gone);
  assert.equal(removed.length, 1);
  assert.equal(removed[0]![0], gone);
  assert.equal((removed[0]![1] as { name?: string } | undefined)?.name, "Se va");
  await s.flush();
  assert.equal(emitted, 1);
  assert.equal(await exists(keep), true);
  assert.equal(await readFile(join(attachmentsDir, "abc.png"), "utf8"), "x");
  const state = JSON.parse(await readFile(join(dir, ".jav-state.json"), "utf8")) as { pages: Record<string, string> };
  assert.equal(Object.hasOwn(state.pages, gone), false);
});

test("remove: dos borrados a la vez del mismo documento → uno falla con mensaje claro", async () => {
  const s = await store();
  const id = await s.create("Doble");
  await s.flush();
  const results = await Promise.allSettled([s.remove(id), s.remove(id)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(await exists(id), false);
});

/** Barrera manual: la prueba decide cuándo sigue cada espera (sin relojes). */
function gate() {
  let release!: () => void;
  const promise = new Promise<void>((r) => (release = r));
  return { promise, release };
}

type ReadText = (id: string, maxBytes: number) => Promise<string | null>;

test("remove: una lectura de librería en curso (readRegular con retain) no resucita el documento borrado", async () => {
  const s = await store();
  const id = await s.create("Biblioteca");
  await s.flush();
  // Almacén frío: el documento no está en memoria, así que `readRegular` lee el archivo.
  const cold = await store();
  const reading = gate();
  const resume = gate();
  const internals = cold as unknown as { readRegularText: ReadText };
  const read = internals.readRegularText.bind(cold);
  internals.readRegularText = async (docId, maxBytes) => {
    const raw = await read(docId, maxBytes);
    if (docId === id) {
      reading.release();
      await resume.promise;
    }
    return raw;
  };
  const pending = cold.readRegular(id, cold.maxFileBytes, true);
  await reading.promise;
  await cold.remove(id);
  assert.equal(await exists(id), false);
  resume.release();
  assert.equal(await pending, null, "la lectura que terminó tras el borrado no devuelve el documento");
  await assert.rejects(cold.get(id), "no vuelve a la caché");
  assert.equal((await cold.list()).some((d) => d.id === id), false);
  await cold.flush();
  assert.equal(await exists(id), false);
});

test("remove: un borrado fallido no invalida lecturas posteriores ni deja el documento bloqueado", async () => {
  const s = await store();
  const id = await s.create("Sigue");
  await s.flush();
  await s.activate(id);
  await assert.rejects(s.remove(id), /activo/);
  const other = await s.create("Otro");
  await s.activate(other);
  assert.equal((await s.readRegular(id, s.maxFileBytes, true))?.name, "Sigue");
  await s.commit(id, { ...(await s.get(id)), name: "Cambiado" }, { agent: "Tú", summary: "x", nodeIds: [] });
  await s.flush();
  assert.equal((await onDisk(id)).name, "Cambiado");
});

test("remove: un flush de cierre que empieza tras drenar escrituras no vuelve a crear el archivo", async () => {
  // El objeto CommonJS del módulo (mutable); `syncBuiltinESMExports` lleva el cambio a los imports ESM de DocStore.
  const fs = (await import("node:fs/promises")).default;
  const { syncBuiltinESMExports } = await import("node:module");
  const s = await store();
  const id = await s.create("Pendiente");
  await s.rename(id, "Sucio", "Tú");
  const target = join(dir, `${id}.jav`);
  const atFinalStat = gate();
  const allowStat = gate();
  const atRename = gate();
  const allowRename = gate();
  const realLstat = fs.lstat;
  const realRename = fs.rename;
  let stats = 0;
  let renamed = false;
  const mutable = fs as unknown as { lstat: typeof realLstat; rename: typeof realRename };
  mutable.lstat = (async (...args: Parameters<typeof realLstat>) => {
    const result = await realLstat(...args);
    if (args[0] === target && ++stats === 2) {
      atFinalStat.release();
      await allowStat.promise;
    }
    return result;
  }) as typeof realLstat;
  mutable.rename = (async (...args: Parameters<typeof realRename>) => {
    if (args[1] === target) {
      renamed = true;
      atRename.release();
      await allowRename.promise;
    }
    return realRename(...args);
  }) as typeof realRename;
  syncBuiltinESMExports();
  try {
    const deleting = s.remove(id);
    await atFinalStat.promise;
    const flushing = s.flush();
    // Sin arreglo, el flush encola un guardado que se para en `rename`; con arreglo espera al borrado.
    await Promise.race([atRename.promise, new Promise((r) => setImmediate(r))]);
    allowStat.release();
    await deleting;
    allowRename.release();
    await flushing;
    assert.equal(renamed, false, "no se escribe un documento que se está borrando");
    assert.equal(await exists(id), false);
  } finally {
    allowStat.release();
    allowRename.release();
    mutable.lstat = realLstat;
    mutable.rename = realRename;
    syncBuiltinESMExports();
  }
});
