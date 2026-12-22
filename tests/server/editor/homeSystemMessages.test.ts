import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { EventEmitter } from "node:events";
import { writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { WebSocket } from "ws";
import type { HomeSystemReply, HomeSystemRequest } from "../../../src/core/library/homeSystem.ts";
import { libraryUnits } from "../../../src/core/library/shared.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { createDocLocks } from "../../../src/server/api/docLocks.ts";
import { createHomeSystemMessages } from "../../../src/server/editor/homeSystemMessages.ts";
import { createEditorMessageHandler } from "../../../src/server/editor/messages.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { LibraryIndex } from "../../../src/server/storage/libraries.ts";

type Sent = { type: string; ref: string } & ({ ok: true; result: HomeSystemReply } | { ok: false; error: string });

class EditorSocket extends EventEmitter {
  readyState = 1;
  sent: Sent[] = [];
  ws = this as unknown as WebSocket;
  send(body: string) { this.sent.push(JSON.parse(body) as Sent); }
  close() { this.readyState = 3; this.emit("close"); }
}

function fixture(name = "Original", missing?: string): JavDocument {
  const doc = blankDocument(name);
  const children: JavNode[] = missing ? [{ id: "missing-instance", type: "instance", ref: missing }] : [];
  doc.pages[0].children = [{ id: "button", type: "frame", reusable: true, width: 120, height: 40, children }];
  return doc;
}

async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "jav-home-system-"));
  const store = new DocStore(dir);
  t.after(async () => {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  });
  assert.equal((await stat(dir)).mode & 0o077, 0);
  await store.init();
  const active = await store.create("Activo");
  await store.activate(active);
  const libraries = new LibraryIndex(store);
  const homeSystems = createHomeSystemMessages({
    store, libraries, exclusive: createDocLocks(), inUse: () => null,
    randomId: (alphabet, length) => Array.from({ length }, () => alphabet[randomInt(alphabet.length)]).join(""),
  });
  type Deps = Parameters<typeof createEditorMessageHandler>[0];
  const handler = createEditorMessageHandler({
    store, homeSystems, hub: {} as Deps["hub"], launcher: {} as Deps["launcher"], agents: {} as Deps["agents"], rpc: {},
  });
  const owner = new EditorSocket();
  const stranger = new EditorSocket();
  t.after(() => { owner.close(); stranger.close(); });
  let seq = 0;
  async function send(request: HomeSystemRequest, socket = owner, ref = `r${++seq}`) {
    await handler(socket.ws, { type: "home-system:request", ref, request });
    const response = socket.sent.pop()!;
    assert.equal(response.ref, ref);
    assert.equal(response.type, "home-system:result");
    return response;
  }
  return { dir, store, libraries, owner, stranger, active, send };
}

function get<K extends HomeSystemReply["kind"]>(reply: Sent, kind: K): Extract<HomeSystemReply, { kind: K }> {
  assert.ok(reply.ok, JSON.stringify(reply));
  assert.equal(reply.result.kind, kind);
  return reply.result as Extract<HomeSystemReply, { kind: K }>;
}
function rejected(reply: Sent, pattern: RegExp) {
  assert.equal(reply.ok, false, JSON.stringify(reply));
  assert.match(reply.error, pattern);
}

