import assert from "node:assert/strict";
import { test } from "node:test";
import { describeBatch } from "../../../src/core/operations/batchReport.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

/** Documento inicial con un grupo libre `g` (en 100, 100) con dos rectángulos y un texto suelto `t`. */
function withGroup(): JavDocument {
  return applyOps(starterDocument(), [
    {
      op: "insert",
      node: {
        type: "group",
        id: "g",
        name: "G",
        x: 100,
        y: 100,
        children: [
          { type: "rect", id: "a", x: 0, y: 0, width: 10, height: 10 },
          { type: "rect", id: "b", x: 20, y: 30, width: 10, height: 10 },
        ],
      },
    },
    { op: "insert", node: { type: "text", id: "t", text: "hola", x: 500, y: 500 } },
  ]).doc;
}

const node = (doc: JavDocument, id: string): JavNode | undefined => locate(doc, id)?.node;
const childIds = (doc: JavDocument, id: string) => node(doc, id)?.children?.map((c) => c.id);

test("insert dentro de un grupo", () => {
  const { doc, entries, bindings } = applyOps(withGroup(), [
    { op: "insert", parent: "g", node: { type: "ellipse", id: "e", x: 5, y: 5, width: 4, height: 4 } },
  ]);
  assert.deepEqual(childIds(doc, "g"), ["a", "b", "e"]);
  const { summary, created } = describeBatch(doc, entries, bindings);
  assert.equal(summary[0], "insertó elipse (e) en grupo «G» (g)");
  assert.match(created, /^e · elipse$/m);
});

test("un grupo insertado sin hijos se borra al final del lote con aviso", () => {
  const { doc, warnings, changed } = applyOps(starterDocument(), [{ op: "insert", node: { type: "group", id: "v", name: "Vacío" } }]);
  assert.equal(node(doc, "v"), undefined);
  assert.ok(changed.includes("v"));
  assert.ok(warnings.includes('grupo "Vacío" vacío: se borró'));
});

test("move a un grupo", () => {
  const { doc } = applyOps(withGroup(), [{ op: "move", id: "t", parent: "g", index: 0 }]);
  assert.deepEqual(childIds(doc, "g"), ["t", "a", "b"]);
});

test("update de un grupo con una prop no admitida es error del lote y no cambia nada", () => {
  const before = withGroup();
  const snapshot = structuredClone(before);
  assert.throws(
    () => applyOps(before, [{ op: "update", id: "g", props: { width: 10 } }]),
    (err: Error) =>
      err.message.includes('props: un grupo no admite "width": su caja es la de sus hijos; usa un frame si necesitas fondo, borde, tamaño o auto layout'),
  );
  assert.deepEqual(before, snapshot);
});

test("update de un grupo con null en una prop no admitida se acepta", () => {
  const { doc } = applyOps(withGroup(), [{ op: "update", id: "g", props: { width: null, opacity: 0.5 } }]);
  assert.equal(node(doc, "g")?.opacity, 0.5);
  assert.equal(node(doc, "g")?.width, undefined);
});

test("duplicate con props no admitidas en un grupo es error", () => {
  assert.throws(
    () => applyOps(withGroup(), [{ op: "duplicate", id: "g", props: { fill: "#f00" } }]),
    /props: un grupo no admite "fill"/,
  );
});

test("mover el último hijo fuera borra el grupo y avisa", () => {
  const start = applyOps(withGroup(), [{ op: "delete", id: "b" }]).doc;
  const { doc, warnings, changed } = applyOps(start, [{ op: "move", id: "a" }]);
  assert.equal(node(doc, "g"), undefined);
  assert.ok(node(doc, "a"));
  assert.ok(changed.includes("g"));
  assert.ok(warnings.includes('grupo "G" vacío: se borró'));
});

test("normaliza el grupo tras mover un hijo a x −30", () => {
  const { doc, changed } = applyOps(withGroup(), [{ op: "update", id: "a", props: { x: -30 } }]);
  // Mín x de los hijos = −30 → hijos +30, grupo −30; nada se mueve en pantalla.
  assert.equal(node(doc, "g")?.x, 70);
  assert.equal(node(doc, "g")?.y, 100);
  assert.equal(node(doc, "a")?.x, 0);
  assert.equal(node(doc, "b")?.x, 50);
  assert.equal(node(doc, "b")?.y, 30);
  for (const id of ["g", "a", "b"]) assert.ok(changed.includes(id), id);
});

