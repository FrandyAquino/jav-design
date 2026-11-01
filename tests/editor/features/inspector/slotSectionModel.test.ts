import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import { locate } from "../../../../src/core/model/tree.ts";
import type { JavDocument } from "../../../../src/core/model/types.ts";
import { applyOps } from "../../../../src/core/operations/ops.ts";
import type { Op } from "../../../../src/core/operations/ops.ts";
import { hugPatch, removeSlotBlocker } from "../../../../src/editor/state/slotActions.ts";
import { slotSectionModel, withSuggested, withoutSuggested, type SlotSectionModel } from "../../../../src/editor/features/inspector/slotSectionModel.ts";

const run = (doc: JavDocument, ops: Op[]) => applyOps(doc, ops).doc;

/** Componente «Tarjeta» con un cuerpo y un pie, otro componente «Fila» y dos instancias de Tarjeta. */
function fixture(): JavDocument {
  return run(blankDocument("Prueba"), [
    {
      op: "insert",
      parent: null,
      node: {
        id: "card",
        type: "frame",
        name: "Tarjeta",
        reusable: true,
        layout: "vertical",
        children: [
          { id: "card-title", type: "frame", name: "Título", width: 100, height: 20 },
          { id: "card-body", type: "frame", name: "Cuerpo", width: "fill", height: 80 },
          { id: "card-foot", type: "frame", name: "Pie", width: "fill", height: 40 },
        ],
      },
    },
    { op: "insert", parent: null, node: { id: "row", type: "frame", name: "Fila", reusable: true, width: 100, height: 20 } },
    { op: "insert", parent: null, node: { id: "other", type: "frame", name: "Otro", reusable: true, width: 100, height: 20 } },
    { op: "insert", parent: null, node: { id: "c1", type: "instance", ref: "card" } },
    { op: "insert", parent: null, node: { id: "c2", type: "instance", ref: "card" } },
    { op: "insert", parent: null, node: { id: "plain", type: "frame", name: "Suelto", width: 50, height: 50 } },
  ]);
}

const withBody = (doc: JavDocument, props: Record<string, unknown> = {}) =>
  run(doc, [{ op: "update", id: "card-body", props: { slot: {}, ...props } }]);

function kind<K extends SlotSectionModel["kind"]>(m: SlotSectionModel | null, k: K): Extract<SlotSectionModel, { kind: K }> {
  assert.ok(m, "hay sección");
  assert.equal(m.kind, k);
  return m as Extract<SlotSectionModel, { kind: K }>;
}

test("fuera de un componente y en su raíz no hay sección", () => {
  const doc = fixture();
  assert.equal(slotSectionModel(doc, "plain"), null);
  assert.equal(slotSectionModel(doc, "card"), null, "la raíz del componente no puede ser slot");
  assert.equal(slotSectionModel(doc, "no-existe"), null);
});

test("caso 1: frame de un componente sin slot ofrece «Convertir en slot»", () => {
  const m = kind(slotSectionModel(fixture(), "card-body"), "convert");
  assert.equal(m.title, "Slot");
  assert.equal(m.note, "Cada instancia pondrá aquí su propio contenido.");
  assert.equal(m.problem, null);
});

test("caso 1: con hijos no se muestra la sección (el menú contextual sí explica el motivo)", () => {
  const doc = run(fixture(), [{ op: "insert", parent: "card-foot", node: { id: "x", type: "rect", width: 5, height: 5 } }]);
  assert.equal(slotSectionModel(doc, "card-foot"), null);
});

test("caso 2: sugerido de un componente que ya no existe", () => {
  const doc = withBody(fixture());
  // Mutación directa: el servidor no deja sugerir lo que no existe, pero un componente puede borrarse después.
  locate(doc, "card-body")!.node.slot = { suggested: ["row-borrado"] };
  const m = kind(slotSectionModel(doc, "card-body"), "slot");
  assert.deepEqual(m.suggested, [{ id: "row-borrado", name: "Componente eliminado", missing: true }]);
});

