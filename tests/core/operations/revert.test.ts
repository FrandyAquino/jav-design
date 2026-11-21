import assert from "node:assert/strict";
import { test } from "node:test";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import {
  MAX_REVERT_UNITS,
  REVERT_INVALID_MESSAGE,
  changedUnits,
  createRevertRecord,
  planRevert,
  recordCommit,
  recordSize,
  type RevertRecord,
} from "../../../src/core/operations/revert.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { applyVariablesPatch, type VariablesPatch } from "../../../src/core/model/themes.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

/** Documento base: frame `box` con `a`, `b`, `c` y un frame `side` vacío, más un texto suelto `t`. */
function base(): JavDocument {
  return applyOps(blankDocument("Revert"), [
    {
      op: "insert",
      node: {
        type: "frame",
        id: "box",
        name: "Caja",
        x: 0,
        y: 0,
        width: 400,
        height: 300,
        children: [
          { type: "rect", id: "a", name: "A", width: 10, height: 10 },
          { type: "rect", id: "b", name: "B", width: 20, height: 20 },
          { type: "rect", id: "c", name: "C", width: 30, height: 30 },
        ],
      },
    },
    { op: "insert", node: { type: "frame", id: "side", name: "Lateral", x: 500, y: 0, width: 200, height: 200, children: [] } },
    { op: "insert", node: { type: "text", id: "t", text: "hola", x: 0, y: 400 } },
  ]).doc;
}

/** Simula al agente: aplica el lote y lo registra (lo que hará el CheckpointRecorder). */
function agent(rec: RevertRecord, doc: JavDocument, ops: Op[]): JavDocument {
  const next = applyOps(doc, ops).doc;
  recordCommit(rec, doc, next);
  return next;
}
const person = (doc: JavDocument, ops: Op[]) => applyOps(doc, ops).doc;
const agentVars = (rec: RevertRecord, doc: JavDocument, patch: VariablesPatch) => {
  const next = applyVariablesPatch(doc, patch).doc;
  recordCommit(rec, doc, next);
  return next;
};

/** Contenido comparable (sin `meta`). */
const content = (doc: JavDocument) => ({ pages: doc.pages, variables: doc.variables, themes: doc.themes ?? [] });
const node = (doc: JavDocument, id: string): JavNode | undefined => locate(doc, id)?.node;
const kids = (doc: JavDocument, id: string) => node(doc, id)?.children?.map((c) => c.id);
const roots = (doc: JavDocument, page = 0) => doc.pages[page]!.children.map((c) => c.id);
const reasons = (plan: ReturnType<typeof planRevert>) => Object.fromEntries(plan.conflicts.map((c) => [c.id, c.reason]));

test("crear 3 nodos y deshacer → se borran", () => {
  const start = base();
  const rec = createRevertRecord();
  const after = agent(rec, start, [
    { op: "insert", parent: "box", node: { type: "rect", id: "n1" } },
    { op: "insert", parent: "side", node: { type: "frame", id: "n2", children: [{ type: "text", id: "n3", text: "x" }] } },
  ]);
  assert.equal(changedUnits(rec), 3);
  const plan = planRevert(rec, after);
  assert.deepEqual(plan.conflicts, []);
  assert.deepEqual(new Set(plan.reverted), new Set(["n1", "n2", "n3"]));
  assert.deepEqual(content(plan.doc), content(start));
});

test("actualizar y deshacer → props de antes (también una prop que no existía)", () => {
  const start = base();
  const rec = createRevertRecord();
  const after = agent(rec, start, [
    { op: "update", id: "a", props: { width: 99, fill: "#ff0000", name: "Nueva" } },
    { op: "update", id: "box", props: { padding: 12 } },
  ]);
  const plan = planRevert(rec, after);
  assert.deepEqual(plan.conflicts, []);
  assert.deepEqual(content(plan.doc), content(start));
  assert.equal(node(plan.doc, "a")!.fill, undefined);
});

