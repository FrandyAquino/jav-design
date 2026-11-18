import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { VERSION_ERRORS } from "../../../src/core/model/history.ts";
import { VERSION_SNAPSHOT_TOO_LARGE } from "../../../src/core/model/versionCompare.ts";
import { createDocLocks } from "../../../src/server/api/docLocks.ts";
import { DOCUMENT_ERRORS, documentBusyReason } from "../../../src/server/api/documentRpc.ts";
import { createVersionsRpc, handleVersionRequest } from "../../../src/server/api/versionsRpc.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

// Sprint 7 · versiones por el WS del editor: candado, guardia de «en uso», revisión y errores saneados.

let dir = "";
let s: DocStore;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-versions-rpc-"));
  s = new DocStore(dir);
  await s.init();
});

afterEach(async () => {
  await s.flush();
  await rm(dir, { recursive: true, force: true });
});

async function edit(id: string, name: string) {
  const doc = await s.get(id);
  await s.commit(id, { ...doc, name }, { agent: "Tú", summary: name, nodeIds: [] });
}

test("crear, renombrar, borrar y restaurar por el RPC, firmado «Tú» y con la vista actualizada", async () => {
  const rpc = createVersionsRpc({ store: s, exclusive: createDocLocks() });
  const id = await s.create("Doc");
  const created = await rpc.create({ id, name: "Hito" });
  assert.equal(created.version?.agent, "Tú");
  assert.equal(created.view.versions.length, 1);
  await edit(id, "Doc 2");
  const renamed = await rpc.rename({ id, versionId: created.version!.id, name: "Hito 1" });
  assert.equal(renamed.view.versions[0]!.name, "Hito 1");
  const view = (await rpc.view({ id })).view;
  const restored = await rpc.restore({ id, versionId: created.version!.id, revision: view.revision });
  assert.equal(restored.version?.kind, "auto");
  assert.equal((await s.get(id)).name, "Doc");
  assert.equal(restored.view.undo[0]!.summary, "Restaurar versión «Hito 1»");
  assert.equal(restored.view.undo[0]!.agent, "Tú");
  const removed = await rpc.remove({ id, versionId: created.version!.id });
  assert.equal(removed.view.versions.some((v) => v.id === created.version!.id), false);
});

test("restaurar con trabajo en curso (guardia de borrar documentos) se rechaza sin tocar nada", async () => {
  const id = await s.create("Ocupado");
  let busy: string | null = null;
  const rpc = createVersionsRpc({ store: s, exclusive: createDocLocks(), inUse: () => busy });
  const v = (await rpc.create({ id, name: "Base" })).version!;
  await edit(id, "Cambiado");
  busy = documentBusyReason({ id, active: id, threads: [], isBusy: () => false, assetDocs: [id], webBusy: false });
  assert.equal(busy, DOCUMENT_ERRORS.assetsBusy);
  const view = (await rpc.view({ id })).view;
  await assert.rejects(rpc.restore({ id, versionId: v.id, revision: view.revision }), { message: VERSION_ERRORS.busy });
  assert.equal((await s.get(id)).name, "Cambiado");
  assert.equal((await rpc.view({ id })).view.versions.length, 1, "ni siquiera la copia automática");
  // Crear versiones sí se puede con trabajo en curso (no cambia el documento).
  await rpc.create({ id, name: "Mientras" });
});

test("restaurar con una revisión antigua o sin revisión se rechaza", async () => {
  const rpc = createVersionsRpc({ store: s, exclusive: createDocLocks() });
  const id = await s.create("Doc");
  const v = (await rpc.create({ id, name: "Base" })).version!;
  const old = (await rpc.view({ id })).view.revision;
  await edit(id, "Después");
  await assert.rejects(rpc.restore({ id, versionId: v.id, revision: old }), { message: VERSION_ERRORS.stale });
  await assert.rejects(rpc.restore({ id, versionId: v.id, revision: 7 }), { message: VERSION_ERRORS.stale });
  assert.equal((await s.get(id)).name, "Después");
});

