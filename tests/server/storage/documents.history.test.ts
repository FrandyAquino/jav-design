import assert from "node:assert/strict";
import fsPromises from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { randomBytes } from "node:crypto";
import { link, lstat, mkdir, mkdtemp, readFile, readdir, rename as renameFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { HistoryError, VERSION_ERRORS } from "../../../src/core/model/history.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { HISTORY_DIR, HistoryFiles, sha256 } from "../../../src/server/storage/historyFiles.ts";

// Sprint 7 · historial persistente y versiones con nombre en `DocStore` (solo carpetas temporales).

let dir = "";
let opened: DocStore[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-history-"));
});

afterEach(async () => {
  for (const s of opened) await s.flush().catch(() => {});
  opened = [];
  await rm(dir, { recursive: true, force: true });
});

async function store(): Promise<DocStore> {
  const s = new DocStore(dir);
  opened.push(s);
  await s.init();
  return s;
}

/** Cierra el almacén (como al salir) y abre otro sobre la misma carpeta: un reinicio. */
async function restart(s: DocStore): Promise<DocStore> {
  await s.flush();
  opened = opened.filter((o) => o !== s);
  return store();
}

const file = (id: string) => join(dir, `${id}.jav`);
const historyDir = (id: string) => join(dir, HISTORY_DIR, id);
const exists = (path: string) => lstat(path).then(() => true, () => false);

async function rename(s: DocStore, id: string, name: string) {
  const doc = await s.get(id);
  await s.commit(id, { ...doc, name }, { agent: "Tú", summary: `Nombre ${name}`, nodeIds: [] });
}

test("una escritura externa después de publicar no se reconoce como propia en el guardado siguiente", async () => {
  let s = await store();
  const id = await s.create("Base");
  await s.flush();
  const base = await s.get(id);
  const original = fsPromises.rename;
  let armed = true;
  try {
    fsPromises.rename = async (from, to) => {
      await original(from, to);
      if (armed && to === file(id)) {
        armed = false;
        await writeFile(file(id), JSON.stringify({ ...base, name: "EXTERNAL-AFTER-RENAME" }));
      }
    };
    syncBuiltinESMExports();
    await rename(s, id, "Internal-1");
    await s.flush();
  } finally {
    fsPromises.rename = original;
    syncBuiltinESMExports();
  }
  assert.equal(JSON.parse(await readFile(file(id), "utf8")).name, "EXTERNAL-AFTER-RENAME");
  await rename(s, id, "Internal-2");
  await s.flush();
  s = await restart(s);
  const view = await s.historyView(id);
  assert.ok(view.warnings.some((w) => w.kind === "external"));
  const version = view.versions.find((v) => v.name === "Cambio externo sin guardar en Jav");
  assert.ok(version, "el contenido externo tiene una versión recuperable");
  await s.restoreVersion(id, version.id, view.revision, "Tú");
  assert.equal((await s.get(id)).name, "EXTERNAL-AFTER-RENAME");
});

test("editar y deshacer durante un guardado conserva redo aunque vuelva al mismo objeto", async () => {
  let s = await store();
  const id = await s.create("Base", "blank");
  await s.flush();
  const original = HistoryFiles.prototype.writeIndex;
  let release!: () => void;
  let enter!: () => void;
  const entered = new Promise<void>((resolve) => { enter = resolve; });
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  let first = true;
  try {
    HistoryFiles.prototype.writeIndex = async function (...args) {
      if (first) { first = false; enter(); await blocked; }
      return original.apply(this, args);
    };
    const saving = s.createVersion(id, "Hito", "Tú");
    await entered;
    await rename(s, id, "Después");
    assert.equal(s.undo(id, "Tú"), true);
    release();
    await saving;
  } finally {
    release?.();
    HistoryFiles.prototype.writeIndex = original;
  }
  s = await restart(s);
  assert.equal((await s.get(id)).name, "Base");
  assert.equal(s.redo(id, "Tú"), true, "el cierre debe escribir el nuevo cursor aunque el documento sea la misma instancia");
  assert.equal((await s.get(id)).name, "Después");
});