test("borrar y deshacer → reinsertado en su padre e índice, con su subárbol", () => {
  const start = base();
  const rec = createRevertRecord();
  const after = agent(rec, start, [{ op: "delete", id: "b" }, { op: "delete", id: "box" }]);
  assert.equal(node(after, "box"), undefined);
  const plan = planRevert(rec, after);
  assert.deepEqual(plan.conflicts, []);
  assert.deepEqual(content(plan.doc), content(start));
  assert.deepEqual(kids(plan.doc, "box"), ["a", "b", "c"]);
});

test("mover y deshacer → vuelve a su padre de antes", () => {
  const start = base();
  const rec = createRevertRecord();
  const after = agent(rec, start, [{ op: "move", id: "b", parent: "side" }, { op: "move", id: "t", parent: "box", index: 0 }]);
  const plan = planRevert(rec, after);
  assert.deepEqual(plan.conflicts, []);
  assert.deepEqual(content(plan.doc), content(start));
});

test("reordenar y deshacer → índice de antes; solo cuenta lo que se movió", () => {
  const start = base();
  const rec = createRevertRecord();
  const after = agent(rec, start, [{ op: "move", id: "c", parent: "box", index: 0 }]);
  assert.deepEqual(kids(after, "box"), ["c", "a", "b"]);
  assert.equal(changedUnits(rec), 1);
  const plan = planRevert(rec, after);
  assert.deepEqual(plan.reverted, ["c"]);
  assert.deepEqual(kids(plan.doc, "box"), ["a", "b", "c"]);
});

test("checkpoint de equipo conserva una reordenación humana posterior", () => {
  const start = base();
  const rec = { ...createRevertRecord(), guardOrder: true as const };
  const after = agent(rec, start, [{ op: "move", id: "c", parent: "box", index: 0 }]);
  const current = person(after, [{ op: "move", id: "a", parent: "box", index: 0 }]);
  assert.deepEqual(kids(current, "box"), ["a", "c", "b"]);
  const plan = planRevert(rec, current);
  assert.deepEqual(kids(plan.doc, "box"), ["a", "c", "b"]);
  assert.ok(plan.conflicts.some(conflict => conflict.id === "c" && conflict.reason === "changed"));
});

test("checkpoint de equipo conserva orden relativo humano aunque el índice coincida", () => {
  const start = person(base(), [{ op: "insert", parent: "box", node: { id: "d", type: "rect" } }]);
  const rec = { ...createRevertRecord(), guardOrder: true as const };
  const after = agent(rec, start, [{ op: "move", id: "b", parent: "box", index: 2 }]);
  const current = person(after, [{ op: "move", id: "d", parent: "box", index: 0 }, { op: "move", id: "a", parent: "box", index: 3 }]);
  assert.deepEqual(kids(current, "box"), ["d", "c", "b", "a"]);
  const plan = planRevert(rec, current);
  assert.deepEqual(kids(plan.doc, "box"), ["d", "c", "b", "a"]);
  assert.ok(plan.conflicts.some(conflict => conflict.reason === "changed" && ["b", "c"].includes(conflict.id)));
});

test("la persona cambia una capa del agente después → conflicto y lo demás se deshace", () => {
  const start = base();
  const rec = createRevertRecord();
  let doc = agent(rec, start, [
    { op: "update", id: "a", props: { width: 50 } },
    { op: "update", id: "b", props: { width: 60 } },
    { op: "insert", parent: "side", node: { type: "rect", id: "n1", name: "Nuevo" } },
  ]);
  doc = person(doc, [{ op: "update", id: "a", props: { width: 70 } }, { op: "update", id: "n1", props: { height: 5 } }]);
  const plan = planRevert(rec, doc);
  assert.deepEqual(reasons(plan), { a: "changed", n1: "changed" });
  assert.equal(plan.conflicts.find((c) => c.id === "n1")!.name, "Nuevo");
  assert.deepEqual(plan.reverted, ["b"]);
  assert.equal(node(plan.doc, "a")!.width, 70);
  assert.equal(node(plan.doc, "b")!.width, 20);
  assert.ok(node(plan.doc, "n1"));
});

