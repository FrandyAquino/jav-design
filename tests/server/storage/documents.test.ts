import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, symlink, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { KIT_IDS, kitDocument } from "../../../src/core/library/kits.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { collectIds } from "../../../src/core/model/tree.ts";
import { COMMITTED_EVENT, DocStore, type CommittedEvent } from "../../../src/server/storage/documents.ts";
import { HistoryFiles } from "../../../src/server/storage/historyFiles.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";

let dir = "";
let opened: DocStore[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-store-"));
});

afterEach(async () => {
  for (const s of opened) await s.flush();
  opened = [];
  await rm(dir, { recursive: true, force: true });
});

const V1 = {
  format: "jav",
  version: 1,
  name: "Viejo",
  variables: {},
  children: [{ type: "frame", id: "hero", name: "Hero", width: 100, height: 50 }],
  meta: { createdWith: "Jav Design", createdAt: "2025-01-01T00:00:00.000Z", updatedAt: "2025-01-01T00:00:00.000Z" },
};

function withPage(doc: JavDocument, id: string, name: string, index = doc.pages.length): JavDocument {
  const next = structuredClone(doc);
  next.pages.splice(index, 0, { id, name, children: [] });
  return next;
}

async function store(): Promise<DocStore> {
  const s = new DocStore(dir);
  opened.push(s);
  await s.init();
  return s;
}

test("abrir un v1 en disco no lo reescribe y get devuelve v2", async () => {
  const raw = JSON.stringify(V1, null, 2) + "\n";
  await writeFile(join(dir, "viejo.jav"), raw);
  const s = await store();
  const doc = await s.get("viejo");
  assert.equal(doc.version, 2);
  assert.equal(doc.pages.length, 1);
  assert.equal(doc.pages[0].name, "Página 1");
  assert.equal(doc.pages[0].children[0].id, "hero");
  assert.equal(s.activePage("viejo"), doc.pages[0].id);
  await s.list();
  await s.flush();
  assert.equal(await readFile(join(dir, "viejo.jav"), "utf8"), raw);

  // La primera edición sí lo guarda como v2.
  await s.commit("viejo", withPage(doc, "p2", "Dos"), { agent: "test", summary: "x", nodeIds: [] });
  await s.flush();
  const saved = JSON.parse(await readFile(join(dir, "viejo.jav"), "utf8")) as JavDocument;
  assert.equal(saved.version, 2);
  assert.equal(saved.pages.length, 2);
  assert.equal("children" in saved, false);
});

test("crear en blanco abre su única página vacía", async () => {
  const s = await store();
  const id = await s.create("Blanco", "blank");
  const doc = await s.get(id);
  assert.equal(doc.version, 2);
  assert.deepEqual(doc.pages, [{ id: "page-1", name: "Página 1", children: [] }]);
  assert.equal(s.activePage(id), doc.pages[0].id);
});

test("crear con un kit conserva la plantilla en Página 1 y activa la Página 2 vacía", async () => {
  const s = await store();
  for (const template of ["starter", ...KIT_IDS, "arc-ai"]) {
    const id = await s.create(`Doc ${template}`, template);
    const doc = await s.get(id);
    const original = template === "starter" ? starterDocument(doc.name) : kitDocument(template, doc.name);
    assert.equal(doc.version, 2, template);
    assert.equal(doc.pages.length, 2, template);
    assert.deepEqual(doc.pages[0], original.pages[0], template);
    const workPage = doc.pages[1];
    assert.equal(workPage.name, "Página 2", template);
    assert.deepEqual(workPage.children, [], template);
    const taken = collectIds(original);
    assert.equal(taken.has(workPage.id), false, template);
    if (!taken.has("page-2")) assert.equal(workPage.id, "page-2", template);
    assert.deepEqual(doc.variables, original.variables, template);
    assert.deepEqual(doc.themes, original.themes, template);
    assert.equal(s.activePage(id), workPage.id, template);
  }
});

test("crear con un kit persiste la página de trabajo y al reabrir respeta la elección posterior", async () => {
  const s = await store();
  const id = await s.create("Proyecto nuevo", "starter");
  const state = JSON.parse(await readFile(join(dir, ".jav-state.json"), "utf8")) as { pages: Record<string, string> };
  assert.deepEqual(state.pages, { [id]: "page-2" });
  await s.activate(id);
  await s.flush();

  const reopened = await store();
  assert.equal(reopened.active, id);
  assert.equal(reopened.activePage(), "page-2");
  assert.equal((await reopened.get()).pages[1].id, "page-2");
  await reopened.setActivePage(id, "page-1");
  await reopened.flush();

  const again = await store();
  assert.equal(again.active, id);
  assert.equal(again.activePage(), "page-1");
});

