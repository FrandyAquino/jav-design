import assert from "node:assert/strict";
import { mkdtemp, readdir, rename, rm, symlink, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { createBranchesRpc, defaultBranchesDir } from "../../../src/server/api/branchesRpc.ts";
import { createDocLocks } from "../../../src/server/api/docLocks.ts";
import { createDocumentRpc } from "../../../src/server/api/documentRpc.ts";
import { BranchStore, type MergeIntent } from "../../../src/server/branches/store.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { BRANCH_LIMITS } from "../../../src/core/branches/types.ts";
import { cloneDocumentData } from "../../../src/core/model/clone.ts";

const FULL = /Ya hay 50 ramas guardadas/;
let dir = "", trashDir = "", original = "";
let store: DocStore;
let branches: BranchStore;
let rpc: ReturnType<typeof createBranchesRpc>;
let documents: ReturnType<typeof createDocumentRpc>;

/** Los mismos servicios que monta `main.ts`: la gestión de documentos y las ramas comparten candados. */
function connect() {
  const exclusive = createDocLocks();
  branches = new BranchStore({ dir: defaultBranchesDir(dir) });
  rpc = createBranchesRpc({ store, branches, exclusive });
  documents = createDocumentRpc({
    store, exclusive,
    nativeFiles: { available: () => true, reveal: async () => {}, trash: (id) => rename(fileOf(id), join(trashDir, `${id}.jav`)) },
  });
}
const fileOf = (id: string) => join(dir, `${id}.jav`);
const saved = async () => (await readdir(defaultBranchesDir(dir))).length;
const listed = async (id = original) => (await rpc.list({ id })).branches;
const branch = async (name: string, id = original) => (await rpc.create({ id, name })).branch;
const removeDocument = async (id: string) => documents.remove({ id, name: (await store.get(id)).name });
/** Llena las plazas que queden con registros cuyo documento de rama nunca llegó a existir en esta carpeta. */
async function fillWithOrphans() {
  const base = cloneDocumentData(await store.get(original));
  for (let n = await saved(); n < BRANCH_LIMITS.count; n++) {
    await branches.create({ sourceId: original, branchId: `borrada-${n}`, name: `Borrada ${n}`, base });
  }
}
/** Deja la rama con una fusión sin confirmar. Con `applied`, el original coincide con el resultado registrado. */
async function leavePending(applied: boolean) {
  const b = await branch("Pendiente");
  const doc = cloneDocumentData(await store.get(b.branchId));
  doc.pages[0]!.children = [{ id: "a", type: "rect", x: 1, width: 10, height: 10 }];
  await store.commit(b.branchId, doc, { agent: "Tú", summary: "cambio", nodeIds: [] });
  const { review } = await rpc.review({ id: original, branchId: b.id });
  const mark = branches.markMerged.bind(branches);
  branches.markMerged = async () => { throw new Error("disco"); };
  try { await rpc.merge({ id: original, branchId: b.id, reviewToken: review.token }); }
  finally { branches.markMerged = mark; }
  if (!applied) {
    const later = cloneDocumentData(await store.get(original));
    later.pages[0]!.children[0]!.y = 99;
    await store.commit(original, later, { agent: "Tú", summary: "después", nodeIds: [] });
  }
  const intent = (await branches.get(b.id))!.pendingMerge as MergeIntent;
  assert.ok(intent);
  return { ...b, intent };
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-branch-orphans-"));
  trashDir = await mkdtemp(join(tmpdir(), "jav-branch-trash-"));
  store = new DocStore(dir);
  await store.init();
  original = await store.create("Original");
  connect();
  await branches.init();
});
afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
  await rm(trashDir, { recursive: true, force: true });
});

test("borrar los documentos de 50 ramas libera sus plazas y el listado deja de ofrecerlas", async () => {
  for (let n = 0; n < BRANCH_LIMITS.count; n++) await removeDocument((await branch(`Rama ${n}`)).branchId);
  assert.deepEqual(await listed(), []);
  const next = await branch("Nueva");
  assert.deepEqual((await listed()).map((b) => b.id), [next.id]);
  assert.equal(await saved(), 1);
});

test("con 50 registros obsoletos de antes de reiniciar se crea otra rama y se conservan las vigentes", async () => {
  const kept = await branch("Vigente");
  const other = await store.create("Otro original");
  const foreign = await branch("De otro proyecto", other);
  const before = await branches.get(kept.id);
  await fillWithOrphans();
  await store.flush();
  store = new DocStore(dir);
  await store.init();
  connect();
  const next = await branch("Nueva");
  assert.deepEqual((await listed()).map((b) => b.id).sort(), [kept.id, next.id].sort());
  assert.deepEqual((await listed(other)).map((b) => b.id), [foreign.id]);
  assert.deepEqual(await branches.get(kept.id), before);
  assert.equal(await saved(), 3);
});

test("con 50 ramas vigentes el límite sigue en pie", async () => {
  for (let n = 0; n < BRANCH_LIMITS.count; n++) await branch(`Rama ${n}`);
  await assert.rejects(branch("Una más"), FULL);
  assert.equal((await listed()).length, BRANCH_LIMITS.count);
});

