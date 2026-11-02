import assert from "node:assert/strict";
import { test } from "node:test";
import { breakComponentCycles, componentCycles } from "../../../src/core/model/componentCycles.ts";
import { JavValidationError, repairDocument, validateDocument } from "../../../src/core/model/schema.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode, JavPage } from "../../../src/core/model/types.ts";

const comp = (id: string, children: JavNode[] = []): JavNode => ({ id, type: "frame", reusable: true, width: 10, height: 10, children });
const inst = (id: string, ref: string, extra: Partial<JavNode> = {}): JavNode => ({ id, type: "instance", ref, ...extra });
const page = (children: JavNode[]): JavPage[] => [{ id: "p1", name: "Página 1", children }];

function docWith(children: JavNode[]): JavDocument {
  const d = starterDocument();
  d.pages = page(children);
  return JSON.parse(JSON.stringify(d)) as JavDocument;
}

test("componentCycles: sin ciclos (anidadas normales e instancias fuera de componentes) → vacío", () => {
  const pages = page([comp("a", [inst("a-b", "b")]), comp("b", [{ id: "b-t", type: "text", text: "x" }]), inst("i", "a")]);
  assert.deepEqual(componentCycles(pages), []);
});

test("componentCycles: un componente con una instancia de sí mismo (también dentro de otro nodo)", () => {
  const cycles = componentCycles(page([comp("s", [{ id: "s-f", type: "frame", children: [inst("s-i", "s")] }])]));
  assert.equal(cycles.length, 1);
  assert.deepEqual({ ...cycles[0] }, { instanceId: "s-i", component: "s", ref: "s", path: ["s"] });
});

test("componentCycles: ciclo mutuo y de tres; quitar las instancias señaladas deja el grafo sin ciclos", () => {
  const pages = page([comp("s", [inst("s-t", "t")]), comp("t", [inst("t-u", "u")]), comp("u", [inst("u-s", "s"), inst("u-s2", "s")])]);
  const cycles = componentCycles(pages);
  assert.deepEqual(cycles.map((c) => c.instanceId).sort(), ["u-s", "u-s2"]);
  assert.deepEqual(cycles[0]!.path, ["s", "t", "u"]);
  const dropped = breakComponentCycles(pages);
  assert.deepEqual(dropped.sort(), ["u-s.ref", "u-s2.ref"]);
  assert.deepEqual(componentCycles(pages), []);
  const u = pages[0]!.children[2]!.children![0]!;
  assert.equal(u.type, "frame");
  assert.equal(u.ref, undefined);
});

test("validateDocument rechaza un documento con un ciclo de componentes; repairDocument lo corta y valida", () => {
  const raw = docWith([comp("s", [inst("s-t", "t", { overrides: { "t-x": { name: "y" } } })]), comp("t", [inst("t-s", "s")])]);
  assert.throws(() => validateDocument(JSON.parse(JSON.stringify(raw)), "hostil.jav"), (e: unknown) => e instanceof JavValidationError && /ciclo de componentes/.test(e.message));
  const dropped = repairDocument(raw);
  assert.ok(dropped.some((d) => d.endsWith(".ref")));
  const doc = validateDocument(raw, "hostil.jav");
  assert.deepEqual(componentCycles(doc.pages), []);
});

test("repairDocument: la instancia cíclica pasa a frame y su contenido de slot pierde slotOf", () => {
  const raw = docWith([comp("s", [inst("s-i", "s", { children: [{ id: "c", type: "text", text: "x", slotOf: "s-body" }] })])]);
  repairDocument(raw);
  const node = locate(raw, "s-i")!.node;
  assert.equal(node.type, "frame");
  assert.equal(locate(raw, "c")!.node.slotOf, undefined);
  validateDocument(raw);
});

test("applyOps rechaza el lote que crea un ciclo: insertar una instancia dentro de su componente", () => {
  const base = applyOps(starterDocument(), [{ op: "insert", node: { type: "frame", id: "s", reusable: true, width: 10, height: 10 } }]).doc;
  assert.throws(() => applyOps(base, [{ op: "insert", parent: "s", node: { type: "instance", id: "si", ref: "s" } }]), /ciclo de componentes/);
});

test("applyOps rechaza el lote que crea un ciclo mutuo moviendo una instancia", () => {
  const base = applyOps(starterDocument(), [
    { op: "insert", node: { type: "frame", id: "s", reusable: true, width: 10, height: 10, children: [{ type: "instance", id: "st", ref: "t" }] } },
    { op: "insert", node: { type: "frame", id: "t", reusable: true, width: 10, height: 10 } },
    { op: "insert", node: { type: "instance", id: "loose", ref: "s" } },
  ]).doc;
  assert.throws(() => applyOps(base, [{ op: "move", id: "loose", parent: "t" }]), /ciclo de componentes/);
  // Fuera de los componentes, la misma instancia es válida.
  assert.doesNotThrow(() => applyOps(base, [{ op: "move", id: "loose", parent: null }]));
});