test("crear con un kit fallido no deja una página activa para el archivo inexistente", async t => {
  const s = await store();
  const previous = s.active;
  await s.activate(previous);
  const fail = t.mock.method(HistoryFiles.prototype, "publish", async () => { throw new Error("disco lleno"); });
  try {
    await assert.rejects(s.create("Proyecto nuevo", "starter"), /disco lleno/);
  } finally {
    fail.mock.restore();
  }
  await s.flush();
  const state = JSON.parse(await readFile(join(dir, ".jav-state.json"), "utf8")) as unknown;
  assert.deepEqual(state, { active: previous, pages: {} });
  assert.equal(s.activePage("proyecto-nuevo"), "");
  const recovered = await s.create("Proyecto nuevo", "starter");
  assert.equal(recovered, "proyecto-nuevo");
  assert.equal(s.activePage(recovered), "page-2");
});

test("setActivePage emite page, persiste y sobrevive a un nuevo DocStore", async () => {
  const s = await store();
  const id = s.active;
  const doc = await s.get(id);
  await s.commit(id, withPage(doc, "p2", "Dos"), { agent: "test", summary: "x", nodeIds: [] });
  const events: [string, string][] = [];
  s.on("page", (docId: string, pageId: string) => events.push([docId, pageId]));
  await s.setActivePage(id, "p2");
  assert.deepEqual(events, [[id, "p2"]]);
  assert.equal(s.activePage(), "p2");
  await s.flush();

  const state = JSON.parse(await readFile(join(dir, ".jav-state.json"), "utf8")) as { active: string; pages: Record<string, string> };
  assert.deepEqual(state, { active: id, pages: { [id]: "p2" } });

  const again = await store();
  assert.equal(again.active, id);
  assert.equal(again.activePage(id), "p2");
});

test("id de página inválido → error", async () => {
  const s = await store();
  const msg = /página ".*" no existe; usa el id o el nombre que da jav_get_state/;
  await assert.rejects(s.setActivePage(s.active, "no-existe"), msg);
  await assert.rejects(s.setActivePage(s.active, "../x"), msg);
  await assert.rejects(s.setActivePage(s.active, ""), msg);
});

test("deshacer un addPage activo vuelve a la vecina y emite page tras change", async () => {
  const s = await store();
  const id = s.active;
  const doc = await s.get(id);
  const first = doc.pages[0].id;
  await s.commit(id, withPage(doc, "p2", "Dos"), { agent: "test", summary: "addPage", nodeIds: [], pageId: "p2" });
  assert.equal(s.activity.at(-1)?.pageId, "p2");
  await s.setActivePage(id, "p2");

  const order: string[] = [];
  s.on("change", () => order.push(`change:${s.activePage(id)}`));
  s.on("page", (_d: string, p: string) => order.push(`page:${p}`));
  assert.equal(s.undo(id, "test"), true);
  assert.equal(s.activePage(id), first);
  assert.deepEqual(order, [`change:${first}`, `page:${first}`]);

  // Rehacer no cambia la página activa (sigue existiendo).
  order.length = 0;
  assert.equal(s.redo(id, "test"), true);
  assert.equal(s.activePage(id), first);
  assert.deepEqual(order, [`change:${first}`]);
});

test("borrar la página activa activa la siguiente, o la anterior si era la última", async () => {
  const s = await store();
  const id = s.active;
  let doc = await s.get(id);
  doc = withPage(withPage(doc, "p2", "Dos"), "p3", "Tres");
  await s.commit(id, doc, { agent: "test", summary: "x", nodeIds: [] });

  await s.setActivePage(id, "p2");
  const sinP2 = structuredClone(doc);
  sinP2.pages = sinP2.pages.filter((p) => p.id !== "p2");
  await s.commit(id, sinP2, { agent: "test", summary: "x", nodeIds: [] });
  assert.equal(s.activePage(id), "p3");

  const sinP3 = structuredClone(sinP2);
  sinP3.pages = sinP3.pages.filter((p) => p.id !== "p3");
  await s.commit(id, sinP3, { agent: "test", summary: "x", nodeIds: [] });
  assert.equal(s.activePage(id), sinP3.pages[0].id);
});

