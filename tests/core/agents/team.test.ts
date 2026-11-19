import assert from "node:assert/strict";
import { test } from "node:test";
import {
  validateTeamPlan,
  teamTasksCompatible,
  assertTeamFresh,
  assertTeamChanges,
} from "../../../src/core/agents/team.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";
export function teamFixture(): JavDocument {
  return {
    format: "jav",
    version: 2,
    name: "Equipo",
    variables: {},
    pages: [
      {
        id: "p",
        name: "Página",
        children: [
          {
            id: "f",
            type: "frame",
            width: 800,
            height: 600,
            children: [
              {
                id: "a",
                type: "frame",
                children: [{ id: "text", type: "text", text: "Base" }],
              },
              { id: "b", type: "frame", children: [] },
            ],
          },
        ],
      },
    ],
    meta: {
      createdWith: "Jav Design",
      createdAt: "2026-01-01",
      updatedAt: "2026-01-01",
    },
  } as JavDocument;
}
const target = { docId: "test", pageId: "p", frameId: "f" };
const task = (id: string, root: string, dependencies: string[] = []) => ({
  id,
  title: id,
  brief: "Editar sección",
  criteria: ["Resultado comprobado"],
  dependencies,
  scope: { roots: [root], variables: [], components: [], themes: false },
});
test("plan rechaza ciclos, destinos ajenos y propiedad compartida sin dependencia", () => {
  const doc = teamFixture();
  assert.throws(
    () =>
      validateTeamPlan(
        {
          tasks: [task("a", "a", ["b"]), task("b", "b", ["a"])],
          decisions: [],
        },
        doc,
        target,
      ),
    /ciclo/,
  );
  assert.throws(
    () =>
      validateTeamPlan(
        { tasks: [task("a", "missing")], decisions: [] },
        doc,
        target,
      ),
    /destino|ámbito/,
  );
  assert.throws(
    () =>
      validateTeamPlan(
        { tasks: [task("a", "a"), task("b", "a")], decisions: [] },
        doc,
        target,
      ),
    /propiedad/i,
  );
  const plan = validateTeamPlan(
    { tasks: [task("a", "a"), task("b", "b")], decisions: [] },
    doc,
    target,
  );
  assert.equal(teamTasksCompatible(plan.tasks[0], plan.tasks[1], doc), true);
});
test("concurrencia permite hermanos y protege ediciones humanas y ancestros", () => {
  const base = teamFixture(),
    current = structuredClone(base),
    scope = task("a", "a").scope;
  current.pages[0].children[0].children![1].name = "Otro trabajador";
  assert.doesNotThrow(() => assertTeamFresh(base, current, target, scope));
  current.pages[0].children[0].width = 900;
  assert.throws(
    () => assertTeamFresh(base, current, target, scope),
    /conflicto/i,
  );
  const human = structuredClone(base);
  human.pages[0].children[0].children![0].children![0].text = "Humano";
  assert.throws(
    () => assertTeamFresh(base, human, target, scope),
    /conflicto/i,
  );
});
test("diff completo rechaza padre, variables, componentes y borrado fuera del ámbito", () => {
  const base = teamFixture(),
    scope = task("a", "a").scope;
  for (const mutate of [
    (d: JavDocument) => {
      d.pages[0].children[0].width = 900;
    },
    (d: JavDocument) => {
      d.variables.x = { type: "color", value: "#ffffff" };
    },
    (d: JavDocument) => {
      d.pages[0].children[0].children!.pop();
    },
    (d: JavDocument) => {
      d.pages[0].children[0].children![0].reusable = true;
    },
  ]) {
    const next = structuredClone(base);
    mutate(next);
    assert.throws(
      () => assertTeamChanges(base, next, target, scope),
      /ámbito|componente/,
    );
  }
});