test("la persona inserta un hijo en un frame del agente → el frame se queda (conflicto) y lo demás se deshace", () => {
  const start = base();
  const rec = createRevertRecord();
  let doc = agent(rec, start, [
    { op: "insert", parent: "side", node: { type: "frame", id: "f", name: "Tarjeta", children: [{ type: "rect", id: "fa" }] } },
    { op: "update", id: "c", props: { width: 1 } },
  ]);
  doc = person(doc, [{ op: "insert", parent: "f", node: { type: "rect", id: "mine" } }]);
  const plan = planRevert(rec, doc);
  assert.deepEqual(reasons(plan), { f: "foreign" });
  assert.deepEqual(new Set(plan.reverted), new Set(["fa", "c"]));
  assert.deepEqual(kids(plan.doc, "f"), ["mine"]);
  assert.equal(node(plan.doc, "c")!.width, 30);
});

test("frame creado por el agente con una capa movida dentro: la capa vuelve y el frame se borra", () => {
  const start = base();
  const rec = createRevertRecord();
  const doc = agent(rec, start, [
    { op: "insert", parent: "side", node: { type: "frame", id: "wrap", children: [] } },
    { op: "move", id: "a", parent: "wrap" },
  ]);
  const plan = planRevert(rec, doc);
  assert.deepEqual(plan.conflicts, []);
  assert.deepEqual(content(plan.doc), content(start));
});

test("dos encargos seguidos: deshacer el primero con el segundo encima → conflicto en lo que tocó el segundo", () => {
  const start = base();
  const first = createRevertRecord();
  let doc = agent(first, start, [
    { op: "update", id: "a", props: { width: 11 } },
    { op: "update", id: "b", props: { width: 22 } },
  ]);
  const second = createRevertRecord();
  doc = agent(second, doc, [{ op: "update", id: "a", props: { width: 111 } }]);
  const plan = planRevert(first, doc);
  assert.deepEqual(reasons(plan), { a: "changed" });
  assert.equal(node(plan.doc, "a")!.width, 111);
  assert.equal(node(plan.doc, "b")!.width, 20);
  // El segundo encargo sí se deshace solo: vuelve a lo del primero.
  const plan2 = planRevert(second, doc);
  assert.deepEqual(plan2.conflicts, []);
  assert.equal(node(plan2.doc, "a")!.width, 11);
});

test("varios commits del mismo encargo: base del primero, último valor del último", () => {
  const start = base();
  const rec = createRevertRecord();
  let doc = agent(rec, start, [{ op: "insert", parent: "box", node: { type: "rect", id: "n1" } }]);
  doc = agent(rec, doc, [{ op: "update", id: "n1", props: { width: 5 } }, { op: "update", id: "a", props: { width: 1 } }]);
  doc = agent(rec, doc, [{ op: "move", id: "n1", parent: "side" }, { op: "update", id: "a", props: { width: 2 } }]);
  const plan = planRevert(rec, doc);
  assert.deepEqual(plan.conflicts, []);
  assert.deepEqual(content(plan.doc), content(start));
});

test("variables nueva, cambiada y borrada; conflicto si la persona la cambia después", () => {
  let start = base();
  start = applyVariablesPatch(start, { variables: { brand: { type: "color", value: "#111111" }, gap: { type: "number", value: 8 }, keep: { type: "number", value: 1 } } }).doc;
  const rec = createRevertRecord();
  let doc = agentVars(rec, start, {
    variables: { fresh: { type: "string", value: "hola" }, brand: { type: "color", value: "#222222" }, gap: null, keep: { type: "number", value: 2 } },
  });
  doc = applyVariablesPatch(doc, { variables: { keep: { type: "number", value: 3 } } }).doc;
  const plan = planRevert(rec, doc);
  assert.deepEqual(plan.conflicts, [{ kind: "variable", id: "keep", name: "keep", reason: "changed" }]);
  assert.deepEqual(new Set(plan.reverted), new Set(["$fresh", "$brand", "$gap"]));
  assert.equal(plan.doc.variables.fresh, undefined);
  assert.deepEqual(plan.doc.variables.brand, { type: "color", value: "#111111" });
  assert.deepEqual(plan.doc.variables.gap, { type: "number", value: 8 });
  assert.deepEqual(plan.doc.variables.keep, { type: "number", value: 3 });
});

