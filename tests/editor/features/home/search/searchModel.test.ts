import assert from "node:assert/strict";
import { test } from "node:test";
import { addHistory, buildSearch, findProjects, matchGroups, matchParts, readHistory, suggestions, type SearchIndex } from "../../../../../src/editor/features/home/search/searchModel.ts";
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

const projects = ["Rediseño app móvil", "dashboard-ventas", "Landing_Primavera"].map((name, i) => ({
  id: "w" + i, name, updatedAt: new Date(2026, i ? 11 : 10, 15 - i).toISOString(),
}));
const wordCatalog: SearchIndex = { complete: true, projects: projects.map((doc, i) => ({
  id: doc.id, updatedAt: doc.updatedAt, entries: i ? [] : [
    { kind: "page", name: "Pantalla de inicio", pageId: "p" },
    { kind: "component", name: "Botón primario", nodeId: "b", pageId: "p" },
  ],
})) };
const wordModel = buildSearch(projects, wordCatalog, today);
const found = (query: string, scope: Parameters<typeof findProjects>[2] = "all") => findProjects(wordModel, query, scope).map(hit => [hit.match.kind, hit.match.name]);

test("Buscar compara por palabras, en cualquier orden y sin depender de los separadores", () => {
  for (const query of ["dashboard ventas", "ventas dashboard", "dashboard-ventas", "dashboard_ventas", "dashboard/ventas", "dashboard.ventas"]) {
    assert.deepEqual(found(query), [["project", "dashboard-ventas"]], query);
  }
  for (const query of ["app rediseño", "rediseno movil", "  MÓVIL   app "]) assert.deepEqual(found(query), [["project", "Rediseño app móvil"]], query);
  assert.deepEqual(found("landing primavera", "project"), [["project", "Landing_Primavera"]]);
  assert.deepEqual(found("primario boton"), [["component", "Botón primario"]]);
  assert.deepEqual(found("inicio pantalla"), [["page", "Pantalla de inicio"]]);
  assert.deepEqual(found("dashboard compras"), [], "faltar una palabra no es coincidir");
  assert.deepEqual(found("dashboard primavera"), [], "las palabras no se reparten entre proyectos");
  assert.deepEqual(found("app boton"), [], "ni entre el proyecto y sus capas");
  assert.deepEqual(found("-"), [["project", "dashboard-ventas"]], "un separador suelto se busca tal cual");
  assert.deepEqual(found("   "), []);
});

test("la frase literal gana a las palabras sueltas al elegir el destino", () => {
  const doc = { id: "x", name: "Inicio de la pantalla", updatedAt: new Date(2026, 11, 1).toISOString() };
  const build = (name: string, ...names: string[]) => buildSearch([{ ...doc, name }], { complete: true, projects: [{
    id: doc.id, updatedAt: doc.updatedAt, entries: names.map((entry, i) => ({ kind: "page" as const, name: entry, pageId: "p" + i })),
  }] }, today);
  const target = (value: ReturnType<typeof buildSearch>, query: string) => findProjects(value, query, "all")[0]?.match;
  assert.equal(target(build(doc.name, "Pantalla inicio 2"), "pantalla inicio")?.kind, "page");
  assert.equal(target(build(doc.name, "Inicio con pantalla"), "pantalla inicio")?.kind, "project", "a igual calidad, el proyecto");
  assert.equal(target(build("Otro", "Inicio pantalla", "Pantalla inicio 2", "Pantalla inicio"), "pantalla inicio")?.name, "Pantalla inicio");
  assert.equal(target(build("dashboard-ventas", "Dashboard ventas 2"), "dashboard ventas")?.kind, "project", "el guion no resta exactitud al nombre");
});

test("las fechas admiten mes, año y día por palabras, sin aflojar los términos cortos", () => {
  for (const query of ["nov 2026", "noviembre 2026", "2026 noviembre", "15 nov 2026", "noviembre de 2026", "nov-2026"]) {
    assert.deepEqual(found(query), [["date", "15 de noviembre de 2026"]], query);
  }
  assert.deepEqual(found("15 nov"), [["date", "15 nov"]]);
  for (const query of ["de", "2", "de 15", "de 2026", "nov 2025", "1 nov 2026", "5 noviembre", "2026-15"]) assert.deepEqual(found(query, "project"), [], query);
  assert.equal(found("2026-12").length, 2);
  const literal = buildSearch([{ ...projects[0]!, name: "Nov, semana 15" }], null, today);
  assert.equal(findProjects(literal, "15 nov", "all")[0]?.match.kind, "date", "la fecha escrita tal cual gana a palabras sueltas del nombre");
  assert.equal(findProjects(literal, "nov 2026", "all")[0]?.match.kind, "date");
});

test("el resultado marca la frase o cada palabra encontrada sin desplazarse con las tildes", () => {
  const marks = (text: string, query: string) => matchParts(text, query).map(part => part.hit ? `[${part.text}]` : part.text).join("");
  assert.equal(marks("Botón primario", "boton pri"), "[Botón pri]mario");
  assert.equal(marks("dashboard-ventas", "ventas dashboard"), "[dashboard]-[ventas]");
  assert.equal(marks("Rediseño app móvil", "movil rediseno"), "[Rediseño] app [móvil]");
  assert.equal(marks("Gestio\u0301n · Pa\u0301gina", "gestion pagina"), "[Gestio\u0301n] · [Pa\u0301gina]");
  assert.equal(marks("15 de noviembre de 2026", "nov 2026"), "15 de [nov]iembre de [2026]");
  assert.equal(marks("Ventas", "obras"), "Ventas");
});