test(".jav-state.json con basura no rompe init", async () => {
  await writeFile(
    join(dir, ".jav-state.json"),
    JSON.stringify({ active: "../etc", pages: { "../x": "p1", ok: "bad id!", "jav-starter": 7, fine: "page-1" } }),
  );
  const s = await store();
  assert.equal(s.active, "jav-starter");
  assert.equal(s.activePage("fine"), "page-1");
  assert.equal(s.activePage("../x"), "");
  assert.equal(s.activePage("ok"), "");
});

// ── Spec 022 · D7: evento committed y commitIf ─────────────────────────────

test("committed: commit, undo y redo emiten firma, antes y después", async () => {
  const s = await store();
  const id = await s.create("Eventos");
  const events: CommittedEvent[] = [];
  s.on(COMMITTED_EVENT, (e: CommittedEvent) => events.push(e));
  const before = await s.get(id);
  const next = withPage(before, "p2", "Dos");
  await s.commit(id, next, { agent: "Nova · Diseñador", summary: "página", nodeIds: [] });
  assert.equal(events.length, 1);
  assert.deepEqual({ ...events[0], prev: undefined, next: undefined }, { docId: id, agent: "Nova · Diseñador", summary: "página", via: "commit", prev: undefined, next: undefined });
  assert.equal(events[0].prev, before);
  assert.equal(events[0].next, next);

  assert.equal(s.undo(id, "Tú"), true);
  assert.equal(events[1].via, "undo");
  assert.equal(events[1].agent, "Tú");
  assert.equal(events[1].prev, next);
  assert.equal(events[1].next, before);

  assert.equal(s.redo(id, "Nova · Diseñador"), true);
  assert.equal(events[2].via, "redo");
  assert.equal(events[2].prev, before);
  assert.equal(events[2].next, next);

  // setVariables también es un commit.
  await s.setVariables(id, { brand: { type: "color", value: "#ff0000" } }, "Nova · Diseñador");
  assert.equal(events.length, 4);
  assert.equal(events[3].via, "commit");
  assert.equal(events[3].next.variables.brand?.value, "#ff0000");
});

test("committed: un oyente que lanza no rompe el commit ni a los demás oyentes", async () => {
  const s = await store();
  const id = await s.create("Oyentes");
  const seen: string[] = [];
  s.on(COMMITTED_EVENT, () => { throw new Error("boom"); });
  s.on(COMMITTED_EVENT, (e: CommittedEvent) => seen.push(e.summary));
  const original = console.error;
  console.error = () => {};
  try {
    await s.commit(id, withPage(await s.get(id), "p2", "Dos"), { agent: "x", summary: "uno", nodeIds: [] });
  } finally {
    console.error = original;
  }
  assert.deepEqual(seen, ["uno"]);
  assert.equal((await s.get(id)).pages.length, 2);
});

test("commitIf aplica si el documento sigue igual y rechaza sin tocar nada si cambió", async () => {
  const s = await store();
  const id = await s.create("Condicional");
  const base = await s.get(id);
  assert.equal(await s.commitIf(id, base, withPage(base, "p2", "Dos"), { agent: "Tú", summary: "a", nodeIds: [] }), true);
  const afterFirst = await s.get(id);
  assert.equal(afterFirst.pages.length, 2);

  // `base` ya no es el actual: rechazo, sin commit, sin evento, sin historial nuevo.
  let events = 0;
  s.on(COMMITTED_EVENT, () => events++);
  const activity = s.activity.length;
  assert.equal(await s.commitIf(id, base, withPage(base, "p3", "Tres"), { agent: "Tú", summary: "b", nodeIds: [] }), false);
  assert.equal(await s.get(id), afterFirst);
  assert.equal(events, 0);
  assert.equal(s.activity.length, activity);
  // Un ⌘Z sigue llevando al documento de antes del primer commitIf.
  assert.equal(s.undo(id, "Tú"), true);
  assert.equal((await s.get(id)).pages.length, 1);
});