test("subárbol de componente compartido requiere propietario explícito, aunque esté dentro del frame", () => {
  const base = teamFixture();
  base.pages[0].children[0].children![0].reusable = true;
  const next = structuredClone(base);
  next.pages[0].children[0].children![0].children![0].text = "Nuevo";
  const scope = { roots: ["f"], variables: [], components: [], themes: false };
  assert.throws(
    () => assertTeamChanges(base, next, target, scope),
    /componente/,
  );
  assert.doesNotThrow(() =>
    assertTeamChanges(base, next, target, { ...scope, components: ["a"] }),
  );
});

test("plan DAG denso se valida y un componente nuevo tiene propiedad declarada", () => {
  const doc = teamFixture();
  const tasks = Array.from({ length: 24 }, (_, i) =>
    task(
      "t" + i,
      "a",
      Array.from({ length: i }, (_, j) => "t" + j),
    ),
  );
  assert.equal(
    validateTeamPlan({ tasks, decisions: [] }, doc, target).tasks.length,
    24,
  );
  const creation = {
    ...task("new", "a"),
    scope: { ...task("new", "a").scope, components: ["c"] },
  };
  assert.doesNotThrow(() =>
    validateTeamPlan({ tasks: [creation], decisions: [] }, doc, target),
  );
  const next = structuredClone(doc);
  next.pages[0].children[0].children![0].children!.push({
    id: "c",
    type: "frame",
    reusable: true,
    children: [],
  });
  assert.doesNotThrow(() =>
    assertTeamChanges(doc, next, target, creation.scope),
  );
});

test("destino por selección o mención inequívoca, sin usar otra página ni crear frames", async () => {
  const { inferTeamTarget } = await import("../../../src/core/agents/team.ts");
  const doc = teamFixture();
  doc.pages[0].children[0].name = "Landing principal";
  assert.deepEqual(
    inferTeamTarget(doc, "test", [], "Mejora Landing principal", "p"),
    target,
  );
  assert.equal(
    inferTeamTarget(doc, "test", ["text"], "Mejora esta sección", "p").frameId,
    "a",
  );
  assert.throws(
    () => inferTeamTarget(doc, "test", [], "Mejora todo", "p"),
    /ambiguo/,
  );
  assert.throws(
    () => inferTeamTarget(doc, "test", ["a"], "Mejora Landing principal", "p"),
    /ambiguo/,
  );
  assert.throws(
    () => inferTeamTarget(doc, "test", [], "Landing principal", "otra"),
    /ambiguo/,
  );
});

test("mencionar secciones del frame seleccionado no vuelve ambiguo el destino", async () => {
  const { inferTeamTarget } = await import("../../../src/core/agents/team.ts");
  const doc = teamFixture();
  doc.pages[0].children[0].children![0].name = "Editorial";
  doc.pages[0].children[0].children![1].name = "Reserva";
  assert.deepEqual(inferTeamTarget(doc, "test", ["f"], "Actualiza Editorial y Reserva", "p"), target);
  doc.pages[0].children.push({ id: "other", type: "frame", name: "Otra pantalla" });
  assert.throws(() => inferTeamTarget(doc, "test", ["f"], "Actualiza Otra pantalla", "p"), /ambiguo/);
});

test("la propiedad global solo permite componentes vinculados al frame objetivo", () => {
  const doc = teamFixture();
  doc.pages[0].children.push({ id: "shared", type: "frame", reusable: true, children: [] });
  const scoped = { ...task("edit", "a"), scope: { ...task("edit", "a").scope, components: ["shared"] } };
  assert.throws(() => validateTeamPlan({ tasks: [scoped], decisions: [] }, doc, target), /vinculado/);
  const escaped = structuredClone(doc);
  escaped.pages[0].children[1].name = "Fuera del encargo";
  assert.throws(() => assertTeamChanges(doc, escaped, target, scoped.scope), /vinculado/);
  doc.pages[0].children[0].children![0].children!.push({ id: "instance", type: "instance", ref: "shared" });
  assert.doesNotThrow(() => validateTeamPlan({ tasks: [scoped], decisions: [] }, doc, target));
});