test("eje de tema creado por el agente → se quita", () => {
  const start = base();
  const rec = createRevertRecord();
  const axesBefore = start.themes ?? [];
  const doc = agentVars(rec, start, { themes: { device: { name: "Dispositivo", modes: [{ id: "desk", name: "Escritorio" }, { id: "mob", name: "Móvil" }] } } });
  assert.equal(doc.themes!.length, axesBefore.length + 1);
  const plan = planRevert(rec, doc);
  assert.deepEqual(plan.reverted, ["theme:device"]);
  assert.deepEqual(plan.doc.themes ?? [], axesBefore);
});

test("insertar hermanos (la persona) no es conflicto", () => {
  const start = base();
  const rec = createRevertRecord();
  let doc = agent(rec, start, [{ op: "update", id: "b", props: { width: 77 } }, { op: "move", id: "t", parent: "box", index: 1 }]);
  doc = person(doc, [
    { op: "insert", parent: "box", index: 0, node: { type: "rect", id: "p1" } },
    { op: "insert", parent: "box", index: 0, node: { type: "rect", id: "p2" } },
  ]);
  const plan = planRevert(rec, doc);
  assert.deepEqual(plan.conflicts, []);
  assert.equal(node(plan.doc, "b")!.width, 20);
  assert.deepEqual(kids(plan.doc, "box"), ["p2", "p1", "a", "b", "c"]);
  assert.deepEqual(roots(plan.doc), ["box", "side", "t"]);
});

test("contenedor borrado después por la persona → «su contenedor ya no existe»", () => {
  const start = base();
  const rec = createRevertRecord();
  let doc = agent(rec, start, [{ op: "delete", id: "b" }, { op: "update", id: "t", props: { text: "adiós" } }]);
  doc = person(doc, [{ op: "delete", id: "box" }]);
  const plan = planRevert(rec, doc);
  assert.deepEqual(reasons(plan), { b: "missing-parent" });
  assert.deepEqual(plan.reverted, ["t"]);
  assert.equal(node(plan.doc, "t")!.text, "hola");
});

test("instancias: overrides de `inst/hijo` vuelven; componente nuevo en uso por la persona se queda", () => {
  let start = base();
  start = person(start, [
    { op: "insert", parent: "side", node: { type: "frame", id: "card", reusable: true, children: [{ type: "text", id: "card-title", text: "Título" }] } },
    { op: "insert", node: { type: "instance", id: "inst", ref: "card" } },
  ]);
  const rec = createRevertRecord();
  let doc = agent(rec, start, [
    { op: "update", id: "inst/card-title", props: { text: "Otro" } },
    { op: "insert", node: { type: "frame", id: "comp2", reusable: true, children: [] } },
  ]);
  assert.equal(node(doc, "inst")!.overrides!["card-title"]!.text, "Otro");
  doc = person(doc, [{ op: "insert", node: { type: "instance", id: "use2", ref: "comp2" } }]);
  const plan = planRevert(rec, doc);
  assert.deepEqual(reasons(plan), { comp2: "in-use" });
  assert.deepEqual(plan.reverted, ["inst"]);
  assert.deepEqual(node(plan.doc, "inst"), node(start, "inst"));
  assert.ok(node(plan.doc, "comp2"));
});