test("caso 2: frame slot del componente, sin sugeridos", () => {
  const doc = withBody(fixture());
  const m = kind(slotSectionModel(doc, "card-body"), "slot");
  assert.equal(m.note, "Las instancias rellenan «Cuerpo» con su contenido.");
  assert.deepEqual(m.suggested, []);
  // Ni el propio componente: Fila y Otro.
  assert.deepEqual(m.choices.map((c) => c.id), ["row", "other"]);
  assert.equal(m.addBlocker, null);
  assert.equal(m.removeBlocker, null);
});

test("caso 2: sugeridos con nombre, y no se ofrecen otra vez", () => {
  const doc = run(fixture(), [{ op: "update", id: "card-body", props: { slot: { suggested: ["row"] } } }]);
  const m = kind(slotSectionModel(doc, "card-body"), "slot");
  assert.deepEqual(m.suggested, [{ id: "row", name: "Fila", missing: false }]);
  assert.deepEqual(m.choices.map((c) => c.id), ["other"]);
});

test("caso 2: sin más componentes, «Añadir sugerido» se bloquea con motivo", () => {
  const doc = run(fixture(), [
    { op: "delete", id: "row" },
    { op: "delete", id: "other" },
  ]);
  const m = kind(slotSectionModel(withBody(doc), "card-body"), "slot");
  assert.equal(m.addBlocker, "No hay más componentes en el documento");
});

test("caso 2: con 8 sugeridos el límite manda", () => {
  const ops: Op[] = [];
  const ids: string[] = [];
  for (let i = 0; i < 8; i++) {
    ids.push(`k${i}`);
    ops.push({ op: "insert", parent: null, node: { id: `k${i}`, type: "frame", name: `K${i}`, reusable: true, width: 10, height: 10 } });
  }
  const doc = run(run(fixture(), ops), [{ op: "update", id: "card-body", props: { slot: { suggested: ids } } }]);
  const m = kind(slotSectionModel(doc, "card-body"), "slot");
  assert.equal(m.addBlocker, "Máximo 8 sugeridos");
  assert.deepEqual(withSuggested(ids, "row"), ids, "no pasa de 8");
});

test("withSuggested / withoutSuggested", () => {
  assert.deepEqual(withSuggested(["a"], "b"), ["a", "b"]);
  assert.deepEqual(withSuggested(["a"], "a"), ["a"]);
  assert.deepEqual(withoutSuggested(["a", "b"], "a"), ["b"]);
});

test("«Quitar slot» se bloquea si una instancia tiene contenido, con el motivo exacto", () => {
  const base = withBody(fixture());
  const one = run(base, [{ op: "insert", parent: "c1/card-body", node: { id: "r1", type: "instance", ref: "row" } }]);
  const slot = one.pages[0].children.find((n) => n.id === "card")!.children!.find((n) => n.id === "card-body")!;
  assert.equal(removeSlotBlocker(one, slot), "1 instancia tiene contenido en «Cuerpo»; vacíala antes");
  const two = run(one, [{ op: "insert", parent: "c2/card-body", node: { id: "r2", type: "instance", ref: "row" } }]);
  assert.equal(removeSlotBlocker(two, slot), "2 instancias tienen contenido en «Cuerpo»; vacíalas antes");
  assert.equal(kind(slotSectionModel(two, "card-body"), "slot").removeBlocker, "2 instancias tienen contenido en «Cuerpo»; vacíalas antes");
  assert.equal(removeSlotBlocker(base, slot), null);
});

