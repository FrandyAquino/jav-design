import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { DocStore } from "../../../src/server/storage/documents.ts";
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

test("plantillas nuevas son v2 con una página", async () => {
  const s = await store();
  for (const template of ["blank", "starter"]) {
    const id = await s.create(`Doc ${template}`, template);
    const doc = await s.get(id);
    assert.equal(doc.version, 2);
    assert.equal(doc.pages.length, 1);
    assert.equal(s.activePage(id), doc.pages[0].id);
  }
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