test("deshacer y rehacer sobreviven a un reinicio, con el cursor de rehacer donde se dejó", async () => {
  let s = await store();
  const id = await s.create("A");
  await rename(s, id, "B");
  await rename(s, id, "C");
  await rename(s, id, "D");
  assert.equal(s.undo(id, "Tú"), true);
  assert.equal((await s.get(id)).name, "C");
  s = await restart(s);
  assert.equal((await s.get(id)).name, "C", "abre en el estado actual, no en el último commit");
  const view = await s.historyView(id);
  assert.deepEqual(view.undo.map((u) => u.summary), ["Nombre C", "Nombre B"]);
  assert.deepEqual(view.redo.map((u) => u.summary), ["Nombre D"]);
  assert.equal(s.redo(id, "Tú"), true);
  assert.equal((await s.get(id)).name, "D");
  assert.equal(s.redo(id, "Tú"), false);
  assert.equal(s.undo(id, "Tú"), true);
  assert.equal(s.undo(id, "Tú"), true);
  assert.equal(s.undo(id, "Tú"), true);
  assert.equal((await s.get(id)).name, "A");
  assert.equal(s.undo(id, "Tú"), false);
  // Y otra vez tras un segundo reinicio, ahora con todo en rehacer.
  s = await restart(s);
  assert.equal((await s.get(id)).name, "A");
  for (const name of ["B", "C", "D"]) {
    assert.equal(s.redo(id, "Tú"), true);
    assert.equal((await s.get(id)).name, name);
  }
});

test("un commit después de deshacer vacía rehacer también en disco", async () => {
  let s = await store();
  const id = await s.create("A");
  await rename(s, id, "B");
  s.undo(id, "Tú");
  await rename(s, id, "C");
  s = await restart(s);
  await s.get(id);
  assert.equal(s.redo(id, "Tú"), false);
  assert.equal(s.undo(id, "Tú"), true);
  assert.equal((await s.get(id)).name, "A");
});

test("tope de pasos: tras 120 cambios solo se guardan 100 pasos", async () => {
  let s = await store();
  const id = await s.create("N0");
  for (let i = 1; i <= 120; i++) await rename(s, id, `N${i}`);
  s = await restart(s);
  await s.get(id);
  let steps = 0;
  while (s.undo(id, "Tú")) steps++;
  assert.equal(steps, 100);
  assert.equal((await s.get(id)).name, "N20");
});

test("tope de bytes: lo que no cabe solo vive en la sesión y se guardan los pasos más cercanos", async () => {
  let s = await store();
  s.historyMaxBytes = 40_000;
  const id = await s.create("Grande");
  for (let i = 0; i < 12; i++) {
    const doc = await s.get(id);
    // Contenido incompresible y distinto en cada paso (~16 KB comprimidos).
    const noise = randomBytes(12_000).toString("base64");
    await s.commit(id, { ...doc, name: `G${i}`, meta: { ...doc.meta, note: noise } as JavDocument["meta"] }, { agent: "Tú", summary: `G${i}`, nodeIds: [] });
  }
  await s.flush();
  // En la sesión siguen los 12.
  const view = await s.historyView(id);
  assert.equal(view.undo.length, 12);
  s = await restart(s);
  const after = await s.historyView(id);
  assert.ok(after.undo.length >= 1 && after.undo.length < 12, `se guardaron ${after.undo.length}`);
  assert.equal(after.undo[0]!.summary, "G11", "los más cercanos primero");
  // Las instantáneas en disco respetan el tope (más la actual).
  const snaps = await readdir(join(historyDir(id), "snap"));
  let bytes = 0;
  for (const name of snaps) bytes += (await lstat(join(historyDir(id), "snap", name))).size;
  assert.ok(bytes <= 40_000 + 20_000, `bytes en disco: ${bytes}`);
  // Con un tope menor, los pasos que solo estaban en disco y ya no caben se quitan (sin pasos rotos ni avisos).
  s.historyMaxBytes = 20_000;
  await rename(s, id, "Final");
  s = await restart(s);
  const smaller = await s.historyView(id);
  assert.ok(smaller.undo.length >= 1 && smaller.undo.length < after.undo.length + 1, `quedan ${smaller.undo.length}`);
  let undone = 0;
  while (s.undo(id, "Tú")) undone++;
  assert.equal(undone, smaller.undo.length);
  assert.deepEqual((await s.historyView(id)).warnings, []);
});

