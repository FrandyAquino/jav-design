import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { HISTORY_DIR, HistoryFiles } from "../../../src/server/storage/historyFiles.ts";

/**
 * Sprint 7 · historial de una sesión del IDE: el `.jav` vive en una carpeta temporal nueva en cada apertura (copia del
 * archivo del usuario) y el historial en una carpeta duradera aparte (`historyParent`, `hostCopy`). Solo temporales.
 */

const ID = "documento";
let root = "";
let durable = "";
let opened: DocStore[] = [];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "jav-ide-history-"));
  durable = join(root, "durable");
});

afterEach(async () => {
  for (const s of opened) await s.flush().catch(() => {});
  opened = [];
  await rm(root, { recursive: true, force: true });
});

const canonical = (name: string) => JSON.stringify(blankDocument(name), null, 2) + "\n";
const exists = (path: string) => lstat(path).then(() => true, () => false);

/** Abre una «sesión»: carpeta temporal nueva con la copia de `source`, historial en `durable`. */
async function session(source: string, historyParent = durable): Promise<{ s: DocStore; docs: string }> {
  const docs = await mkdtemp(join(root, "session-"));
  // La crea la extensión (`claimHistory`): privada y ya existente.
  await mkdir(historyParent, { recursive: true, mode: 0o700 });
  await writeFile(join(docs, `${ID}.jav`), source, { mode: 0o600 });
  const s = new DocStore(docs, { historyParent, hostCopy: true });
  opened.push(s);
  await s.init();
  return { s, docs };
}

/** Cierra como el servidor al salir (flush) y borra la carpeta temporal, como `Session.dispose`. */
async function close(w: { s: DocStore; docs: string }): Promise<string> {
  await w.s.flush();
  opened = opened.filter((o) => o !== w.s);
  const text = await readFile(join(w.docs, `${ID}.jav`), "utf8");
  await rm(w.docs, { recursive: true, force: true });
  return text;
}

async function rename(s: DocStore, name: string) {
  const doc = await s.get(ID);
  await s.commit(ID, { ...doc, name }, { agent: "Tú", summary: `Nombre ${name}`, nodeIds: [] });
}

test("versiones y deshacer/rehacer sobreviven a cerrar la sesión y borrar su carpeta temporal", async () => {
  let w = await session(canonical("Base"));
  await rename(w.s, "Uno");
  const v = await w.s.createVersion(ID, "Hito", "Tú");
  await rename(w.s, "Dos");
  assert.equal(w.s.undo(ID, "Tú"), true);
  assert.equal((await w.s.get(ID)).name, "Uno");
  assert.ok(!(await exists(join(w.docs, HISTORY_DIR))), "nada del historial en la carpeta de documentos de la sesión");
  assert.deepEqual((await w.s.list()).map((d) => d.id), [ID]);
  const saved = await close(w);

  w = await session(saved);
  assert.equal((await w.s.get(ID)).name, "Uno");
  const view = await w.s.historyView(ID);
  assert.deepEqual(view.versions.map((x) => x.name), ["Hito"]);
  assert.deepEqual(view.warnings, []);
  assert.equal(w.s.redo(ID, "Tú"), true);
  assert.equal((await w.s.get(ID)).name, "Dos");
  assert.equal(w.s.undo(ID, "Tú"), true);
  assert.equal(w.s.undo(ID, "Tú"), true);
  assert.equal((await w.s.get(ID)).name, "Base");
  // Restaurar la versión: un commit deshacible.
  await w.s.restoreVersion(ID, v.id, w.s.headRevision(ID), "Tú");
  assert.equal((await w.s.get(ID)).name, "Uno");
  assert.equal(w.s.undo(ID, "Tú"), true);
  assert.equal((await w.s.get(ID)).name, "Base");
});

test("archivo del usuario cambiado fuera con la sesión cerrada: se abre tal cual y deshacer vuelve a lo de Jav", async () => {
  let w = await session(canonical("Base"));
  await rename(w.s, "Jav");
  await w.s.createVersion(ID, "Hito", "Tú");
  await close(w);
  w = await session(canonical("Fuera"));
  assert.equal((await w.s.get(ID)).name, "Fuera");
  const view = await w.s.historyView(ID);
  assert.deepEqual(view.warnings.map((x) => x.kind), ["external"]);
  assert.deepEqual(view.versions.map((x) => x.name), ["Hito"]);
  assert.equal(w.s.undo(ID, "Tú"), true);
  assert.equal((await w.s.get(ID)).name, "Jav");
});

