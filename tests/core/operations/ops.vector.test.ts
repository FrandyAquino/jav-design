import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { constraintPatches } from "../../../src/core/model/constraints.ts";
import { MAX_PATH_DATA } from "../../../src/core/model/vector.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode, SubPath } from "../../../src/core/model/types.ts";
import { describeBatch } from "../../../src/core/operations/batchReport.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { scaleNodeProps } from "../../../src/core/operations/scale.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

const node = (doc: JavDocument, id: string): JavNode => {
  const found = locate(doc, id)?.node;
  assert.ok(found, `falta ${id}`);
  return found;
};
const run = (ops: Op[], doc = starterDocument()) => applyOps(doc, ops);
const errorOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return (e as Error).message;
  }
  assert.fail("no lanzó");
};

const TRIANGLE: SubPath[] = [{ points: [{ x: 12, y: 2 }, { x: 22, y: 22 }, { x: 2, y: 22 }], closed: true }];

/** Documento con dos cuadrados libres en la raíz y un frame con auto layout. */
function shapes(): JavDocument {
  return run([
    { op: "insert", node: { type: "rect", id: "a", x: 0, y: 0, width: 100, height: 100, fill: "#FF0000" } },
    { op: "insert", node: { type: "rect", id: "b", x: 50, y: 50, width: 100, height: 100, fill: "#0000FF" } },
    { op: "insert", node: { type: "ellipse", id: "c", x: 400, y: 0, width: 50, height: 50 } },
  ]).doc;
}

// ---------- paths como d ----------

test("insert: paths como d de SVG se guarda estructurado", () => {
  const { doc } = run([{ op: "insert", node: { type: "path", id: "t1", width: 24, height: 24, paths: "M12 2 L22 22 L2 22 Z", fill: "#FF7A45" } }]);
  const t = node(doc, "t1");
  assert.ok(Array.isArray(t.paths));
  assert.equal(t.paths!.length, 1);
  assert.equal(t.paths![0]!.closed, true);
  assert.deepEqual(t.paths![0]!.points.map((p) => [p.x, p.y]), [[12, 2], [22, 22], [2, 22]]);
  assert.deepEqual(t.viewBox, [0, 0, 24, 24]);
});

test("update y overrides: paths como d; replace también", () => {
  const base = run([{ op: "insert", node: { type: "path", id: "p", width: 10, height: 10, paths: TRIANGLE } }]).doc;
  const { doc } = run([{ op: "update", id: "p", props: { paths: "M0 0 L10 0 L10 10" } }], base);
  assert.deepEqual(node(doc, "p").paths, [{ points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] }]);

  const comp = run([
    { op: "insert", node: { type: "frame", id: "cmp", reusable: true, width: 40, height: 40, children: [{ type: "path", id: "cmp-icon", width: 24, height: 24, paths: TRIANGLE }] } },
    { op: "insert", node: { type: "instance", id: "i1", ref: "cmp", overrides: { "cmp-icon": { paths: "M0 0 L24 24" } } } },
  ]).doc;
  assert.deepEqual(node(comp, "i1").overrides?.["cmp-icon"]?.paths, [{ points: [{ x: 0, y: 0 }, { x: 24, y: 24 }] }]);
  const upd = run([{ op: "update", id: "i1/cmp-icon", props: { paths: "M1 1 L2 2" } }], comp).doc;
  assert.deepEqual(node(upd, "i1").overrides?.["cmp-icon"]?.paths, [{ points: [{ x: 1, y: 1 }, { x: 2, y: 2 }] }]);

  const replaced = run([{ op: "replace", id: "p", node: { type: "path", paths: "M0 0 H5 V5 Z" } }], base).doc;
  assert.equal(node(replaced, "p").paths![0]!.points.length, 3);
});

test("paths como d: errores con ruta y op; la entrada no se muta", () => {
  const input = { type: "path", width: 10, height: 10, paths: "M0 0 L" };
  const msg = errorOf(() => run([{ op: "insert", node: input }]));
  assert.match(msg, /^op\[0\]: node\.paths: SVG inválido en la posición \d+/);
  assert.equal(input.paths, "M0 0 L");
  const long = "M0 0" + " L1 1".repeat(MAX_PATH_DATA / 5 + 1);
  assert.match(errorOf(() => run([{ op: "insert", node: { type: "path", width: 1, height: 1, paths: long } }])), /máximo 200000/);
  // Coordenadas fuera de rango: las rechaza el esquema tras convertir.
  assert.match(errorOf(() => run([{ op: "insert", node: { type: "path", paths: "M0 0 L1000000 0" } }])), /coordenada inválida/);
  // Un d en un tipo que no es path: la clave sigue sin valer.
  const doc = shapes();
  assert.match(errorOf(() => run([{ op: "update", id: "a", props: { paths: "M0 0 L1 1" } }], doc)), /"paths" solo vale en nodos path/);
});