test("commitIf en carrera: de dos con el mismo esperado solo gana uno, y un commit intercalado lo invalida", async () => {
  const s = await store();
  const id = await s.create("Carrera");
  const base = await s.get(id);
  const results = await Promise.all([
    s.commitIf(id, base, withPage(base, "pa", "A"), { agent: "Tú", summary: "a", nodeIds: [] }),
    s.commitIf(id, base, withPage(base, "pb", "B"), { agent: "Nova · Diseñador", summary: "b", nodeIds: [] }),
  ]);
  assert.deepEqual(results.filter(Boolean).length, 1);
  assert.equal((await s.get(id)).pages.length, 2);

  // Un commit normal que se lanza antes y termina entre medias gana; el commitIf posterior se rechaza.
  const current = await s.get(id);
  const racing = s.commit(id, withPage(current, "pc", "C"), { agent: "Otro · Diseñador", summary: "c", nodeIds: [] });
  const guarded = s.commitIf(id, current, withPage(current, "pd", "D"), { agent: "Tú", summary: "d", nodeIds: [] });
  await racing;
  assert.equal(await guarded, false);
  assert.deepEqual((await s.get(id)).pages.map((p) => p.id).slice(-1), ["pc"]);
});

test("commitIf carga el documento si no estaba en memoria (y rechaza otra instancia equivalente)", async () => {
  const s = await store();
  const id = await s.create("Frío");
  await s.flush();
  const fresh = new DocStore(dir);
  opened.push(fresh);
  await fresh.init();
  const copy = structuredClone(await s.get(id));
  assert.equal(await fresh.commitIf(id, copy, withPage(copy, "p2", "Dos"), { agent: "Tú", summary: "x", nodeIds: [] }), false);
  const loaded = await fresh.get(id);
  assert.equal(await fresh.commitIf(id, loaded, withPage(loaded, "p2", "Dos"), { agent: "Tú", summary: "x", nodeIds: [] }), true);
});

test("importar un .jav sin meta lo completa y la lista de documentos sigue funcionando", async () => {
  const s = await store();
  const raw = JSON.stringify({ format: "jav", version: 2, name: "Sin meta", variables: {}, pages: [{ id: "p1", name: "Página 1", children: [] }] });
  const { id } = await s.importDocument(raw, "Importado");
  const doc = await s.get(id);
  assert.equal(doc.meta.createdWith, "Jav Design");
  assert.equal(typeof doc.meta.updatedAt, "string");
  const list = await s.list();
  assert.ok(list.some((d) => d.id === id && d.name === "Sin meta"));
});

test("get rechaza enlaces, directorios y documentos excesivos sin leerlos", async () => {
  const s = await store();
  await writeFile(join(dir, "original.jav"), JSON.stringify(V1));
  await symlink(join(dir, "original.jav"), join(dir, "enlace.jav"));
  await mkdir(join(dir, "directorio.jav"));
  await assert.rejects(s.get("enlace"), /archivo regular/);
  await assert.rejects(s.get("directorio"), /archivo regular/);
  s.maxFileBytes = 32;
  await assert.rejects(s.get("original"), /tamaño permitido/);
  assert.equal(await s.readRegular("original", 32), null);
});

test("create, importar y duplicar comparten la elección de id: un nombre sin letras ni números da «sin-titulo»", async () => {
  const s = await store();
  const created = await s.create("¡¡!!", "blank");
  assert.equal(created, "sin-titulo");
  const imported = await s.importDocument(JSON.stringify({ format: "jav", version: 2, name: "¡¡!!", variables: {}, pages: [{ id: "p1", name: "Página 1", children: [] }] }), "¡¡!!");
  assert.equal(imported.id, "sin-titulo-2");
  const copy = await s.duplicate(created);
  assert.equal(copy.id, "copia");
});

test("commitIf vuelve a comprobar el destino y la cancelación después de validar la selección de origen", async () => {
  const s = await store();
  const id = await s.create("Captura");
  const base = await s.get(id);
  const info = { agent: "Tú", summary: "captura", nodeIds: [] };
  const next = withPage(base, "captura", "Captura");
  const ctrl = new AbortController();
  await assert.rejects(s.commitIf(id, base, next, info, ctrl.signal, undefined, async () => { ctrl.abort(); }));
  assert.equal(await s.get(id), base);
  assert.equal(await s.commitIf(id, base, next, info, undefined, undefined, async () => {
    await s.commit(id, withPage(base, "otra", "Otra"), info);
  }), false);
  assert.equal((await s.get(id)).pages.at(-1)?.id, "otra");
});