test("archivo dañado: se lista, se abre la última versión buena con aviso y se aparta una copia", async () => {
  let s = await store();
  const id = await s.create("Bueno");
  await rename(s, id, "Bueno 2");
  await s.flush();
  await writeFile(file(id), "{ esto no es json");
  s = await restart(s);
  assert.ok((await s.list()).some((d) => d.id === id && d.name === "Bueno 2"), "se sigue listando");
  assert.equal((await s.get(id)).name, "Bueno 2");
  const view = await s.historyView(id);
  assert.deepEqual(view.warnings.map((w) => w.kind), ["recovered"]);
  assert.ok(s.activity.some((a) => a.docId === id && /dañado/.test(a.summary)));
  assert.equal(s.undo(id, "Tú"), true, "el historial sigue");
  s.redo(id, "Tú");
  await s.flush();
  assert.equal(JSON.parse(await readFile(file(id), "utf8")).name, "Bueno 2", "el archivo se reescribe con la buena");
  const damaged = await readdir(join(historyDir(id), "damaged"));
  assert.equal(damaged.length, 1);
  assert.equal(await readFile(join(historyDir(id), "damaged", damaged[0]!), "utf8"), "{ esto no es json");
  // Sin historial no hay recuperación: sigue fallando como siempre.
  await writeFile(file("suelto"), "{}");
  await assert.rejects(s.get("suelto"));
  assert.ok(!(await s.list()).some((d) => d.id === "suelto"));
});

test("cambio externo con el servidor apagado: se conserva, deshacer vuelve a lo anterior y se avisa", async () => {
  let s = await store();
  const id = await s.create("Original");
  await rename(s, id, "Mío");
  await s.flush();
  opened = opened.filter((o) => o !== s);
  const external = blankDocument("De fuera");
  await writeFile(file(id), JSON.stringify(external));
  s = await store();
  assert.equal((await s.get(id)).name, "De fuera", "no se pisa en silencio");
  const view = await s.historyView(id);
  assert.deepEqual(view.warnings.map((w) => w.kind), ["external"]);
  assert.equal(view.undo[0]!.summary, "Cambio externo al archivo");
  assert.equal(s.undo(id, "Tú"), true);
  assert.equal((await s.get(id)).name, "Mío");
  assert.equal(s.undo(id, "Tú"), true);
  assert.equal((await s.get(id)).name, "Original");
});

test("cambio externo con el documento abierto: antes de guardar encima se guarda como versión automática", async () => {
  const s = await store();
  const id = await s.create("Abierto");
  await s.flush();
  await new Promise((r) => setTimeout(r, 20));
  await writeFile(file(id), JSON.stringify(blankDocument("Editado fuera")));
  await rename(s, id, "Editado en Jav");
  await s.flush();
  assert.equal(JSON.parse(await readFile(file(id), "utf8")).name, "Editado en Jav");
  const view = await s.historyView(id);
  const auto = view.versions.find((v) => v.kind === "auto");
  assert.ok(auto, "versión automática con el cambio externo");
  assert.deepEqual(view.warnings.map((w) => w.kind), ["external"]);
  const revision = view.revision;
  await s.restoreVersion(id, auto.id, revision, "Tú");
  assert.equal((await s.get(id)).name, "Editado fuera");
});

/** `HistoryFiles` privado del almacén (para las barreras de prueba). */
const filesOf = (s: DocStore) => (s as unknown as { history: HistoryFiles }).history;

test("corte entre el índice y el documento: manda el índice (no es un cambio externo)", async () => {
  let s = await store();
  const id = await s.create("Uno");
  await s.flush();
  await rename(s, id, "Dos");
  // Corte real: el índice pendiente ya está en disco y el proceso cae antes de sustituir el documento.
  filesOf(s).beforeReplace = () => {
    throw new Error("corte simulado");
  };
  await assert.rejects(s.flush(), /corte simulado/);
  opened = opened.filter((o) => o !== s);
  assert.equal(JSON.parse(await readFile(file(id), "utf8")).name, "Uno", "el documento no llegó a cambiar");
  assert.equal(JSON.parse(await readFile(join(historyDir(id), "index.json"), "utf8")).pending, true);
  s = await store();
  assert.equal((await s.get(id)).name, "Dos");
  const view = await s.historyView(id);
  assert.deepEqual(view.warnings, []);
  assert.equal(s.undo(id, "Tú"), true);
  assert.equal((await s.get(id)).name, "Uno");
  await s.flush();
  assert.equal(JSON.parse(await readFile(file(id), "utf8")).name, "Uno");
});