test("copia del host igual a `prevHead` de un índice pendiente: es lo que tiene el usuario, no un corte", async () => {
  let w = await session(canonical("Uno"));
  await w.s.flush();
  await rename(w.s, "Dos");
  (w.s as unknown as { history: HistoryFiles }).history.beforeReplace = () => {
    throw new Error("corte simulado");
  };
  await assert.rejects(w.s.flush(), /corte simulado/);
  opened = opened.filter((o) => o !== w.s);
  const index = JSON.parse(await readFile(join(durable, HISTORY_DIR, ID, "index.json"), "utf8"));
  assert.equal(index.pending, true);
  // El IDE vuelve a abrir el archivo del usuario («Uno»): no se sustituye por el «Dos» sin guardar.
  w = await session(canonical("Uno"));
  assert.equal((await w.s.get(ID)).name, "Uno");
  assert.deepEqual((await w.s.historyView(ID)).warnings.map((x) => x.kind), ["external"]);
  assert.equal(w.s.undo(ID, "Tú"), true);
  assert.equal((await w.s.get(ID)).name, "Dos", "lo de Jav sigue a un deshacer");
});

test("mismo documento con otros bytes (formato, finales de línea) no es un cambio externo", async () => {
  let w = await session(canonical("Base"));
  await rename(w.s, "Uno");
  const head = await w.s.get(ID);
  await close(w);
  w = await session(JSON.stringify(head) + "\r\n");
  assert.equal((await w.s.get(ID)).name, "Uno");
  assert.deepEqual((await w.s.historyView(ID)).warnings, []);
  assert.equal(w.s.undo(ID, "Tú"), true);
  assert.equal((await w.s.get(ID)).name, "Base");
});

test("copia del host dañada: no se abre (ni se recupera en silencio otra versión)", async () => {
  const w = await session(canonical("Base"));
  await rename(w.s, "Uno");
  await close(w);
  // `init` no lanza (como siempre); el puente del IDE lo nota al pedir la instantánea y no abre la pestaña.
  const broken = await session("{ roto");
  await assert.rejects(broken.s.get(ID));
  assert.ok(!(await exists(join(durable, HISTORY_DIR, ID, "damaged"))), "no se aparta como dañado ni se sustituye");
});

test("dos documentos distintos tienen historiales aislados", async () => {
  const other = join(root, "durable-b");
  let a = await session(canonical("A0"));
  await rename(a.s, "A1");
  await a.s.createVersion(ID, "Solo A", "Tú");
  const savedA = await close(a);
  const b = await session(canonical("B0"), other);
  assert.deepEqual((await b.s.historyView(ID)).versions, []);
  assert.equal(b.s.undo(ID, "Tú"), false);
  await close(b);
  a = await session(savedA);
  assert.deepEqual((await a.s.historyView(ID)).versions.map((x) => x.name), ["Solo A"]);
});

test("permisos privados del historial duradero (0700/0600)", async () => {
  const w = await session(canonical("Base"));
  await rename(w.s, "Uno");
  await w.s.createVersion(ID, "Hito", "Tú");
  await close(w);
  const base = join(durable, HISTORY_DIR, ID);
  assert.equal((await lstat(join(durable, HISTORY_DIR))).mode & 0o777, 0o700);
  assert.equal((await lstat(base)).mode & 0o777, 0o700);
  assert.equal((await lstat(join(base, "index.json"))).mode & 0o777, 0o600);
  for (const n of await readdir(join(base, "snap"))) assert.equal((await lstat(join(base, "snap", n))).mode & 0o777, 0o600);
});

test("sin opciones, DocStore sigue guardando el historial junto a los documentos", async () => {
  const docs = await mkdtemp(join(root, "plain-"));
  const s = new DocStore(docs);
  opened.push(s);
  await s.init();
  const id = await s.create("X");
  await s.flush();
  assert.ok(await exists(join(docs, HISTORY_DIR, id, "index.json")));
});