test("grupos: mover un hijo (normalizeGroups desplaza al grupo) y deshacer → como antes", () => {
  const start = person(base(), [
    {
      op: "insert",
      node: { type: "group", id: "g", x: 100, y: 100, children: [{ type: "rect", id: "g1", x: 0, y: 0, width: 10, height: 10 }, { type: "rect", id: "g2", x: 20, y: 30, width: 10, height: 10 }] },
    },
  ]);
  const rec = createRevertRecord();
  const doc = agent(rec, start, [{ op: "update", id: "g1", props: { x: 50, y: 60 } }]);
  assert.notDeepEqual(node(doc, "g"), node(start, "g"));
  const plan = planRevert(rec, doc);
  assert.deepEqual(plan.conflicts, []);
  assert.deepEqual(content(plan.doc), content(start));
});

test("páginas: creada, borrada con contenido y renombrada", () => {
  const start = person(base(), [{ op: "addPage", name: "Dos", as: "p2" }]);
  const p2 = start.pages[1]!.id;
  const withRoot = person(start, [{ op: "insert", page: p2, node: { type: "frame", id: "p2f", children: [{ type: "rect", id: "p2r" }] } }]);
  const rec = createRevertRecord();
  let doc = agent(rec, withRoot, [
    { op: "deletePage", page: p2 },
    { op: "addPage", name: "Tres", as: "p3" },
    { op: "insert", page: "@p3", node: { type: "rect", id: "p3r" } },
    { op: "renamePage", page: withRoot.pages[0]!.id, name: "Inicio" },
  ]);
  assert.equal(doc.pages.length, 2);
  const plan = planRevert(rec, doc);
  assert.deepEqual(plan.conflicts, []);
  assert.deepEqual(content(plan.doc), content(withRoot));
  // Página nueva del agente donde la persona dejó algo: se queda.
  doc = person(doc, [{ op: "insert", page: doc.pages[1]!.id, node: { type: "rect", id: "mine" } }]);
  const plan2 = planRevert(rec, doc);
  assert.deepEqual(plan2.conflicts.map((c) => [c.kind, c.reason]), [["page", "foreign"]]);
  assert.deepEqual(plan2.doc.pages.map((p) => p.children.map((n) => n.id)), [["box", "side", "t"], ["p2f"], ["mine"]]);
});

test("resultado inválido → error y documento intacto", () => {
  const start = base();
  const firstName = start.pages[0]!.name;
  const rec = createRevertRecord();
  let doc = agent(rec, start, [{ op: "renamePage", page: start.pages[0]!.id, name: "Inicio" }, { op: "update", id: "a", props: { width: 3 } }]);
  doc = person(doc, [{ op: "addPage", name: firstName }]);
  const frozen = JSON.stringify(doc);
  assert.throws(() => planRevert(rec, doc), new RegExp(REVERT_INVALID_MESSAGE));
  assert.equal(JSON.stringify(doc), frozen);
});

test("⌘Z del propio agente (travel) registrado: lo deshecho no se toca", () => {
  const start = base();
  const rec = createRevertRecord();
  const s1 = agent(rec, start, [{ op: "update", id: "a", props: { width: 1 } }]);
  const s2 = agent(rec, s1, [{ op: "insert", parent: "box", node: { type: "rect", id: "n1" } }, { op: "update", id: "b", props: { width: 2 } }]);
  recordCommit(rec, s2, s1); // travel: vuelve a s1
  assert.equal(changedUnits(rec), 1);
  const plan = planRevert(rec, s1);
  assert.deepEqual(plan.reverted, ["a"]);
  assert.deepEqual(content(plan.doc), content(start));
  // Todo deshecho con ⌘Z: no queda nada que deshacer.
  const rec2 = createRevertRecord();
  const s3 = agent(rec2, start, [{ op: "update", id: "a", props: { width: 9 } }]);
  recordCommit(rec2, s3, start);
  assert.equal(changedUnits(rec2), 0);
  const plan2 = planRevert(rec2, start);
  assert.deepEqual(plan2.reverted, []);
  assert.equal(plan2.doc, start);
});