test("índice dañado: se aparta, empieza un historial nuevo y se avisa", async () => {
  let s = await store();
  const id = await s.create("X");
  await rename(s, id, "Y");
  await s.flush();
  opened = opened.filter((o) => o !== s);
  await writeFile(join(historyDir(id), "index.json"), '{"format":"jav-history","version":1,"docId":"otro"}');
  s = await store();
  assert.equal((await s.get(id)).name, "Y");
  assert.equal(s.undo(id, "Tú"), false);
  assert.deepEqual((await s.historyView(id)).warnings.map((w) => w.kind), ["history-reset"]);
  const root = await readdir(join(dir, HISTORY_DIR));
  assert.ok(root.some((n) => n.startsWith(`${id}.reset-`)), "el anterior queda apartado");
  s = await restart(s);
  assert.deepEqual((await s.historyView(id)).warnings.map((w) => w.kind), ["history-reset"], "el aviso sobrevive");
});

test("instantánea dañada: el paso se salta con aviso", async () => {
  let s = await store();
  const id = await s.create("P0");
  await rename(s, id, "P1");
  await rename(s, id, "P2");
  s = await restart(s);
  const view = await s.historyView(id);
  assert.equal(view.undo.length, 2);
  // Daña todas las instantáneas menos la actual y la más antigua (P0) → se pierde la de P1.
  const snapDir = join(historyDir(id), "snap");
  const index = JSON.parse(await readFile(join(historyDir(id), "index.json"), "utf8")) as { undo: { hash: string }[] };
  await writeFile(join(snapDir, `${index.undo[1]!.hash}.json.gz`), "basura");
  s = await restart(s);
  await s.get(id);
  assert.equal(s.undo(id, "Tú"), true);
  assert.equal((await s.get(id)).name, "P0", "salta el paso dañado");
  assert.deepEqual((await s.historyView(id)).warnings.map((w) => w.kind), ["step-lost"]);
});