// ---------- claves por tipo en update y overrides ----------

test("update: vectorPropProblem en vectores y en otros tipos", () => {
  const base = run([
    { op: "insert", node: { type: "star", id: "s", width: 50, height: 50 } },
    { op: "insert", node: { type: "path", id: "p", paths: TRIANGLE } },
  ]).doc;
  assert.match(errorOf(() => run([{ op: "update", id: "s", props: { layout: "horizontal" } }], base)), /^op\[0\]: props: un star no admite "layout": los vectores no tienen auto layout ni hijos$/);
  assert.match(errorOf(() => run([{ op: "update", id: "p", props: { width: "fill" } }], base)), /width: un path necesita un número/);
  assert.match(errorOf(() => run([{ op: "update", id: "s", props: { radius: [1, 2, 3, 4] } }], base)), /un star admite un solo radio/);
  assert.match(errorOf(() => run([{ op: "update", id: "p", props: { paths: null } }], base)), /un path necesita "paths"/);
  assert.match(errorOf(() => run([{ op: "update", id: "a", props: { pointCount: 5 } }], shapes())), /"pointCount" solo vale en nodos polygon y star/);
  // null limpia y se acepta.
  const ok = run([{ op: "update", id: "s", props: { innerRadius: 0.5, layout: null } }], base).doc;
  assert.equal(node(ok, "s").innerRadius, 0.5);
});

test("overrides: claves por tipo del destino (insert, update y duplicate)", () => {
  const comp = run([
    { op: "insert", node: { type: "frame", id: "cmp", reusable: true, width: 40, height: 40, children: [{ type: "path", id: "cmp-icon", width: 24, height: 24, paths: TRIANGLE }, { type: "text", id: "cmp-t", text: "Hola" }] } },
    { op: "insert", node: { type: "instance", id: "i1", ref: "cmp" } },
  ]).doc;
  assert.match(errorOf(() => run([{ op: "update", id: "i1/cmp-icon", props: { text: "x" } }], comp)), /^op\[0\]: props: un path no admite "text"/);
  assert.match(errorOf(() => run([{ op: "update", id: "i1/cmp-t", props: { fillRule: "evenodd" } }], comp)), /^op\[0\]: props: "fillRule" solo vale en nodos path$/);
  assert.match(
    errorOf(() => run([{ op: "insert", node: { type: "instance", ref: "cmp", overrides: { "cmp-icon": { layout: "horizontal" } } } }], comp)),
    /^op\[0\]: overrides\.cmp-icon: un path no admite "layout"/,
  );
  assert.match(errorOf(() => run([{ op: "duplicate", id: "i1", props: { overrides: { "cmp-icon": { text: "x" } } } }], comp)), /overrides\.cmp-icon: un path no admite "text"/);
  const ok = run([{ op: "update", id: "i1/cmp-icon", props: { fillRule: "evenodd", strokeCap: "round" } }], comp).doc;
  assert.deepEqual(node(ok, "i1").overrides?.["cmp-icon"], { fillRule: "evenodd", strokeCap: "round" });
});

// ---------- normalizeVectors ----------

test("normalizeVectors: viewBox y tamaño por defecto", () => {
  const { doc } = run([
    { op: "insert", node: { type: "path", id: "sized", width: 48, height: 48, paths: TRIANGLE } },
    { op: "insert", node: { type: "path", id: "free", paths: TRIANGLE } },
    { op: "insert", node: { type: "path", id: "half", width: 30, paths: TRIANGLE } },
    { op: "insert", node: { type: "polygon", id: "pg" } },
    { op: "insert", node: { type: "star", id: "st", width: 40 } },
    { op: "insert", node: { type: "frame", id: "f", width: 100, height: 100, children: [{ type: "path", id: "nested", paths: "M5 5 L15 5" }] } },
  ]);
  assert.deepEqual([node(doc, "sized").viewBox, node(doc, "sized").width, node(doc, "sized").height], [[0, 0, 48, 48], 48, 48]);
  assert.deepEqual([node(doc, "free").viewBox, node(doc, "free").width, node(doc, "free").height], [[2, 2, 20, 20], 20, 20]);
  assert.deepEqual([node(doc, "half").viewBox, node(doc, "half").width, node(doc, "half").height], [[2, 2, 20, 20], 30, 20]);
  assert.deepEqual([node(doc, "pg").width, node(doc, "pg").height, node(doc, "pg").viewBox], [100, 100, undefined]);
  assert.deepEqual([node(doc, "st").width, node(doc, "st").height], [40, 100]);
  // Línea horizontal: un eje del viewBox mide 0.
  assert.deepEqual([node(doc, "nested").viewBox, node(doc, "nested").height], [[5, 5, 10, 0], 0]);
});