test("un fallo de escritura conserva el cambio pendiente y Reintentar guarda la misma revisión", async t => {
  const { DocumentSerializer } = await import("../../../src/server/storage/docSerializer.ts");
  const s = await store();
  const id = s.active;
  const file = join(dir, id + ".jav");
  const before = await readFile(file, "utf8");
  const original = await s.get(id);
  const states: string[] = [];
  s.on("saveStatus", key => states.push(s.saveStatus(key)));
  const fail = t.mock.method(DocumentSerializer.prototype, "serialize", async () => { throw Error("disco lleno"); });
  await s.commit(id, { ...original, name: "Cambio local" }, {agent:"Tú", summary:"Prueba", nodeIds:[]});
  const revision = s.headRevision(id);
  assert.equal(s.saveStatus(id), "pending");
  try { await assert.rejects(s.flush(), /disco lleno/); } finally { fail.mock.restore(); }
  assert.equal(s.saveStatus(id), "failed");
  assert.equal(await readFile(file, "utf8"), before);
  s.retrySave(id);
  await s.flush();
  assert.deepEqual(states, ["failed", "pending", "saved"]);
  assert.equal(s.headRevision(id), revision);
  assert.equal(JSON.parse(await readFile(file, "utf8")).name, "Cambio local");
});

function gate() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}

test("editar sin pausas guarda antes de cerrar y conserva la última edición al reabrir", async t => {
  const { DocumentSerializer } = await import("../../../src/server/storage/docSerializer.ts");
  const s = await store();
  const id = s.active;
  const initial = await s.get(id);
  const info = { agent: "Tú", summary: "Edición", nodeIds: [] };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const serialize = t.mock.method(DocumentSerializer.prototype, "serialize");
  const saved = gate();
  s.once("saveStatus", saved.release);
  for (let i = 1; i <= 10; i++) {
    await s.commit(id, { ...initial, name: "Edición " + i }, info);
    t.mock.timers.tick(200);
  }
  // Ninguna pausa llegó a 250 ms. Comprobar el archivo antes de llamar a flush.
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(serialize.mock.callCount(), 1);
  await saved.promise;
  assert.equal(JSON.parse(await readFile(join(dir, id + ".jav"), "utf8")).name, "Edición 10");
  await s.commit(id, { ...initial, name: "Al salir" }, info);
  await s.flush();
  t.mock.timers.reset();
  const reopened = await store();
  assert.equal((await reopened.get(id)).name, "Al salir");
});

test("la comprobación de salida recoge una edición que llega durante la publicación", async t => {
  const { DocumentSerializer, serializeDocumentSync } = await import("../../../src/server/storage/docSerializer.ts");
  const s = await store();
  const id = s.active;
  const initial = await s.get(id);
  const info = { agent: "Tú", summary: "Edición", nodeIds: [] };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const duringSave = t.mock.method(DocumentSerializer.prototype, "serialize", async (doc: JavDocument) => {
    duringSave.mock.restore();
    await s.commit(id, { ...initial, name: "Segunda" }, info);
    return serializeDocumentSync(doc);
  });
  await s.commit(id, { ...initial, name: "Primera" }, info);
  assert.equal(await s.flushForQuit(), "saved");
  assert.equal(s.saveStatus(id), "saved");
  assert.equal(JSON.parse(await readFile(join(dir, id + ".jav"), "utf8")).name, "Segunda");
});

test("la comprobación de salida distingue trabajo continuo de un fallo de escritura", async t => {
  const { DocumentSerializer, serializeDocumentSync } = await import("../../../src/server/storage/docSerializer.ts");
  const s = await store();
  const id = s.active;
  const initial = await s.get(id);
  const info = { agent: "Agente", summary: "Edición", nodeIds: [] };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const ongoing = t.mock.method(DocumentSerializer.prototype, "serialize", async (doc: JavDocument) => {
    await s.commit(id, { ...doc, name: doc.name + "!" }, info);
    return serializeDocumentSync(doc);
  });
  try {
    await s.commit(id, { ...initial, name: "Inicio" }, info);
    assert.equal(await s.flushForQuit(), "busy");
    assert.equal(s.saveStatus(id), "pending");
  } finally { ongoing.mock.restore(); }
  assert.equal(await s.flushForQuit(), "saved");
  assert.equal(JSON.parse(await readFile(join(dir, id + ".jav"), "utf8")).name, "Inicio!!");
});

