import assert from "node:assert/strict";
import { test } from "node:test";
import { addHistory, buildSearch, findProjects, matchGroups, readHistory, suggestions, type SearchIndex } from "../../../../../src/editor/features/home/search/searchModel.ts";
import { calendarDay, timelineItems } from "../../../../../src/editor/features/home/timelineModel.ts";

const today = calendarDay(new Date(2026, 11, 16));
const docs = ["Ventas", "Gestión", "Store", "Sistema", "Rutas", "Obras"].map((name, i) => ({
  id: "p" + i, name, updatedAt: new Date(2026, 11, 15 - [0, 2, 19, 24, 26, 31][i]!).toISOString(),
}));
const catalog: SearchIndex = { complete: true, projects: docs.map(doc => ({
  id: doc.id, updatedAt: doc.updatedAt, entries: [
    { kind: "page", name: "Página inicial", pageId: "p" },
    { kind: "screen", name: "Métricas", nodeId: "m", pageId: "p" },
    { kind: "component", name: "Botón de acción", nodeId: "b", pageId: "p" },
  ],
})) };
const model = buildSearch(docs, catalog, today);

test("Buscar distingue ámbitos, respeta las tildes al presentar y ordena por fecha", () => {
  assert.deepEqual(model.counts, { all: 6, project: 6, page: 6, component: 6 });
  assert.equal(findProjects(model, "gestion", "project")[0]?.match.name, "Gestión");
  assert.equal(findProjects(model, "pagina", "page").length, 6);
  assert.equal(findProjects(model, "boton", "page").length, 0);
  assert.equal(findProjects(model, "METRICAS", "all")[0]?.match.kind, "screen");
  assert.equal(findProjects(model, "boton", "component")[0]?.match.name, "Botón de acción");
  assert.deepEqual(findProjects(model, "botón", "all").map(hit => hit.doc.id), docs.map(doc => doc.id));
});

test("fechas solo por términos significativos, sin etiquetas ISO duplicadas", () => {
  assert.equal(findProjects(model, "de", "project").length, 0);
  assert.equal(findProjects(model, "2", "all").length, 0);
  const matches = findProjects(model, "nov", "all");
  assert.equal(matches.length, 4);
  assert.equal(matches[0]?.match.kind, "date");
  assert.doesNotMatch(matches[0]!.match.name, /2026-/);
  assert.equal(findProjects(model, "ayer", "all")[0]?.match.name, "Ayer");
  assert.equal(findProjects(model, "2026-12-15", "all").length, 1);
});

test("cada coincidencia es alcanzable incluso dentro de una pila", () => {
  const hits = findProjects(model, "botón", "component");
  const items = timelineItems(docs);
  for (const index of hits.keys()) {
    const groups = matchGroups(items, hits, index);
    assert.equal(groups.find(g => g.active)?.hit?.doc.id, hits[index]?.doc.id);
    assert.equal(groups.find(g => g.active)?.covers[0]?.id, hits[index]?.doc.id);
    assert.ok(groups.length <= 3);
  }
  const single = matchGroups(items, findProjects(model, "obras", "project"), 0);
  assert.equal(single[2]?.covers[0]?.name, "Obras");
  assert.equal(single[2]?.count, 4);
});

test("versiones obsoletas no se usan para entrar en otro proyecto o página", () => {
  const changed = buildSearch([{ ...docs[0]!, updatedAt: new Date(2026,11,16).toISOString() }, { ...docs[1]!, updatedAt: "" }], catalog, today);
  assert.equal(changed.complete, false);
  assert.equal(findProjects(changed, "pagina", "page").length, 0);
  assert.equal(findProjects(changed, "gestion", "all").length, 0);
  assert.equal(findProjects(changed, "ventas", "all").length, 1);
});

test("historial privado acotado y sugerencias con un destino real", () => {
  assert.deepEqual(readHistory("invalid"), []);
  assert.deepEqual(readHistory(JSON.stringify(["ok", {}, "x".repeat(5000)])), []);
  assert.deepEqual(addHistory(["Gestión","ventas","obras"], " gestion "), ["gestion","ventas","obras"]);
  assert.ok(suggestions(model, ["fantasma"], "component").every(choice => choice.hits.length));
});