test("restaurar espera al candado del documento: un lote en curso termina antes", async () => {
  const exclusive = createDocLocks();
  const rpc = createVersionsRpc({ store: s, exclusive });
  const id = await s.create("Doc");
  const v = (await rpc.create({ id, name: "Base" })).version!;
  const revision = (await rpc.view({ id })).view.revision;
  let release!: () => void;
  const batch = exclusive(id, () => new Promise<void>((r) => { release = r; }));
  const restoring = rpc.restore({ id, versionId: v.id, revision });
  await new Promise((r) => setTimeout(r, 20));
  // El lote edita dentro del candado: la petición, ya antigua, se rechaza al entrar.
  await edit(id, "Lote");
  release();
  await batch;
  await assert.rejects(restoring, { message: VERSION_ERRORS.stale });
  assert.equal((await s.get(id)).name, "Lote");
});

test("ids y documentos inválidos o inexistentes: errores para la persona, sin rutas", async () => {
  const rpc = createVersionsRpc({ store: s, exclusive: createDocLocks() });
  await assert.rejects(rpc.view({ id: "../etc" }), { message: VERSION_ERRORS.docMissing });
  await assert.rejects(rpc.view({ id: "no-existe" }), { message: VERSION_ERRORS.docMissing });
  const id = await s.create("Doc");
  await assert.rejects(rpc.rename({ id, versionId: "../../x", name: "a" }), { message: VERSION_ERRORS.missing });
  await assert.rejects(rpc.remove({ id, versionId: "v-000000000000" }), { message: VERSION_ERRORS.missing });
});

test("handleVersionRequest: despacha campo a campo, nunca lanza y sanea errores inesperados", async () => {
  const rpc = createVersionsRpc({ store: s, exclusive: createDocLocks() });
  const id = await s.create("Doc");
  const ok = await handleVersionRequest(rpc, { action: "create", id, name: "Hito", agent: "Otro", docId: "x" });
  assert.equal(ok.ok, true);
  assert.equal((ok.version as { agent: string }).agent, "Tú", "la firma del cliente se ignora");
  assert.deepEqual(await handleVersionRequest(rpc, { action: "borrar-todo", id }), { ok: false, error: VERSION_ERRORS.list });
  const broken = createVersionsRpc({
    store: { ...s, fileInfo: async () => ({ regular: true, size: 1 }), historyView: async () => { throw new Error("/ruta/secreta"); } } as never,
    exclusive: createDocLocks(),
  });
  assert.deepEqual(await handleVersionRequest(broken, { action: "view", id }), { ok: false, action: "view", error: VERSION_ERRORS.list });
});

test("snapshot privado lee versiones y actual sin restaurar ni modificar historial", async () => {
  const rpc = createVersionsRpc({ store: s, exclusive: createDocLocks() });
  const id = await s.create("Antes", "blank");
  const created = await rpc.create({ id, name: "Antes del encargo" });
  await edit(id, "Después");
  const history = await s.historyView(id);
  const before = await handleVersionRequest(rpc, { action: "snapshot", id, versionId: created.version!.id });
  const current = await handleVersionRequest(rpc, { action: "snapshot", id });
  assert.equal(before.ok, true);
  assert.equal((before.snapshot as { doc: { name: string } }).doc.name, "Antes");
  assert.equal((current.snapshot as { doc: { name: string } }).doc.name, "Después");
  assert.deepEqual(await s.historyView(id), history);
  assert.equal((await s.get(id)).name, "Después");
  assert.equal((await handleVersionRequest(rpc, { action: "snapshot", id, versionId: "../../secret" })).ok, false);
  assert.equal((await handleVersionRequest(rpc, { action: "snapshot", id, versionId: "v-000000000000" })).ok, false);
});

test("snapshot limita versiones grandes tanto actuales como comprimidas sin modificar el documento", async () => {
  const rpc = createVersionsRpc({ store: s, exclusive: createDocLocks() });
  const id = await s.create("Grande", "blank");
  const doc = structuredClone(await s.get(id));
  doc.pages[0].children = Array.from({ length: 270 }, (_, i) => ({ id: `t${i}`, type: "text", text: "x".repeat(50_000) }));
  await s.commit(id, doc, { agent: "Tú", summary: "Documento grande", nodeIds: [] });
  const version = await rpc.create({ id, name: "Grande" });
  for (const versionId of [undefined, version.version!.id]) {
    const result = await handleVersionRequest(rpc, { action: "snapshot", id, versionId });
    assert.equal(result.ok, false);
    assert.equal(result.error, VERSION_SNAPSHOT_TOO_LARGE);
    assert.equal(Object.hasOwn(result, "snapshot"), false);
  }
  assert.equal((await s.get(id)).pages[0].children.length, 270);
});