for (const queued of [false, true]) {
  test(queued ? "flush espera el segundo autoguardado si ya está en cola" : "terminar una escritura antigua nunca confirma la edición siguiente", async t => {
    const { DocumentSerializer, serializeDocumentSync } = await import("../../../src/server/storage/docSerializer.ts");
    const s = await store();
    const id = s.active;
    const initial = await s.get(id);
    const info = { agent: "Tú", summary: "Edición", nodeIds: [] };
    const onDisk = async () => JSON.parse(await readFile(join(dir, id + ".jav"), "utf8")).name;
    const states: string[] = [];
    s.on("saveStatus", key => states.push(s.saveStatus(key)));
    // El tiempo real de escribir «Uno» puede superar los 250 ms del autoguardado de «Dos».
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const started = gate(), finish = gate();
    const slow = t.mock.method(DocumentSerializer.prototype, "serialize", async (doc: JavDocument) => {
      started.release();
      await finish.promise;
      return serializeDocumentSync(doc);
    });
    await s.commit(id, { ...initial, name: "Uno" }, info);
    const saving = s.flush();
    await started.promise;
    try {
      await s.commit(id, { ...initial, name: "Dos" }, info);
      if (queued) t.mock.timers.tick(250);
      assert.equal(s.saveStatus(id), "pending");
    } finally {
      slow.mock.restore();
      finish.release();
    }
    await saving;
    if (!queued) {
      assert.equal(s.saveStatus(id), "pending");
      assert.deepEqual(states, []);
      assert.equal(await onDisk(), "Uno");
      assert.equal((await s.get(id)).name, "Dos");
      await s.flush();
    }
    assert.equal(s.saveStatus(id), "saved");
    assert.deepEqual(states, ["saved"]);
    assert.equal(await onDisk(), "Dos");
  });
}

test("dos flush en el mismo turno comparten una publicación fallida y mantienen el aviso", async t => {
  const s = await store();
  const id = await s.create("Original");
  await s.rename(id, "Pendiente", "Tú");
  const publish = t.mock.method(HistoryFiles.prototype, "publish", () => { throw new Error("sin espacio"); });
  try {
    const results = await Promise.allSettled([s.flush(), s.flush()]);
    assert.deepEqual(results.map(r => r.status), ["rejected", "rejected"]);
    assert.equal(publish.mock.callCount(), 1);
    assert.equal(s.saveStatus(id), "failed");
  } finally {
    publish.mock.restore();
  }
});

test("el rechazo de una versión inexistente no cancela la publicación ordinaria al cerrar", async () => {
  const s = await store();
  const id = await s.create("Original");
  await s.rename(id, "Última edición", "Tú");
  const deleting = s.deleteVersion(id, "inexistente");
  await Promise.resolve();
  const [version, flush] = await Promise.allSettled([deleting, s.flush()]);
  assert.equal(version.status, "rejected");
  assert.equal(flush.status, "rejected");
  assert.equal(JSON.parse(await readFile(join(dir, id + ".jav"), "utf8")).name, "Última edición");
  assert.equal(s.saveStatus(id), "saved");
});

test("flush guarda los documentos independientes, informa de cada fallo y conserva los cambios para reintentar", async t => {
  const s = await store();
  const a = await s.create("Falla A");
  const b = await s.create("Se guarda B");
  const c = await s.create("Falla C");
  const gone = await s.create("Se borra");
  for (const id of [a, b, c, gone]) await s.rename(id, `Local ${id}`, "Tú");
  const file = (id: string) => join(dir, id + ".jav");
  const external = JSON.stringify({ ...await s.get(a), name: "Edición externa" });
  await writeFile(file(a), external);
  const original = HistoryFiles.prototype.publish;
  const calls: string[] = [];
  const fail = t.mock.method(HistoryFiles.prototype, "publish", function (this: HistoryFiles, ...args: Parameters<typeof original>) {
    const [id] = args;
    calls.push(id);
    if (id === a || id === c) throw new Error("disco lleno");
    return original.apply(this, args);
  });
  try {
    const deleting = s.remove(gone);
    const flushing = s.flush();
    const [result, removal] = await Promise.allSettled([flushing, deleting]);
    assert.equal(removal.status, "fulfilled");
    assert.equal(JSON.parse(await readFile(file(b), "utf8")).name, `Local ${b}`);
    assert.equal(result.status, "rejected");
    const error: unknown = result.reason;
    assert.ok(error instanceof AggregateError);
    assert.match(error.message, new RegExp(a));
    assert.match(error.message, new RegExp(c));
    assert.deepEqual(calls.sort(), [a, b, c].sort());
    assert.equal(await readFile(file(a), "utf8"), external);
    assert.equal(JSON.parse(await readFile(file(c), "utf8")).name, "Falla C");
    await assert.rejects(readFile(file(gone)), { code: "ENOENT" });
    assert.deepEqual([a, b, c].map(id => s.saveStatus(id)), ["failed", "saved", "failed"]);
  } finally {
    fail.mock.restore();
  }
  s.retrySave(a);
  s.retrySave(c);
  await s.flush();
  for (const id of [a, c]) assert.equal(JSON.parse(await readFile(file(id), "utf8")).name, `Local ${id}`);
});