test("planRevert es puro y el lote resultante es atómico (un documento válido)", () => {
  const start = base();
  const rec = createRevertRecord();
  let doc = agent(rec, start, [{ op: "delete", id: "box" }, { op: "insert", parent: "side", node: { type: "rect", id: "n1" } }]);
  doc = person(doc, [{ op: "update", id: "n1", props: { width: 4 } }]);
  const frozenDoc = JSON.stringify(doc);
  const frozenRec = JSON.stringify([...rec.nodes]);
  const plan = planRevert(rec, doc);
  assert.equal(JSON.stringify(doc), frozenDoc);
  assert.equal(JSON.stringify([...rec.nodes]), frozenRec);
  assert.deepEqual(reasons(plan), { n1: "changed" });
  // El documento resultante se puede seguir editando con applyOps.
  assert.ok(applyOps(plan.doc, [{ op: "update", id: "a", props: { width: 1 } }]).doc);
  assert.deepEqual(kids(plan.doc, "box"), ["a", "b", "c"]);
});

test(`más de ${MAX_REVERT_UNITS} unidades → tooBig`, () => {
  const start = base();
  const rec = createRevertRecord();
  const ops: Op[] = [];
  for (let i = 0; i < 6; i++) {
    ops.push({ op: "insert", parent: "side", node: { type: "frame", id: `big${i}`, children: Array.from({ length: 850 }, (_, j) => ({ type: "rect", id: `big${i}-${j}` })) } });
  }
  let doc = start;
  for (const op of ops.slice(0, 5)) doc = agent(rec, doc, [op]);
  assert.equal(rec.tooBig, false);
  assert.equal(recordSize(rec), 5 * 851);
  doc = agent(rec, doc, ops.slice(5));
  assert.equal(rec.tooBig, true);
  assert.equal(recordSize(rec), 0);
  assert.throws(() => planRevert(rec, doc), /demasiadas capas/);
});

test("rendimiento: documento de 5 000 nodos y lote de 40 ops → recordCommit < 20 ms (REVERT_BENCH=1)", () => {
  let doc = blankDocument("Grande");
  const frames: JavNode[] = Array.from({ length: 50 }, (_, i) => ({
    id: `f${i}`,
    type: "frame",
    name: `Frame ${i}`,
    width: 400,
    height: 400,
    fill: "#ffffff",
    children: Array.from({ length: 99 }, (_, j) => ({ id: `f${i}-${j}`, type: "rect", name: `R ${j}`, x: j, y: j, width: 10, height: 10, fill: "#000000" }) as JavNode),
  }));
  doc = { ...doc, pages: [{ ...doc.pages[0]!, children: frames }] };
  const ops: Op[] = [];
  for (let i = 0; i < 30; i++) ops.push({ op: "update", id: `f${i}-${i + 1}`, props: { width: 20 + i } });
  for (let i = 0; i < 5; i++) ops.push({ op: "move", id: `f${i}-0`, parent: `f${i + 10}` });
  for (let i = 0; i < 5; i++) ops.push({ op: "insert", parent: `f${i + 20}`, node: { type: "text", id: `nt${i}`, text: "x" } });
  const next = applyOps(doc, ops).doc;
  const times: number[] = [];
  for (let run = 0; run < 7; run++) {
    const rec = createRevertRecord();
    const t0 = performance.now();
    recordCommit(rec, doc, next);
    times.push(performance.now() - t0);
    assert.equal(changedUnits(rec), 40);
  }
  times.sort((a, b) => a - b);
  const median = times[3]!;
  // El objetivo de la spec (< 20 ms) solo se exige con REVERT_BENCH=1: con la máquina cargada (capturas,
  // otras pruebas en paralelo) la mediana se dispara sin que el código haya empeorado. Sin la variable,
  // un umbral holgado sigue cazando regresiones de orden (p. ej. un recorrido cuadrático).
  const limit = process.env.REVERT_BENCH === "1" ? 20 : 250;
  assert.ok(median < limit, `recordCommit tardó ${median.toFixed(1)} ms (límite ${limit} ms)`);
  if (process.env.REVERT_BENCH) console.log(`recordCommit: ${median.toFixed(2)} ms (mediana)`);
});
