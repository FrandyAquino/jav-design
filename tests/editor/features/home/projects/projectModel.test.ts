import assert from "node:assert/strict";
import { test } from "node:test";
import { filterProjects, projectIndex, renameProblem, suggestNames } from "../../../../../src/editor/features/home/projects/projectModel.ts";

const documents = ["Proyecto Jav","PROYECTO JAV","Página 10","Página 2","Archivo"].map((name, i) =>
  ({ name, id: "item-" + i, updatedAt: new Date(2026, 11, i + 1).toISOString() }));
const summaries = [["jav"], ["arc", "arc-forms"], [], ["shadcn"]].map((kits, i) => ({
  id: documents[i]!.id, updatedAt: documents[i]!.updatedAt, kits, pages: 1, screens: 1,
}));

test("Proyectos filtra y cuenta kits por documento, distingue una ficha sin datos de un lienzo sin kit", () => {
  const { rows, groups } = projectIndex(documents, summaries, "newest");
  assert.deepEqual(rows.map(row => row.kit), [null,"shadcn","blank","arc","jav"]);
  assert.equal(groups.get("proyecto jav")?.length, 2);
  assert.deepEqual(filterProjects(rows, "pagina", "blank").visible.map(row => row.name), ["Página 10"]);
  assert.equal(filterProjects(rows, "", "arc").counts.get("arc"), 1);
  assert.equal(filterProjects(rows, "", "all").counts.get("all"), 5);
  const stale = projectIndex(documents, summaries.map(entry => ({ ...entry, updatedAt: "2000-01-01" })), "newest");
  assert.ok(stale.rows.every(row => row.info === undefined));
});

test("el orden es estable y numérico, sin modificar la lista del editor", () => {
  const { rows } = projectIndex(documents, summaries, "az");
  assert.deepEqual(rows.map(row => row.id), ["item-4","item-3","item-2","item-0","item-1"]);
  assert.equal(projectIndex(documents, summaries, "oldest").rows[0]?.id, "item-0");
  assert.equal(projectIndex(documents, summaries, "za").rows.at(-1)?.id, "item-4");
  assert.equal(documents[0]?.name, "Proyecto Jav");
});

test("al renombrar se evita repetir nombres o sobrescribir otra revisión", () => {
  const { rows, groups } = projectIndex(documents, summaries, "newest");
  const group = groups.get("proyecto jav")!;
  const proposals = suggestNames(group, rows, () => "Página 2");
  assert.deepEqual(proposals, ["Página 2 2","Página 2 3"]);
  assert.equal(renameProblem(group, rows, proposals), null);
  assert.ok(renameProblem(group, rows, ["Título","ti\u0301tulo"]));
  assert.ok(renameProblem(group, rows, ["Título"," "]));
  assert.ok(renameProblem(group, rows, ["Archivo","Prueba"]));
  assert.ok(renameProblem(group, rows.slice(0, -1), proposals));
  assert.ok(renameProblem(group, rows.map(row => ({ ...row, name: "Renombrado" })), proposals));
  assert.ok(suggestNames(group, rows, () => "s".repeat(120)).every(name => name.length <= 120));
});

test("Proyectos busca por palabras, en cualquier orden y con guiones o guiones bajos en el nombre", () => {
  const named = ["Rediseño app móvil", "dashboard-ventas", "Landing_Primavera"].map((name, i) => ({ name, id: "w" + i, updatedAt: documents[i]!.updatedAt }));
  const { rows } = projectIndex(named, [], "az");
  const names = (query: string) => filterProjects(rows, query, "all").visible.map(row => row.name);
  assert.deepEqual(names("landing primavera"), ["Landing_Primavera"]);
  assert.deepEqual(names("dashboard ventas"), ["dashboard-ventas"]);
  assert.deepEqual(names("app rediseño"), ["Rediseño app móvil"]);
  assert.deepEqual(names("rediseno movil"), ["Rediseño app móvil"]);
  assert.deepEqual(names("dashboard primavera"), []);
  assert.deepEqual(names("_"), ["Landing_Primavera"]);
  assert.equal(names("  ").length, 3);
});