test("prepara un archivo local roto sin reparar ni activar, confirma una vez y solo su socket puede deshacer", async t => {
  const { dir, store, libraries, stranger, active, send } = await harness(t);
  const source = fixture("Origen", "extra");
  source.library = { id: "lib-existing01", name: "Origen", publishedAt: new Date().toISOString() };
  const file = join(dir, "source.jav");
  const json = JSON.stringify(source);
  await writeFile(file, json, { mode: 0o600 });
  const originalIds = (await store.list()).map(doc => doc.id);
  const preview = get(await send({ action: "prepare", source: { docId: "source" } }), "preview");
  const input = { action: "import" as const, token: preview.token, groups: preview.groups.map(g => g.id), name: "Publicada" };
  rejected(await send(input, stranger), /caducó/);
  const missing = get(await send(input), "missing");
  assert.deepEqual(missing.missing, ["extra"]);
  assert.deepEqual((await store.list()).map(doc => doc.id), originalIds);

  const dependency = fixture();
  dependency.pages[0].children = [{ id: "extra", type: "frame", reusable: true }];
  const resolved = { ...input, resolution: "file" as const, dependencyJson: JSON.stringify(dependency) };
  const added = get(await send(resolved), "imported");
  assert.equal(added.units, 2);
  assert.equal(added.linked, 1);
  assert.deepEqual(get(await send(resolved), "imported"), added);
  const imported = await store.get(added.docId);
  assert.equal(locate(imported, "missing-instance")?.node.ref, "extra");
  assert.notEqual(imported.library?.id, source.library.id);
  assert.equal((await libraries.list()).filter(lib => lib.docId === added.docId).length, 1);
  assert.equal(await readFile(file, "utf8"), json);
  assert.equal(store.active, active);
  rejected(await send({ action: "undo", token: added.undoToken }, stranger), /esta ventana/);
  await store.activate(added.docId);
  rejected(await send({ action: "undo", token: added.undoToken }), /Cierra/);
  await store.activate(active);
  get(await send({ action: "undo", token: added.undoToken }), "undone");
  get(await send({ action: "undo", token: added.undoToken }), "undone");
  assert.equal(await store.fileInfo(added.docId), null);
  assert.equal(await readFile(file, "utf8"), json);
  assert.equal(store.active, active);
});

test("Usar vincula todas las unidades de Arc en un proyecto sin activarlo y el vínculo impide Deshacer", async t => {
  const { store, active, send } = await harness(t);
  const preview = get(await send({ action: "prepare", source: { kitId: "arc" } }), "preview");
  assert.equal(preview.groups.length, 9);
  const imported = get(await send({ action: "import", token: preview.token, name: "Arc local", groups: preview.groups.map(g => g.id) }), "imported");
  const source = await store.get(imported.docId);
  assert.equal(imported.units, 398);
  const use = { action: "use" as const, docId: imported.docId, name: "Proyecto conectado" };
  const created = get(await send(use, undefined, "use-1"), "created");
  assert.deepEqual(get(await send(use, undefined, "use-1"), "created"), created);
  const project = await store.get(created.docId);
  const link = project.libraries?.[0];
  assert.equal(link?.docId, imported.docId);
  assert.equal(link?.id, source.library?.id);
  const copies = project.pages.find(page => page.id === link?.page)?.children ?? [];
  assert.equal(copies.length, libraryUnits(source).length);
  assert.ok(copies.every(node => node.libraryRef?.lib === link?.id && node.locked));
  assert.equal(store.active, active);
  rejected(await send({ action: "undo", token: imported.undoToken }), /usa este sistema/);
  assert.ok(await store.fileInfo(created.docId));
  assert.ok(await store.fileInfo(imported.docId));
});

test("una edición normal o externa impide Deshacer y los tokens se descartan al desconectar", async t => {
  const { store, dir, owner, stranger, active, send } = await harness(t);
  const source = { json: JSON.stringify(fixture()) };
  const prepare = () => send({ action: "prepare", source });
  const one = get(await prepare(), "preview");
  const importWith = (preview: typeof one, name: string) => ({
    action: "import" as const, token: preview.token, name, groups: preview.groups.map(g => g.id),
  });
  const edited = get(await send(importWith(one, "Editada")), "imported");
  await store.rename(edited.docId, "Renombrada", "Tú");
  rejected(await send({ action: "undo", token: edited.undoToken }), /editó/);

  const two = get(await prepare(), "preview");
  const external = get(await send(importWith(two, "Externa")), "imported");
  const path = join(dir, `${external.docId}.jav`);
  await writeFile(path, JSON.stringify({ ...await store.get(external.docId), name: "Otra edición" }));
  rejected(await send({ action: "undo", token: external.undoToken }), /cambió/);
  assert.match(await readFile(path, "utf8"), /Otra edición/);

  const three = get(await prepare(), "preview");
  owner.close();
  rejected(await send(importWith(three, "No existe"), stranger), /caducó/);
  assert.equal(store.active, active);
  assert.equal(await store.fileInfo("no-existe"), null);
});