test("normalizeVectors: subtrayectos de un punto fuera, con aviso; sin ninguno válido, error de la op", () => {
  const { doc, warnings } = run([
    { op: "insert", node: { type: "rect", id: "r", width: 1, height: 1 } },
    { op: "insert", node: { type: "path", id: "p", name: "Pluma", paths: [{ points: [{ x: 0, y: 0 }] }, { points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] }] } },
  ]);
  assert.equal(node(doc, "p").paths!.length, 1);
  assert.ok(warnings.includes('path "Pluma": se quitó un subtrayecto de un solo punto'), warnings.join("\n"));
  assert.equal(
    errorOf(() => run([
      { op: "insert", node: { type: "rect", width: 1, height: 1 } },
      { op: "insert", node: { type: "path", id: "q", paths: "M3 3" } },
    ])),
    'op[1]: path "q": un path necesita al menos un subtrayecto con 2 puntos',
  );
  // Un update posterior que deja un subtrayecto de un punto: también.
  const base = run([{ op: "insert", node: { type: "path", id: "p", paths: TRIANGLE } }]).doc;
  assert.match(errorOf(() => run([{ op: "update", id: "p", props: { paths: [{ points: [{ x: 1, y: 1 }] }] } }], base)), /^op\[0\]: path "p": un path necesita al menos/);
});

test("normalizeVectors: un documento sin vectores no cambia", () => {
  const doc = shapes();
  const { doc: next, warnings } = run([{ op: "update", id: "a", props: { x: 10 } }], doc);
  const strip = (d: JavDocument) => JSON.stringify({ ...d, meta: { ...d.meta, updatedAt: "" } });
  const expected = structuredClone(doc);
  node(expected, "a").x = 10;
  assert.equal(strip(next), strip(expected));
  assert.deepEqual(warnings, []);
});

test("update de W/H con viewBox estira sin tocar paths", () => {
  const base = run([{ op: "insert", node: { type: "path", id: "p", width: 24, height: 24, paths: TRIANGLE } }]).doc;
  const before = structuredClone(node(base, "p").paths);
  const { doc } = run([{ op: "update", id: "p", props: { width: 48, height: 12 } }], base);
  assert.deepEqual(node(doc, "p").paths, before);
  assert.deepEqual(node(doc, "p").viewBox, [0, 0, 24, 24]);
  assert.deepEqual([node(doc, "p").width, node(doc, "p").height], [48, 12]);
});

// ---------- Escala, constraints y grupos no tocan paths ----------

test("Escala, constraints y grupos con un path no tocan paths ni viewBox", () => {
  const base = run([
    { op: "insert", node: { type: "path", id: "p", x: 10, y: 10, width: 24, height: 24, paths: TRIANGLE, stroke: { color: "#000000", width: 2 } } },
    { op: "insert", node: { type: "frame", id: "f", width: 200, height: 200, children: [{ type: "path", id: "fp", x: 20, y: 20, width: 40, height: 40, paths: TRIANGLE, constraintX: "scale", constraintY: "scale" }] } },
  ]).doc;
  const scaled = scaleNodeProps(base, node(base, "p"), 2, {}).props;
  assert.equal(scaled.width, 48);
  assert.equal("paths" in scaled || "viewBox" in scaled, false);

  const patches = constraintPatches(base, "f", { w: 200, h: 200 }, { w: 400, h: 100 }, () => null);
  assert.deepEqual(patches.fp, { x: 40, y: 10, width: 80, height: 20 });

  const before = structuredClone(node(base, "p").paths);
  const grouped = run([
    { op: "insert", node: { type: "group", id: "g", x: 0, y: 0, children: [] }, as: "g" },
    { op: "move", id: "p", parent: "@g" },
    { op: "update", id: "p", props: { x: 30 } },
  ], base).doc;
  assert.deepEqual(node(grouped, "p").paths, before);
  assert.deepEqual(node(grouped, "p").viewBox, [0, 0, 24, 24]);
  assert.equal(node(grouped, "g").x, 30);
});

// ---------- op boolean ----------