test("la Papelera, un archivo retirado del disco y un original borrado también dejan huérfano el registro", async () => {
  const trashed = await branch("A la papelera");
  const vanished = await branch("Retirada del disco");
  const source = await store.create("Original borrado");
  const alone = await branch("Sin original", source);
  await store.flush();
  await documents.trash({ id: trashed.branchId, name: "A la papelera" });
  await unlink(fileOf(vanished.branchId));
  await removeDocument(source);
  assert.deepEqual(await listed(), []);
  assert.deepEqual(await listed(alone.branchId), []);
  await fillWithOrphans();
  const next = await branch("Nueva");
  assert.deepEqual((await listed()).map((b) => b.id), [next.id]);
  assert.equal((await store.get(alone.branchId)).name, "Sin original");
});

test("consultar el listado no descarta la base: recuperar el archivo devuelve la rama", async () => {
  const b = await branch("Recuperable");
  await store.flush();
  await documents.trash({ id: b.branchId, name: b.name });
  assert.deepEqual(await listed(), []);
  await rename(join(trashDir, `${b.branchId}.jav`), fileOf(b.branchId));
  assert.deepEqual((await listed()).map((x) => x.id), [b.id]);
  assert.equal((await rpc.review({ id: original, branchId: b.id })).review.conflicts.length, 0);
});

test("una rama nueva no hereda el registro de otra borrada con el mismo nombre", async () => {
  const old = await branch("Alternativa");
  await removeDocument(old.branchId);
  await store.flush();
  store = new DocStore(dir);
  await store.init();
  connect();
  const next = await branch("Alternativa");
  assert.equal(next.branchId, old.branchId);
  assert.deepEqual((await listed()).map((b) => b.id), [next.id]);
});

test("una fusión pendiente sin resolver sobrevive al borrado de su rama y no rompe el listado", async () => {
  const pending = await leavePending(false);
  await removeDocument(pending.branchId);
  await fillWithOrphans();
  assert.deepEqual((await listed()).map((b) => [b.id, b.pending]), [[pending.id, true]]);
  const next = await branch("Nueva");
  assert.deepEqual((await branches.get(pending.id))!.pendingMerge, pending.intent);
  assert.deepEqual((await listed()).map((b) => b.id).sort(), [pending.id, next.id].sort());
});

test("una fusión pendiente conserva su intención aunque falte el original", async () => {
  const pending = await leavePending(true);
  await removeDocument(original);
  const other = await store.create("Otro original");
  assert.deepEqual((await listed(pending.branchId)).map((b) => [b.id, b.pending]), [[pending.id, true]]);
  await branch("Nueva", other);
  assert.deepEqual((await branches.get(pending.id))!.pendingMerge, pending.intent);
});

test("una fusión pendiente que se confirma aplicada libera la plaza de su rama borrada", async () => {
  const pending = await leavePending(true);
  await removeDocument(pending.branchId);
  const undo = (await store.historyView(original)).undo.length;
  await branch("Nueva");
  assert.equal(await branches.get(pending.id), null);
  assert.equal((await store.historyView(original)).undo.length, undo);
});

test("un borrado fallido, un archivo ilegible o una edición por guardar no cuentan como borrados", async () => {
  const failed = await branch("Borrado fallido");
  const linked = await branch("Enlace");
  const editing = await branch("Editándose");
  await store.flush();
  const move = store.trash.bind(store);
  store.trash = async () => { throw new Error("disco"); };
  try { await assert.rejects(documents.trash({ id: failed.branchId, name: failed.name })); }
  finally { store.trash = move; }
  // Existe algo con ese nombre, pero no es un documento legible: ni se ofrece ni se da por borrado.
  await rename(fileOf(linked.branchId), join(trashDir, "destino.jav"));
  await symlink(join(trashDir, "destino.jav"), fileOf(linked.branchId));
  const doc = cloneDocumentData(await store.get(editing.branchId));
  doc.pages[0]!.name = "Editada";
  await store.commit(editing.branchId, doc, { agent: "Tú", summary: "cambio", nodeIds: [] });
  await unlink(fileOf(editing.branchId));
  const next = await branch("Nueva");
  for (const b of [failed, linked, editing]) assert.ok(await branches.get(b.id), b.name);
  await store.flush();
  assert.deepEqual((await listed()).map((b) => b.id).sort(), [failed.id, editing.id, next.id].sort());
});

test("si el registro no se puede quitar, la plaza no se da por libre", async () => {
  await fillWithOrphans();
  const removeRecord = branches.remove.bind(branches);
  branches.remove = async () => { throw new Error("disco"); };
  try { await assert.rejects(branch("Nueva"), FULL); }
  finally { branches.remove = removeRecord; }
  assert.equal(await saved(), BRANCH_LIMITS.count);
  assert.equal(await store.fileInfo("nueva"), null);
  await branch("Nueva");
  assert.equal(await saved(), 1);
});