test("enlaces simbólicos: un índice o una carpeta de historial enlazados nunca se siguen", async () => {
  let s = await store();
  const id = await s.create("Seguro");
  await s.flush();
  const outside = await mkdtemp(join(tmpdir(), "jav-outside-"));
  try {
    await writeFile(join(outside, "index.json"), "{}");
    await rm(join(historyDir(id), "index.json"));
    await symlink(join(outside, "index.json"), join(historyDir(id), "index.json"));
    s = await restart(s);
    assert.equal((await s.get(id)).name, "Seguro");
    assert.deepEqual((await s.historyView(id)).warnings.map((w) => w.kind), ["history-reset"]);
    // Carpeta del documento enlazada a otra: el historial no escribe ahí, el documento sí se guarda.
    const other = await s.create("Otro");
    await s.flush();
    await rm(historyDir(other), { recursive: true });
    await symlink(outside, historyDir(other));
    await rename(s, other, "Otro 2");
    await s.flush();
    assert.equal(JSON.parse(await readFile(file(other), "utf8")).name, "Otro 2");
    assert.deepEqual((await readdir(outside)).sort(), ["index.json"], "nada escrito fuera");
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
});

test("borrar quita el historial tras drenar escrituras; init limpia historiales huérfanos", async () => {
  let s = await store();
  const id = await s.create("Borrame");
  await rename(s, id, "Borrame 2");
  await s.createVersion(id, "Hito", "Tú");
  // Guardado pendiente + versión en curso + borrado: el borrado espera a las escrituras y luego limpia.
  await rename(s, id, "Borrame 3");
  const pendingVersion = s.createVersion(id, "En vuelo", "Tú");
  await new Promise((r) => setImmediate(r));
  await s.remove(id);
  await pendingVersion.catch(() => {});
  assert.equal(await exists(file(id)), false);
  assert.equal(await exists(historyDir(id)), false);
  await s.flush();
  assert.equal(await exists(historyDir(id)), false, "un guardado tardío no lo recrea");
  // Huérfano (borrado cortado a medias): `init` lo quita y un documento nuevo con ese id no lo hereda.
  await mkdir(join(dir, HISTORY_DIR, "huerfano", "snap"), { recursive: true });
  await writeFile(join(dir, HISTORY_DIR, "huerfano", "index.json"), "{}");
  s = await restart(s);
  assert.equal(await exists(join(dir, HISTORY_DIR, "huerfano")), false);
});

test("duplicar e importar empiezan sin historial ni versiones, también tras reiniciar", async () => {
  let s = await store();
  const id = await s.create("Origen");
  await rename(s, id, "Origen 2");
  await s.createVersion(id, "Hito", "Tú");
  const copy = await s.duplicate(id);
  const imported = await s.importDocument(JSON.stringify(await s.get(id)), "Importado");
  for (const other of [copy.id, imported.id]) {
    assert.equal(s.undo(other, "Tú"), false);
    assert.deepEqual((await s.historyView(other)).versions, []);
  }
  await rename(s, copy.id, "Copia editada");
  s = await restart(s);
  assert.equal((await s.historyView(copy.id)).undo.length, 1);
  assert.equal((await s.historyView(imported.id)).undo.length, 0);
  assert.equal((await s.historyView(id)).versions.length, 1, "el origen conserva lo suyo");
  assert.equal((await s.historyView(id)).undo.length, 1);
});

test("renombrar el documento conserva historial y versiones", async () => {
  let s = await store();
  const id = await s.create("Antes");
  await s.createVersion(id, "Hito", "Tú");
  await s.rename(id, "Después", "Tú");
  s = await restart(s);
  assert.equal((await s.historyView(id)).versions[0]!.name, "Hito");
  assert.equal(s.undo(id, "Tú"), true);
  assert.equal((await s.get(id)).name, "Antes");
});

test("versiones: crear, listar, renombrar y borrar; persisten; nombres y topes manuales sin desalojar", async () => {
  let s = await store();
  s.versionLimits = { ...s.versionLimits, manual: 2 };
  const id = await s.create("Doc");
  const v1 = await s.createVersion(id, "  Primera  ", "Tú");
  assert.equal(v1.name, "Primera");
  assert.equal(v1.kind, "manual");
  await rename(s, id, "Doc 2");
  const v2 = await s.createVersion(id, "Segunda", "Tú");
  await assert.rejects(s.createVersion(id, "Tercera", "Tú"), (err: unknown) => err instanceof HistoryError && err.message === VERSION_ERRORS.manualFull);
  await assert.rejects(s.createVersion(id, "", "Tú"), HistoryError);
  await assert.rejects(s.createVersion(id, "a\nb", "Tú"), HistoryError);
  await s.renameVersion(id, v1.id, "Uno");
  s = await restart(s);
  s.versionLimits = { ...s.versionLimits, manual: 2 };
  const view = await s.historyView(id);
  assert.deepEqual(view.versions.map((v) => v.name).sort(), ["Segunda", "Uno"]);
  await assert.rejects(s.renameVersion(id, "v-000000000000", "X"), HistoryError);
  await s.deleteVersion(id, v2.id);
  assert.deepEqual((await s.historyView(id)).versions.map((v) => v.name), ["Uno"]);
  await s.createVersion(id, "Otra", "Tú");
});

test("restaurar: un solo commit deshacible, copia automática previa en disco y revisión antigua rechazada", async () => {
  let s = await store();
  const id = await s.create("Inicio");
  const v = await s.createVersion(id, "Base", "Tú");
  await rename(s, id, "Trabajo");
  const view = await s.historyView(id);
  // Revisión antigua: una edición entre medias la invalida y no se toca nada.
  await rename(s, id, "Trabajo 2");
  await assert.rejects(s.restoreVersion(id, v.id, view.revision, "Tú"), (err: unknown) => err instanceof HistoryError && err.message === VERSION_ERRORS.stale);
  assert.equal((await s.get(id)).name, "Trabajo 2");
  const fresh = await s.historyView(id);
  const r = await s.restoreVersion(id, v.id, fresh.revision, "Tú");
  assert.equal((await s.get(id)).name, "Inicio");
  assert.equal(r.backup.kind, "auto");
  assert.match(r.backup.name, /Antes de restaurar «Base»/);
  assert.notEqual(r.revision, fresh.revision);
  // La copia ya está en disco aunque el proceso cayera ahora mismo (sin flush).
  const index = JSON.parse(await readFile(join(historyDir(id), "index.json"), "utf8")) as { versions: { name: string }[] };
  assert.ok(index.versions.some((x) => x.name === r.backup.name));
  // Un deshacer vuelve a lo de antes.
  assert.equal(s.undo(id, "Tú"), true);
  assert.equal((await s.get(id)).name, "Trabajo 2");
  s.redo(id, "Tú");
  s = await restart(s);
  const after = await s.historyView(id);
  const backup = after.versions.find((x) => x.id === r.backup.id)!;
  await s.restoreVersion(id, backup.id, after.revision, "Tú");
  assert.equal((await s.get(id)).name, "Trabajo 2", "la copia automática restaura el estado previo");
});

test("restaurar falla sin tocar nada si no se puede guardar la copia previa", async () => {
  const s = await store();
  const id = await s.create("Doc");
  const v = await s.createVersion(id, "Base", "Tú");
  await rename(s, id, "Cambiado");
  s.versionLimits = { ...s.versionLimits, bytes: 1 };
  const view = await s.historyView(id);
  await assert.rejects(s.restoreVersion(id, v.id, view.revision, "Tú"), (err: unknown) => err instanceof HistoryError && err.message === VERSION_ERRORS.backupFailed);
  assert.equal((await s.get(id)).name, "Cambiado");
  assert.equal((await s.historyView(id)).revision, view.revision);
});

test("las versiones automáticas tienen tope y nunca desalojan la que se está restaurando", async () => {
  const s = await store();
  s.versionLimits = { ...s.versionLimits, auto: 2 };
  const id = await s.create("Doc");
  const base = await s.createVersion(id, "Base", "Tú");
  for (let i = 0; i < 4; i++) {
    await rename(s, id, `Paso ${i}`);
    await s.restoreVersion(id, base.id, (await s.historyView(id)).revision, "Tú");
  }
  const view = await s.historyView(id);
  assert.equal(view.versions.filter((v) => v.kind === "auto").length, 2);
  assert.ok(view.versions.some((v) => v.id === base.id), "las manuales nunca se desalojan");
  // Restaurar una automática con el cupo lleno: la propia nunca se desaloja.
  const oldestAuto = view.versions.filter((v) => v.kind === "auto").at(-1)!;
  await s.restoreVersion(id, oldestAuto.id, view.revision, "Tú");
  const after = await s.historyView(id);
  assert.ok(after.versions.some((v) => v.id === oldestAuto.id));
  assert.equal(after.versions.filter((v) => v.kind === "auto").length, 2);
});

test("commitIf sigue siendo síncrono con historial persistente cargado del disco", async () => {
  let s = await store();
  const id = await s.create("A");
  await rename(s, id, "B");
  s = await restart(s);
  const expected = await s.get(id);
  assert.equal(s.undo(id, "Tú"), true, "deshacer síncrono desde disco");
  assert.equal(await s.commitIf(id, expected, { ...expected, name: "Z" }, { agent: "Tú", summary: "z", nodeIds: [] }), false);
  const current = await s.get(id);
  assert.equal(await s.commitIf(id, current, { ...current, name: "Z" }, { agent: "Tú", summary: "z", nodeIds: [] }), true);
});

test("los archivos del historial son privados", { skip: process.platform === "win32" }, async () => {
  const s = await store();
  const id = await s.create("Privado");
  await rename(s, id, "Privado 2");
  await s.flush();
  assert.equal((await lstat(join(dir, HISTORY_DIR))).mode & 0o777, 0o700);
  assert.equal((await lstat(historyDir(id))).mode & 0o777, 0o700);
  assert.equal((await lstat(join(historyDir(id), "index.json"))).mode & 0o777, 0o600);
  for (const name of await readdir(join(historyDir(id), "snap"))) {
    assert.equal((await lstat(join(historyDir(id), "snap", name))).mode & 0o777, 0o600);
  }
  assert.deepEqual((await readdir(historyDir(id))).filter((n) => n.endsWith(".tmp")), []);
});

/** Lee una versión restaurándola (y vuelve a donde estaba). */
async function versionName(s: DocStore, id: string, versionId: string): Promise<string> {
  await s.restoreVersion(id, versionId, (await s.historyView(id)).revision, "Tú");
  const name = (await s.get(id)).name;
  s.undo(id, "Tú");
  return name;
}

/** Barrera determinista: ejecuta `hook` al entrar en `HistoryFiles.writeIndex` (`times` veces), después de la comprobación externa. */
async function withIndexBarrier<T>(id: string, hook: () => Promise<void>, run: () => Promise<T>, times = 1): Promise<T> {
  const original = HistoryFiles.prototype.writeIndex;
  let left = times;
  HistoryFiles.prototype.writeIndex = async function (this: HistoryFiles, sid, index) {
    if (sid === id && left > 0) {
      left--;
      await hook();
    }
    return original.call(this, sid, index);
  };
  try {
    return await run();
  } finally {
    HistoryFiles.prototype.writeIndex = original;
  }
}

const externalDoc = (name: string) => JSON.stringify({ ...blankDocument(name) }, null, 2) + "\n";

test("S7-R1: un cambio externo que llega mientras se escribe el índice no se pierde (versión + aviso, también tras reiniciar)", async () => {
  let s = await store();
  const id = await s.create("Base");
  await s.flush();
  const doc = await s.get(id);
  await s.commit(id, { ...doc, name: "Internal" }, { agent: "Tú", summary: "edit", nodeIds: [] });
  // Reescritura en sitio (mismo inodo), como `writeFile`.
  await withIndexBarrier(id, () => writeFile(file(id), externalDoc("EXTERNAL-UNIQUE")), () => s.flush());
  assert.equal(JSON.parse(await readFile(file(id), "utf8")).name, "Internal");
  let view = await s.historyView(id);
  assert.deepEqual(view.warnings.map((w) => w.kind), ["external"]);
  const auto = view.versions.find((v) => v.kind === "auto");
  assert.ok(auto, "el cambio externo se guarda como versión automática");
  s = await restart(s);
  view = await s.historyView(id);
  assert.equal((await s.get(id)).name, "Internal");
  assert.deepEqual(view.warnings.map((w) => w.kind), ["external"], "el aviso sobrevive al reinicio");
  assert.equal(await versionName(s, id, auto.id), "EXTERNAL-UNIQUE", "la versión sobrevive al reinicio");
  const index = JSON.parse(await readFile(join(historyDir(id), "index.json"), "utf8"));
  assert.equal(index.pending, undefined, "transacción cerrada");
  assert.equal(index.prevHead, undefined);
  assert.deepEqual((await readdir(historyDir(id))).filter((n) => n.endsWith(".hold") || n.endsWith(".tmp")), []);
});

test("S7-R1: también con un escritor que sustituye el archivo (rename atómico) durante la preparación", async () => {
  const s = await store();
  const id = await s.create("Base");
  await s.flush();
  await rename(s, id, "Internal");
  await withIndexBarrier(id, async () => {
    await writeFile(join(dir, "ext.tmp"), externalDoc("EXTERNAL-RENAME"));
    await renameFile(join(dir, "ext.tmp"), file(id));
  }, () => s.flush());
  assert.equal(JSON.parse(await readFile(file(id), "utf8")).name, "Internal");
  const auto = (await s.historyView(id)).versions.find((v) => v.kind === "auto")!;
  assert.equal(await versionName(s, id, auto.id), "EXTERNAL-RENAME");
});

test("S7-R1: un cambio en sitio en el hueco final (tras comprobar, antes del rename) se conserva desde el inodo apartado", async () => {
  let s = await store();
  const id = await s.create("Base");
  await s.flush();
  await rename(s, id, "Internal");
  let fired = false;
  filesOf(s).beforeReplace = async (path) => {
    if (fired) return;
    fired = true;
    await writeFile(path, externalDoc("EXTERNAL-WINDOW"));
  };
  await s.flush();
  filesOf(s).beforeReplace = undefined;
  assert.ok(fired);
  assert.equal(JSON.parse(await readFile(file(id), "utf8")).name, "Internal");
  s = await restart(s);
  const view = await s.historyView(id);
  assert.deepEqual(view.warnings.map((w) => w.kind), ["external"]);
  const auto = view.versions.find((v) => v.kind === "auto")!;
  assert.equal(await versionName(s, id, auto.id), "EXTERNAL-WINDOW");
  assert.deepEqual((await readdir(historyDir(id))).filter((n) => n.endsWith(".hold")), []);
});

test("S7-R1: si el archivo vuelve a cambiar tras conservarlo, no se sobrescribe (sin reintentos en bucle)", async () => {
  let s = await store();
  const id = await s.create("Base");
  await s.flush();
  await rename(s, id, "Internal");
  let n = 0;
  let publishes = 0;
  const original = HistoryFiles.prototype.publish;
  HistoryFiles.prototype.publish = function (this: HistoryFiles, ...args: Parameters<HistoryFiles["publish"]>) {
    publishes++;
    return original.apply(this, args);
  };
  try {
    await withIndexBarrier(id, () => writeFile(file(id), externalDoc(`EXT-${++n}`)), () => assert.rejects(s.flush(), /cambió fuera de Jav/), 2);
  } finally {
    HistoryFiles.prototype.publish = original;
  }
  assert.equal(publishes, 2, "un único reintento");
  assert.equal(JSON.parse(await readFile(file(id), "utf8")).name, "EXT-2", "el último cambio externo se queda en el archivo");
  // Reinicio sin volver a guardar: abre el archivo externo, con aviso; el primero quedó como versión y deshacer
  // vuelve a lo de Jav (su instantánea ya estaba en disco).
  opened = opened.filter((o) => o !== s);
  s = await store();
  assert.equal((await s.get(id)).name, "EXT-2");
  const view = await s.historyView(id);
  assert.ok(view.warnings.some((w) => w.kind === "external"));
  const auto = view.versions.find((v) => v.kind === "auto")!;
  assert.equal(s.undo(id, "Tú"), true);
  assert.equal((await s.get(id)).name, "Internal");
  s.redo(id, "Tú");
  assert.equal(await versionName(s, id, auto.id), "EXT-1", "el primero se conservó como versión");
});

test("S7-R1: una copia .hold que dejó un corte con un estado desconocido se conserva como versión al abrir", async () => {
  let s = await store();
  const id = await s.create("Base");
  await rename(s, id, "Internal");
  s = await restart(s);
  await writeFile(join(dir, "stray.jav"), externalDoc("EXTERNAL-HOLD"));
  await link(join(dir, "stray.jav"), join(historyDir(id), "0123456789ab.hold"));
  await rm(join(dir, "stray.jav"));
  // Otra copia con un estado conocido (el archivo actual): se descarta sin versión.
  await link(file(id), join(historyDir(id), "ba9876543210.hold"));
  s = await restart(s);
  assert.equal((await s.get(id)).name, "Internal");
  const view = await s.historyView(id);
  assert.deepEqual(view.warnings.map((w) => w.kind), ["external"]);
  const autos = view.versions.filter((v) => v.kind === "auto");
  assert.equal(autos.length, 1);
  assert.equal(await versionName(s, id, autos[0]!.id), "EXTERNAL-HOLD");
  assert.deepEqual((await readdir(historyDir(id))).filter((n) => n.endsWith(".hold")), []);
});

test("S7-R2: restaurar desde fuera los bytes anteriores tras un guardado completo es un cambio externo, no un corte", async () => {
  let s = await store();
  const id = await s.create("Base");
  await s.flush();
  const original = await readFile(file(id), "utf8");
  await rename(s, id, "Internal");
  await s.flush();
  const index = JSON.parse(await readFile(join(historyDir(id), "index.json"), "utf8"));
  assert.equal(index.pending, undefined, "guardado completo = transacción cerrada");
  assert.equal(index.prevHead, undefined);
  opened = opened.filter((o) => o !== s);
  await writeFile(file(id), original);
  s = await store();
  assert.equal((await s.get(id)).name, "Base", "se abre lo restaurado desde fuera");
  assert.deepEqual((await s.historyView(id)).warnings.map((w) => w.kind), ["external"]);
  assert.equal(s.undo(id, "Tú"), true, "deshacer vuelve a lo que tenía Jav");
  assert.equal((await s.get(id)).name, "Internal");
  s.redo(id, "Tú");
  await s.flush();
  assert.equal(JSON.parse(await readFile(file(id), "utf8")).name, "Base");
});

test("S7-R2: un índice de formato anterior (prevHead sin pending) no se toma por un corte", async () => {
  let s = await store();
  const id = await s.create("Base");
  await s.flush();
  const original = await readFile(file(id), "utf8");
  await rename(s, id, "Internal");
  await s.flush();
  opened = opened.filter((o) => o !== s);
  const indexFile = join(historyDir(id), "index.json");
  const legacy = { ...JSON.parse(await readFile(indexFile, "utf8")), prevHead: sha256(original) };
  await writeFile(indexFile, JSON.stringify(legacy));
  await writeFile(file(id), original);
  s = await store();
  assert.equal((await s.get(id)).name, "Base");
  assert.deepEqual((await s.historyView(id)).warnings.map((w) => w.kind), ["external"]);
  assert.equal(s.undo(id, "Tú"), true);
  assert.equal((await s.get(id)).name, "Internal");
});