test("boolean: une con @alias en un lote, borra operandos e inserta en el sitio del de arriba", () => {
  const base = shapes();
  const { doc, bindings, entries, changed } = run([
    { op: "insert", node: { type: "rect", x: 50, y: 0, width: 100, height: 50, fill: "#00FF00" }, as: "extra" },
    { op: "boolean", operation: "union", ids: ["a", "@extra", "b"], as: "u" },
  ], base);
  const roots = doc.pages[0].children.map((n) => n.id);
  assert.equal(roots.includes("a") || roots.includes("b") || roots.includes(bindings.extra!), false);
  const u = node(doc, bindings.u!);
  assert.equal(u.type, "path");
  assert.equal(u.name, "Unión");
  assert.equal(u.fill, "#FF0000"); // el de abajo
  assert.equal(u.fillRule, "evenodd");
  assert.deepEqual([u.x, u.y, u.width, u.height], [0, 0, 150, 150]);
  // El resultado queda donde estaba el de arriba (el insertado): antes de la elipse no, tras ella.
  assert.deepEqual(roots.slice(-2), ["c", bindings.u]);
  assert.ok(changed.includes(bindings.u!));
  const { summary } = describeBatch(doc, entries, bindings);
  assert.equal(summary[1], `Unión de 3 capas → «Unión» (${bindings.u})`);
  assert.equal(describeBatch(doc, entries, bindings, { ids: false }).summary[1], "Unión de 3 capas → «Unión»");
});

test("boolean: nombre propio, resta y operación inválida", () => {
  const { doc } = run([{ op: "boolean", operation: "subtract", ids: ["b", "a"], name: "Mordida", as: "r" }], shapes());
  const r = node(doc, doc.pages[0].children.find((n) => n.name === "Mordida")!.id);
  assert.equal(r.fill, "#FF0000");
  assert.match(errorOf(() => run([{ op: "boolean", operation: "merge" as never, ids: ["a", "b"] }], shapes())), /^op\[0\]: boolean necesita "operation"/);
  assert.match(errorOf(() => run([{ op: "boolean", operation: "union", ids: "a" as never }], shapes())), /boolean necesita/);
});

test("boolean: errores de booleanProblem y de la operación con el prefijo de la op", () => {
  const doc = shapes();
  assert.equal(errorOf(() => run([{ op: "boolean", operation: "union", ids: ["a"] }], doc)), "op[0]: Elige al menos dos formas");
  assert.equal(errorOf(() => run([{ op: "update", id: "a", props: { x: 0 } }, { op: "boolean", operation: "intersect", ids: ["a", "c"] }], doc)), "op[1]: La intersección está vacía: las formas no se tocan");
  assert.equal(errorOf(() => run([{ op: "update", id: "b", props: { locked: true } }, { op: "boolean", operation: "union", ids: ["a", "b"] }], doc)), "op[1]: Hay capas bloqueadas");
  assert.equal(errorOf(() => run([{ op: "boolean", operation: "union", ids: ["a", "@nada"] }], doc)), 'op[0]: alias "@nada" no definido en este lote');
});

test("boolean: dentro de un grupo, el grupo se recalcula", () => {
  const base = run([
    { op: "insert", node: { type: "group", id: "g", x: 100, y: 100, children: [
      { type: "rect", id: "a", x: 0, y: 0, width: 10, height: 10 },
      { type: "rect", id: "b", x: 5, y: 0, width: 10, height: 10 },
      { type: "text", id: "t", x: 0, y: 50, text: "hola" },
    ] } },
  ]).doc;
  const { doc, bindings } = run([{ op: "boolean", operation: "union", ids: ["a", "b"], as: "u" }], base);
  assert.deepEqual(node(doc, "g").children!.map((n) => n.id), [bindings.u, "t"]);
  assert.deepEqual([node(doc, bindings.u!).x, node(doc, bindings.u!).width], [0, 15]);
});

test("boolean: un ⌘Z del store devuelve los operandos", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-bool-"));
  try {
    const store = new DocStore(dir);
    await store.init();
    const id = await store.create("Prueba", "blank");
    const seeded = applyOps(await store.get(id), [
      { op: "insert", node: { type: "rect", id: "a", x: 0, y: 0, width: 100, height: 100 } },
      { op: "insert", node: { type: "ellipse", id: "b", x: 50, y: 50, width: 100, height: 100 } },
    ]);
    await store.commit(id, seeded.doc, { agent: "Tú", summary: "", nodeIds: [] });
    const result = applyOps(await store.get(id), [{ op: "boolean", operation: "subtract", ids: ["a", "b"] }]);
    await store.commit(id, result.doc, { agent: "Tú", summary: "", nodeIds: result.changed });
    assert.equal(locate(await store.get(id), "a"), null);
    assert.equal(store.undo(id, "Tú"), true);
    const back = await store.get(id);
    assert.deepEqual(back.pages[0].children.map((n) => n.id), ["a", "b"]);
    await store.flush();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