test("insert en un text: solo los frames y los grupos contienen hijos", () => {
  assert.throws(
    () => applyOps(withGroup(), [{ op: "insert", parent: "t", node: { type: "rect" } }]),
    /"t" es text; solo los frames y los grupos contienen hijos/,
  );
});

test("lote sin grupos: ninguna normalización ni aviso", () => {
  const ops: Op[] = [{ op: "insert", node: { type: "rect", id: "r", x: -5, y: -5 } }];
  const { doc, warnings, changed } = applyOps(starterDocument(), ops);
  assert.equal(node(doc, "r")?.x, -5);
  assert.deepEqual(warnings, []);
  assert.deepEqual(changed, ["r"]);
});

/** Componente `c` con un grupo `cg` dentro, instancia `i` y un frame `w` que contiene otra instancia `wi`. */
function withGroupComponent(): JavDocument {
  return applyOps(starterDocument(), [
    {
      op: "insert",
      node: {
        type: "frame", id: "c", name: "C", reusable: true, x: 0, y: 2000, width: 100, height: 100,
        children: [{ type: "group", id: "cg", name: "CG", children: [{ type: "rect", id: "cr", x: 0, y: 0, width: 10, height: 10 }] }],
      },
    },
    { op: "insert", node: { type: "instance", id: "i", ref: "c", x: 200, y: 2000 } },
    { op: "insert", node: { type: "frame", id: "w", x: 400, y: 2000, width: 200, height: 200, children: [{ type: "instance", id: "wi", ref: "c", x: 0, y: 0 }] } },
  ]).doc;
}

test("override inst/hijo sobre un grupo: rechaza props no admitidas y acepta las del grupo", () => {
  const before = withGroupComponent();
  const snapshot = structuredClone(before);
  assert.throws(() => applyOps(before, [{ op: "update", id: "i/cg", props: { fill: "#f00" } }]), /props: un grupo no admite "fill"/);
  assert.deepEqual(before, snapshot);
  const { doc } = applyOps(before, [{ op: "update", id: "i/cg", props: { opacity: 0.5 } }]);
  assert.deepEqual(node(doc, "i")?.overrides, { cg: { opacity: 0.5 } });
  // Un hijo que no es grupo sigue admitiendo pintura.
  assert.doesNotThrow(() => applyOps(before, [{ op: "update", id: "i/cr", props: { fill: "#f00" } }]));
});

test("duplicate/repeat con overrides instancia/hijo sobre un grupo: error", () => {
  assert.throws(
    () => applyOps(withGroupComponent(), [{ op: "duplicate", id: "w", overrides: { "wi/cg": { width: 10 } } }]),
    /overrides\.wi\/cg: un grupo no admite "width"/,
  );
  assert.throws(
    () => applyOps(withGroupComponent(), [{ op: "repeat", id: "w", items: [{}, { overrides: { "wi/cg": { radius: 4 } } }] }]),
    /items\[1\]\.overrides\.wi\/cg: un grupo no admite "radius"/,
  );
  const { doc } = applyOps(withGroupComponent(), [{ op: "duplicate", id: "w", as: "d", overrides: { "wi/cg": { opacity: 0.3 } } }]);
  const copy = doc.pages[0].children.find((n) => n.id !== "w" && n.type === "frame" && n.children?.[0]?.type === "instance");
  assert.deepEqual(copy?.children?.[0]?.overrides, { cg: { opacity: 0.3 } });
});

test("repeat con props no admitidas sobre un grupo: error del lote", () => {
  assert.throws(() => applyOps(withGroup(), [{ op: "repeat", id: "g", items: [{ props: { x: 10 } }, { props: { fill: "#f00" } }] }]), /un grupo no admite "fill"/);
  assert.doesNotThrow(() => applyOps(withGroup(), [{ op: "repeat", id: "g", items: [{ props: { x: 300 } }] }]));
});

test("replace por un grupo con props no admitidas: error del lote y no cambia nada", () => {
  const before = withGroup();
  const snapshot = structuredClone(before);
  assert.throws(
    () => applyOps(before, [{ op: "replace", id: "t", node: { type: "group", fill: "#f00", children: [{ type: "rect", width: 4, height: 4 }] } }]),
    /un grupo no admite "fill"/,
  );
  assert.deepEqual(before, snapshot);
});

test("insert de un grupo con width por applyOps: error", () => {
  assert.throws(
    () => applyOps(starterDocument(), [{ op: "insert", node: { type: "group", width: 100, children: [{ type: "rect", width: 4, height: 4 }] } }]),
    /un grupo no admite "width"/,
  );
});