test("rechaza rutas, enlaces, confirmaciones inválidas y proyectos que heredarían instancias rotas", async t => {
  const { store, dir, active, send } = await harness(t);
  const file = join(dir, "direct.jav");
  await writeFile(file, JSON.stringify(fixture()), { mode: 0o600 });
  await symlink(file, join(dir, "alias.jav"));
  rejected(await send({ action: "prepare", source: { docId: "../direct" } }), /solicitud/);
  rejected(await send({ action: "prepare", source: { docId: "alias" } }), /disponible/);
  const source = fixture("Publicado roto", "ausente");
  source.library = { id: "lib-broken0001", name: "Roto", publishedAt: new Date().toISOString() };
  await writeFile(join(dir, "published.jav"), JSON.stringify(source), { mode: 0o600 });
  rejected(await send({ action: "use", docId: "published", name: "No creado" }), /ausente/);
  assert.equal(await store.fileInfo("no-creado"), null);
  const preview = get(await send({ action: "prepare", source: { docId: "published" } }), "preview");
  rejected(await send({ action: "import", token: preview.token, name: "No creado", groups: ["group-42"] }), /categorías/);
  rejected(await send({ action: "import", token: preview.token, name: "No creado", groups: preview.groups.map(g => g.id), resolution: "skip" }), /Todas/);
  assert.equal(await store.fileInfo("no-creado"), null);
  assert.equal(store.active, active);
});

test("la publicación nunca sustituye un archivo que apareció entre la reserva y el guardado", async t => {
  const { store, dir, active } = await harness(t);
  const doc = fixture("Coincidencia");
  doc.library = { id: "lib-race000001", name: doc.name, publishedAt: new Date().toISOString() };
  const path = join(dir, "coincidencia.jav");
  const unrelated = JSON.stringify(fixture("Otro proceso"));
  await assert.rejects(store.createHomeSystemDocument(doc, () => {
    writeFileSync(path, unrelated, { flag: "wx", mode: 0o600 });
  }), { code: "EEXIST" });
  assert.equal(await readFile(path, "utf8"), unrelated);
  assert.equal((await store.get("coincidencia")).name, "Otro proceso");
  assert.equal(store.active, active);
});

test("Deshacer comprueba proyectos en disco que nunca se abrieron en el editor", async t => {
  const { store, dir, send } = await harness(t);
  const preview = get(await send({ action: "prepare", source: { json: JSON.stringify(fixture()) } }), "preview");
  const imported = get(await send({ action: "import", token: preview.token, name: "Fuente", groups: preview.groups.map(g => g.id) }), "imported");
  const source = await store.get(imported.docId);
  const doc = blankDocument("Proyecto externo");
  const libraryId = source.library!.id;
  doc.pages.push({ id: "shared", name: "Compartidos", library: libraryId, children: [] });
  doc.libraries = [{
    id: libraryId, docId: imported.docId, name: source.name, prefix: "labcd_", page: "shared", variables: "keep", syncedAt: doc.meta.updatedAt,
  }];
  const escaped = JSON.stringify(doc).replaceAll(libraryId, `\\u006c${libraryId.slice(1)}`);
  const dependent = join(dir, "externo.jav");
  await writeFile(dependent, escaped, { mode: 0o600 });
  rejected(await send({ action: "undo", token: imported.undoToken }), /usa este sistema/);
  assert.equal(await readFile(dependent, "utf8"), escaped);
  assert.ok(await store.fileInfo(imported.docId));
});

test("los proyectos locales reparables se leen igual que en el listado sin alterar el archivo", async t => {
  const { dir, send, libraries } = await harness(t);
  const source = fixture("Local");
  source.library = {id:"lib-local12345",name:"Local",publishedAt:new Date().toISOString()};
  source.pages[0].children[0].opacity = 5;
  const json = JSON.stringify(source);
  const file = join(dir,"local.jav");
  await writeFile(file,json);
  assert.equal((await libraries.list()).some(entry => entry.docId === "local"),true);
  get(await send({action:"prepare",source:{docId:"local"}}),"preview");
  get(await send({action:"use",docId:"local",name:"Proyecto"}),"created");
  assert.equal(await readFile(file,"utf8"),json);
});