test("flush espera el estado de navegación y una escritura ya iniciada aunque falle otro documento", async t => {
  const s = await store();
  const bad = await s.create("Falla");
  const writing = await s.create("En curso");
  const page = (await s.get(writing)).pages[0].id;
  const started = gate(), finishWrite = gate(), failed = gate(), finishState = gate();
  const original = HistoryFiles.prototype.publish;
  const publish = t.mock.method(HistoryFiles.prototype, "publish", async function (this: HistoryFiles, ...args: Parameters<typeof original>) {
    if (args[0] === writing) {
      started.release();
      await finishWrite.promise;
    } else if (args[0] === bad) {
      failed.release();
      throw new Error("fallo independiente");
    }
    return original.apply(this, args);
  });
  try {
    await s.rename(writing, "Versión en curso", "Tú");
    const version = s.createVersion(writing, "En curso", "Tú");
    await started.promise;
    await s.rename(bad, "Pendiente", "Tú");
    // La escritura real de .jav-state.json queda encolada detrás de la barrera.
    s["stateWrite"] = s["stateWrite"].then(() => finishState.promise);
    await s.setActivePage(writing, page);
    const flushing = Promise.allSettled([s.flush()]);
    let settled = false;
    void flushing.then(() => { settled = true; });
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(settled, false);
    finishWrite.release();
    await version;
    await failed.promise;
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(settled, false);
    finishState.release();
    const [result] = await flushing;
    assert.equal(result.status, "rejected");
    assert.match(String(result.reason), /fallo independiente/);
    const state = JSON.parse(await readFile(join(dir, ".jav-state.json"), "utf8"));
    assert.equal(state.pages[writing], page);
    assert.equal(JSON.parse(await readFile(join(dir, writing + ".jav"), "utf8")).name, "Versión en curso");
  } finally {
    finishWrite.release();
    finishState.release();
    publish.mock.restore();
  }
});

for (const newerEdit of [false, true]) {
  test(`dos flush esperan el fallo en curso ${newerEdit ? "y guardan la edición posterior" : "sin repetir la publicación"}`, async t => {
    const s = await store();
    const id = await s.create("Original");
    const started = gate(), finish = gate();
    const original = HistoryFiles.prototype.publish;
    let calls = 0;
    const publish = t.mock.method(HistoryFiles.prototype, "publish", async function (this: HistoryFiles, ...args: Parameters<typeof original>) {
      if (++calls === 1) {
        started.release();
        await finish.promise;
        throw new Error("falló la escritura en curso");
      }
      return original.apply(this, args);
    });
    try {
      await s.rename(id, "Primera", "Tú");
      const first = assert.rejects(s.flush(), /falló la escritura en curso/);
      await started.promise;
      if (newerEdit) await s.rename(id, "Segunda", "Tú");
      const second = assert.rejects(s.flush(), /falló la escritura en curso/);
      finish.release();
      await Promise.all([first, second]);
      assert.equal(calls, newerEdit ? 2 : 1);
      assert.equal(s.saveStatus(id), newerEdit ? "saved" : "failed");
      assert.equal(JSON.parse(await readFile(join(dir, id + ".jav"), "utf8")).name, newerEdit ? "Segunda" : "Original");
    } finally {
      finish.release();
      publish.mock.restore();
    }
  });
}