test("caso 3: instancia con una fila por slot, estado y menús", () => {
  let doc = run(fixture(), [{ op: "update", id: "card-body", props: { slot: { suggested: ["row"] } } }]);
  doc = run(doc, [{ op: "update", id: "card-foot", props: { slot: {} } }]);
  let m = kind(slotSectionModel(doc, "c1"), "instance");
  assert.equal(m.title, "Slots");
  assert.deepEqual(m.rows.map((r) => [r.ref, r.name, r.status]), [
    ["c1/card-body", "Cuerpo", "Vacío"],
    ["c1/card-foot", "Pie", "Vacío"],
  ]);
  const body = m.rows[0];
  assert.deepEqual(body.suggested.map((c) => c.id), ["row"]);
  // «Todos»: sin el componente de la instancia ni lo ya sugerido.
  assert.deepEqual(body.all.map((c) => c.id), ["other"]);
  assert.deepEqual(m.rows[1].suggested, []);
  assert.deepEqual(m.rows[1].all.map((c) => c.id), ["row", "other"]);
  assert.equal(body.blocker, null);
  assert.equal(m.orphans, null);

  doc = run(doc, [
    { op: "insert", parent: "c1/card-body", node: { id: "r1", type: "instance", ref: "row" } },
    { op: "insert", parent: "c1/card-body", node: { id: "r2", type: "instance", ref: "row" } },
  ]);
  m = kind(slotSectionModel(doc, "c1"), "instance");
  assert.equal(m.rows[0].status, "2 capas");
  assert.equal(m.rows[0].count, 2);
  // La otra instancia sigue vacía.
  assert.equal(kind(slotSectionModel(doc, "c2"), "instance").rows[0].status, "Vacío");
  doc = run(doc, [{ op: "delete", id: "r2" }]);
  assert.equal(kind(slotSectionModel(doc, "c1"), "instance").rows[0].status, "1 capa");
});

test("caso 3: sin componentes que insertar, la fila lo explica", () => {
  let doc = run(fixture(), [
    { op: "delete", id: "row" },
    { op: "delete", id: "other" },
  ]);
  doc = withBody(doc);
  const m = kind(slotSectionModel(doc, "c1"), "instance");
  assert.equal(m.rows[0].blocker, "No hay componentes en el documento");
});

test("instancia de un componente sin slots: sin sección", () => {
  assert.equal(slotSectionModel(run(fixture(), [{ op: "insert", parent: null, node: { id: "ir", type: "instance", ref: "row" } }]), "ir"), null);
});

test("caso 3: contenido huérfano tras borrar el slot", () => {
  let doc = withBody(fixture());
  doc = run(doc, [
    { op: "insert", parent: "c1/card-body", node: { id: "r1", type: "instance", ref: "row" } },
    { op: "insert", parent: "c1/card-body", node: { id: "r2", type: "instance", ref: "row" } },
  ]);
  doc = run(doc, [{ op: "delete", id: "card-body" }]);
  const m = kind(slotSectionModel(doc, "c1"), "instance");
  assert.deepEqual(m.rows, []);
  assert.deepEqual(m.orphans, { ids: ["r1", "r2"], label: "2 capas fuera de slot" });
});

test("caso 4: slot interno de una instancia", () => {
  let doc = withBody(fixture());
  doc = run(doc, [{ op: "update", id: "card-foot", props: { slot: {} } }]);
  const m = kind(slotSectionModel(doc, "c1/card-body"), "instance");
  assert.equal(m.title, "Slot «Cuerpo»");
  assert.deepEqual(m.rows.map((r) => r.ref), ["c1/card-body"]);
  assert.equal(m.orphans, null);
  // Un interno que no es slot, o un slot inexistente: nada.
  assert.equal(slotSectionModel(doc, "c1/card-title"), null);
  assert.equal(slotSectionModel(doc, "c1/nada"), null);
});

test("hugPatch: solo los ejes hug, con medida y mínimo 48", () => {
  const node = { id: "s", type: "frame", layout: "vertical" } as Parameters<typeof hugPatch>[0];
  assert.deepEqual(hugPatch(node, { w: 120.4, h: 10 }), { width: 120, height: 48 });
  assert.deepEqual(hugPatch({ ...node, width: "fill" }, { w: 120, h: 70.6 }), { height: 71 });
  assert.deepEqual(hugPatch({ ...node, width: 200, height: 40 }, { w: 1, h: 1 }), {});
  // Sin layout el frame mide 100 por defecto: nada que fijar.
  assert.deepEqual(hugPatch({ id: "s", type: "frame" } as Parameters<typeof hugPatch>[0], { w: 0, h: 0 }), {});
});
