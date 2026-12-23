import assert from "node:assert/strict";
import { test } from "node:test";
import { zoneViolations } from "../../../src/core/agents/zones.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { parseNodeInput, repairDocument } from "../../../src/core/model/schema.ts";
import { checkSlots } from "../../../src/core/model/slots.ts";
import { locate, walk } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { createRevertRecord, planRevert, recordCommit } from "../../../src/core/operations/revert.ts";

/** «Tarjeta» con slots «Cuerpo» (vertical) y «Acciones» (libre), «Simple» con un slot y «Fila» sin slots. */
function fixture(): JavDocument {
  return applyOps(blankDocument("Slots"), [
    { op: "insert", node: { type: "frame", id: "row", name: "Fila", reusable: true, x: 0, y: 2000, width: 200, height: 32, children: [{ type: "text", id: "row-label", text: "Fila" }] } },
    {
      op: "insert",
      node: {
        type: "frame",
        id: "card",
        name: "Tarjeta",
        reusable: true,
        width: 240,
        height: 300,
        layout: "vertical",
        children: [
          { type: "text", id: "card-title", text: "Título" },
          { type: "frame", id: "card-body", name: "Cuerpo", width: 240, height: 120, layout: "vertical", slot: { suggested: ["row"] } },
          { type: "frame", id: "card-actions", name: "Acciones", width: 240, height: 40, slot: {} },
          { type: "frame", id: "card-free", name: "Libre", width: 10, height: 10 },
        ],
      },
    },
    { op: "insert", node: { type: "frame", id: "single", name: "Simple", reusable: true, x: 600, width: 100, height: 100, children: [{ type: "frame", id: "single-body", name: "Hueco", width: 100, height: 100, slot: {} }] } },
    {
      op: "insert",
      node: {
        type: "frame",
        id: "screen",
        name: "Pantalla",
        x: 1000,
        width: 400,
        height: 800,
        children: [
          { type: "instance", id: "c1", ref: "card", x: 0, y: 0 },
          { type: "instance", id: "c2", ref: "card", x: 0, y: 400 },
          { type: "instance", id: "s1", ref: "single", x: 300, y: 0 },
          { type: "instance", id: "f1", ref: "row", x: 300, y: 200 },
        ],
      },
    },
    { op: "insert", parent: "c1/card-body", node: { type: "instance", id: "r1", ref: "row" } },
    { op: "insert", parent: "c1/card-actions", node: { type: "text", id: "a1", text: "OK", x: 4, y: 4 } },
    { op: "insert", parent: "c1/card-body", node: { type: "instance", id: "r2", ref: "row" } },
  ]).doc;
}

const node = (doc: JavDocument, id: string): JavNode | undefined => locate(doc, id)?.node;
const kids = (doc: JavDocument, id: string) => node(doc, id)?.children?.map((c) => `${c.id}:${c.slotOf ?? "-"}`);
const run = (ops: Op[], doc = fixture()) => applyOps(doc, ops);
const errorOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
  assert.fail("se esperaba un error");
};

// ---------- D2: tabla de reglas ----------

test("D2 · slot en algo que no es frame", () => {
  assert.equal(
    errorOf(() => run([{ op: "update", id: "card-title", props: { slot: {} } }])),
    'op[0]: slot: solo un frame puede ser slot (tipo "text")',
  );
  assert.equal(
    errorOf(() => run([{ op: "insert", parent: "card", node: { type: "rect", id: "rr", slot: {} } }])),
    'op[0]: slot: solo un frame puede ser slot (tipo "rect")',
  );
  assert.match(
    errorOf(() => run([{ op: "insert", parent: "card", node: { type: "group", slot: {}, children: [{ type: "rect", x: 0, y: 0, width: 4, height: 4 }] } }])),
    /slot: solo un frame puede ser slot \(tipo "group"\)$/,
  );
});

test("D2 · slot fuera de un componente o en su raíz", () => {
  const msg = (name: string) => `op[0]: slot: «${name}» no está dentro de un componente; un slot es un frame de dentro de un frame con "reusable": true`;
  assert.equal(errorOf(() => run([{ op: "update", id: "screen", props: { slot: {} } }])), msg("Pantalla"));
  assert.equal(errorOf(() => run([{ op: "update", id: "card", props: { slot: {} } }])), msg("Tarjeta"));
});

test("D2 · slot dentro de otro slot", () => {
  const doc = fixture();
  node(doc, "card-actions")!.children = [{ id: "inner", type: "frame", name: "Dentro", width: 5, height: 5, slot: {} }];
  const { errors } = checkSlots(doc, new Map([["inner", 2]]));
  assert.ok(errors.some((e) => e.opIndex === 2 && e.message === "slot: «Dentro» está dentro del slot «Acciones»; no se anidan slots"));
});

test("D2 · hijos en un slot del componente", () => {
  assert.equal(
    errorOf(() => run([{ op: "insert", parent: "card-body", node: { type: "text", text: "x" } }])),
    'op[0]: «Cuerpo» es un slot: déjalo vacío; su contenido lo pone cada instancia (insert con parent "<idInstancia>/card-body")',
  );
});

test("D2 · suggested con algo que no es componente o con el propio", () => {
  assert.equal(
    errorOf(() => run([{ op: "update", id: "card-body", props: { slot: { suggested: ["screen"] } } }])),
    'op[0]: slot.suggested: "screen" no es un componente (reusable: true)',
  );
  assert.equal(
    errorOf(() => run([{ op: "update", id: "card-body", props: { slot: { suggested: ["row", "card"] } } }])),
    "op[0]: slot.suggested: un slot no puede sugerir su propio componente («Tarjeta»)",
  );
  assert.equal(
    errorOf(() => run([{ op: "update", id: "card-body", props: { slot: { suggested: ["row", "row"] } } }])),
    'op[0]: slot.suggested: "row" está repetido',
  );
  assert.match(
    errorOf(() => run([{ op: "update", id: "card-body", props: { slot: { suggested: ["a", "b", "c", "d", "e", "f", "g", "h", "i"] } } }])),
    /máximo 8 componentes sugeridos/,
  );
  const { doc } = run([{ op: "update", id: "card-body", props: { slot: { suggested: ["row", "single"] } } }]);
  assert.deepEqual(node(doc, "card-body")?.slot, { suggested: ["row", "single"] });
});

test("D2 · hijo de instancia sin slot válido (tocado)", () => {
  assert.equal(
    errorOf(() => run([{ op: "update", id: "a1", props: { slotOf: "nope" } }])),
    'op[0]: «a1» está dentro de la instancia «c1» sin un slot válido; usa parent "c1/card-body" (slots: card-body, card-actions)',
  );
  assert.equal(
    errorOf(() => run([{ op: "insert", parent: "f1", node: { type: "text", text: "x" } }])),
    "op[0]: «Fila» no tiene slots: sus instancias no admiten contenido propio",
  );
  assert.equal(
    errorOf(() => run([{ op: "insert", parent: "f1/row-label", node: { type: "text", text: "x" } }])),
    "op[0]: «Fila» no tiene slots: sus instancias no admiten contenido propio",
  );
});

test("D2 · slotOf fuera de una instancia: aviso y se borra", () => {
  const { doc, warnings } = run([{ op: "insert", parent: "screen", node: { type: "text", id: "loose", name: "Suelto", text: "x", slotOf: "card-body" } }]);
  assert.ok(warnings.includes("slotOf ignorado en «Suelto»: no está dentro de una instancia"));
  assert.equal(node(doc, "loose")?.slotOf, undefined);
});

test("D2 · contenido huérfano al borrar o quitar el slot: aviso y contenido conservado", () => {
  const removed = run([{ op: "delete", id: "card-actions" }]);
  assert.ok(removed.warnings.includes('«c1» tiene 1 capa en un slot que ya no existe ("card-actions"): no se ven; muévelas o bórralas'));
  assert.deepEqual(kids(removed.doc, "c1"), ["r1:card-body", "r2:card-body", "a1:card-actions"]);

  const unset = run([{ op: "update", id: "card-body", props: { slot: null } }]);
  assert.ok(unset.warnings.includes('«c1» tiene 2 capas en un slot que ya no existe ("card-body"): no se ven; muévelas o bórralas'));
  assert.equal(node(unset.doc, "card-body")?.slot, undefined);
  assert.equal(node(unset.doc, "r1")?.slotOf, "card-body");

  const swapped = run([{ op: "update", id: "c1", props: { ref: "single" } }]);
  assert.ok(swapped.warnings.some((w) => w.startsWith("«c1» tiene 2 capas en un slot que ya no existe (\"card-body\")")));
  assert.ok(swapped.warnings.some((w) => w.startsWith("«c1» tiene 1 capa en un slot que ya no existe (\"card-actions\")")));

  // Un lote que no toca ni la instancia ni su componente no repite el aviso.
  const later = run([{ op: "update", id: "screen", props: { name: "Inicio" } }], removed.doc);
  assert.ok(!later.warnings.some((w) => w.includes("ya no existe")));
});

test("D2 · slot vacío con un eje hug: aviso", () => {
  const { warnings } = run([{ op: "update", id: "card-free", props: { slot: {}, height: "hug" } }]);
  assert.ok(
    warnings.includes('«Libre» es un slot con alto "hug": vacío mide 0 en el componente y en las instancias sin contenido; dale un tamaño fijo o "fill"'),
  );
});

test("documentos sin slots: ni errores ni avisos nuevos", () => {
  const { warnings } = applyOps(blankDocument("x"), [
    { op: "insert", node: { type: "frame", id: "k", reusable: true, width: 10, height: 10, children: [{ type: "rect", id: "k1" }] } },
    { op: "insert", node: { type: "instance", id: "k-i", ref: "k", x: 100 } },
    { op: "update", id: "k-i/k1", props: { fill: "#FF0000" } },
  ]);
  assert.deepEqual(warnings, []);
});

// ---------- D3: lotes con parent "inst/slot" ----------

test("insert con inst/slot: slotOf, id real e index dentro del slot", () => {
  const { doc, bindings } = run([
    { op: "insert", parent: "c1/card-body", index: 0, as: "first", node: { type: "text", text: "Primero" } },
    { op: "insert", parent: "c1/card-body", index: 1, node: { type: "text", id: "mid", text: "Medio" } },
    { op: "insert", parent: "c1/card-actions", node: { type: "text", id: "a2", text: "Otro" } },
  ]);
  const first = bindings.first;
  assert.ok(first && !first.includes("/"));
  // Sin índice, tras el último de su slot (r2 se insertó después de a1 y quedó tras r1).
  assert.deepEqual(kids(doc, "c1"), [`${first}:card-body`, "mid:card-body", "r1:card-body", "r2:card-body", "a1:card-actions", "a2:card-actions"]);
});

test("insert con @alias/slot", () => {
  const { doc } = run([
    { op: "insert", parent: "screen", as: "inst", node: { type: "instance", ref: "card", x: 0, y: 600 } },
    { op: "insert", parent: "@inst/card-actions", node: { type: "text", id: "z", text: "z" } },
  ]);
  assert.equal(node(doc, "z")?.slotOf, "card-actions");
});

test("parent con la instancia a secas: un slot vale, varios piden elegir", () => {
  const { doc } = run([{ op: "insert", parent: "s1", node: { type: "text", id: "only", text: "x" } }]);
  assert.equal(node(doc, "only")?.slotOf, "single-body");
  assert.equal(
    errorOf(() => run([{ op: "insert", parent: "c1", node: { type: "text", text: "x" } }])),
    'op[0]: «c1» tiene varios slots; usa parent "c1/card-body" (slots: card-body, card-actions)',
  );
  // Con slotOf válido (reinsertar desde un aviso de borrado), vale con varios.
  const back = run([{ op: "insert", parent: "c1", index: 1, node: { type: "text", id: "again", text: "x", slotOf: "card-actions" } }]);
  assert.deepEqual(kids(back.doc, "c1"), ["r1:card-body", "again:card-actions", "r2:card-body", "a1:card-actions"]);
});

test("slot inexistente o de una instancia anidada", () => {
  assert.equal(
    errorOf(() => run([{ op: "insert", parent: "c1/card-free", node: { type: "text", text: "x" } }])),
    'op[0]: «c1» no tiene un slot "card-free"; usa parent "c1/card-body" (slots: card-body, card-actions)',
  );
  assert.equal(
    errorOf(() => run([{ op: "insert", parent: "c1/r1/row-label", node: { type: "text", text: "x" } }])),
    "op[0]: solo se rellenan los slots del componente de la instancia; los de una instancia anidada se rellenan en su componente",
  );
  assert.match(errorOf(() => run([{ op: "insert", parent: "c1/__proto__", node: { type: "text", text: "x" } }])), /^op\[0\]: /);
});

test("move dentro del slot, entre slots y fuera (borra slotOf)", () => {
  const inside = run([{ op: "move", id: "r2", parent: "c1/card-body", index: 0 }]);
  assert.deepEqual(kids(inside.doc, "c1"), ["r2:card-body", "r1:card-body", "a1:card-actions"]);

  const across = run([{ op: "move", id: "r1", parent: "c1/card-actions" }]);
  assert.deepEqual(kids(across.doc, "c1"), ["r2:card-body", "a1:card-actions", "r1:card-actions"]);

  const out = run([{ op: "move", id: "a1", parent: "screen" }]);
  assert.equal(node(out.doc, "a1")?.slotOf, undefined);
  assert.equal(locate(out.doc, "a1")?.parent?.id, "screen");

  const otherInst = run([{ op: "move", id: "a1", parent: "c2/card-body" }]);
  assert.deepEqual(kids(otherInst.doc, "c2"), ["a1:card-body"]);

  assert.equal(errorOf(() => run([{ op: "move", id: "c1", parent: "c1/card-body" }])), "op[0]: no se puede mover un nodo dentro de sí mismo");
});

test("update slotOf cambia de slot (se valida al final)", () => {
  const { doc } = run([{ op: "update", id: "a1", props: { slotOf: "card-body" } }]);
  assert.equal(node(doc, "a1")?.slotOf, "card-body");
});

test("duplicate y repeat de una instancia con contenido: ids nuevos y slotOf copiado", () => {
  const dup = run([{ op: "duplicate", id: "c1", as: "copy" }]);
  const copy = node(dup.doc, dup.bindings.copy)!;
  assert.equal(copy.children?.length, 3);
  assert.deepEqual(copy.children?.map((c) => c.slotOf), ["card-body", "card-body", "card-actions"]);
  assert.ok(copy.children?.every((c) => !["r1", "a1", "r2"].includes(c.id)));
  assert.deepEqual(kids(dup.doc, "c1"), ["r1:card-body", "r2:card-body", "a1:card-actions"]);

  const rep = run([{ op: "repeat", id: "c1", items: [{ as: "rep1" }, { as: "rep2" }] }]);
  for (const alias of ["rep1", "rep2"]) {
    const n = node(rep.doc, rep.bindings[alias])!;
    assert.deepEqual(n.children?.map((c) => c.slotOf), ["card-body", "card-body", "card-actions"]);
  }

  // Los huérfanos no viajan a la copia (no se ven y harían fallar el lote).
  const orphaned = run([{ op: "delete", id: "card-actions" }]).doc;
  const dupOrphan = run([{ op: "duplicate", id: "c1", as: "copy" }], orphaned);
  assert.deepEqual(node(dupOrphan.doc, dupOrphan.bindings.copy)?.children?.map((c) => c.slotOf), ["card-body", "card-body"]);

  // Duplicar contenido dentro de su instancia lo deja en su slot; duplicarlo fuera borra slotOf.
  const inSlot = run([{ op: "duplicate", id: "a1", as: "d" }]);
  assert.equal(node(inSlot.doc, inSlot.bindings.d)?.slotOf, "card-actions");
  const outSlot = run([{ op: "duplicate", id: "a1", parent: "screen", as: "d" }]);
  assert.equal(node(outSlot.doc, outSlot.bindings.d)?.slotOf, undefined);
  const toSlot = run([{ op: "duplicate", id: "a1", parent: "c1/card-body", index: 0, as: "d" }]);
  assert.equal(node(toSlot.doc, "c1")?.children?.[0]?.id, toSlot.bindings.d);
  assert.equal(node(toSlot.doc, toSlot.bindings.d)?.slotOf, "card-body");
});

test("duplicatePage: el componente copiado pierde sus slots y las instancias conservan contenido y referencia (#22)", () => {
  const source = fixture();
  const before = structuredClone(source);
  const pageId = source.pages[0].id;
  const { doc, bindings, entries } = run([{ op: "duplicatePage", page: pageId, as: "copy" }], source);
  assert.equal(doc.pages.length, source.pages.length + 1);
  assert.equal(entries.length, 1);
  assert.deepEqual(source, before, "el documento de partida no cambia: deshacer es volver a él");

  const originalIds = new Set<string>();
  walk(source.pages[0].children, (n) => void originalIds.add(n.id));
  const copy = doc.pages.find((p) => p.id === bindings.copy)!;
  walk(copy.children, (n) => {
    assert.ok(!originalIds.has(n.id), `id repetido: ${n.id}`);
    assert.equal(n.reusable, undefined);
    assert.equal(n.slot, undefined);
  });

  // La capa del slot sigue ahí, con su geometría.
  const card = copy.children.find((n) => n.name === "Tarjeta")!;
  const { id: _id, slot: _slot, ...body } = node(source, "card-body")!;
  const { id: _copyId, ...copiedBody } = card.children!.find((n) => n.name === "Cuerpo")!;
  assert.deepEqual(copiedBody, body);

  // La instancia rellena apunta al componente original y mantiene su contenido en cada slot.
  const inst = copy.children.find((n) => n.name === "Pantalla")!.children![0];
  assert.equal(inst.ref, "card");
  assert.deepEqual(inst.children?.map((c) => c.slotOf), ["card-body", "card-body", "card-actions"]);

  // Los originales conservan sus slots y la copia se puede editar.
  assert.deepEqual(node(doc, "card-body")?.slot, { suggested: ["row"] });
  const slotLayer = card.children!.find((n) => n.name === "Cuerpo")!.id;
  assert.equal(run([{ op: "insert", parent: slotLayer, node: { type: "text", text: "Libre" } }], doc).entries.length, 1);
});

test("duplicatePage: basta un componente con un slot vacío (#22)", () => {
  const source = applyOps(blankDocument("Mínimo"), [
    { op: "insert", node: { type: "frame", id: "tile", name: "Tarjeta", reusable: true, width: 100, height: 100, children: [{ type: "frame", id: "hole", name: "Contenido", width: 50, height: 50, slot: {} }] } },
  ]).doc;
  const { doc } = applyOps(source, [{ op: "duplicatePage", page: source.pages[0].id }]);
  assert.equal(doc.pages.length, source.pages.length + 1);
});

test("duplicatePage: los estados interactivos siguen siendo componentes y conservan sus slots (#22)", () => {
  const variant = (id: string, estado: string, x: number): JavNode => ({
    type: "frame", id, name: estado, reusable: true, x, y: 0, width: 100, height: 40, variant: { estado },
    children: [{ type: "frame", id: `${id}-hole`, name: "Hueco", width: 20, height: 20, slot: {} }],
  });
  const source = applyOps(blankDocument("Estados"), [
    {
      op: "insert",
      node: {
        type: "frame", id: "set", name: "Botón", width: 300, height: 40,
        variantSet: { axes: [{ id: "estado", name: "Estado", values: ["Base", "Hover"] }], states: { hover: { estado: "Hover" } } },
        children: [variant("v-base", "Base", 0), variant("v-hover", "Hover", 150)],
      },
    },
  ]).doc;
  const { doc, bindings } = applyOps(source, [{ op: "duplicatePage", page: source.pages[0].id, as: "copy" }]);
  const variants = doc.pages.find((p) => p.id === bindings.copy)!.children[0].children!;
  assert.deepEqual(variants.map((n) => [n.reusable, n.children![0].slot]), [[true, {}], [true, {}]]);
});

test("boolean de contenido de un slot: el resultado hereda el slotOf", () => {
  const { doc, bindings } = run([
    { op: "insert", parent: "c1/card-actions", node: { type: "rect", id: "ba", x: 0, y: 0, width: 20, height: 20 } },
    { op: "insert", parent: "c1/card-actions", node: { type: "rect", id: "bb", x: 10, y: 10, width: 20, height: 20 } },
    { op: "boolean", operation: "union", ids: ["ba", "bb"], as: "u" },
  ]);
  const u = locate(doc, bindings.u)!;
  assert.equal(u.parent?.id, "c1");
  assert.equal(u.node.slotOf, "card-actions");
});

test("replace de contenido conserva su slot", () => {
  const { doc } = run([{ op: "replace", id: "a1", node: { type: "rect", width: 5, height: 5 } }]);
  assert.equal(node(doc, "a1")?.slotOf, "card-actions");
});

test("reinsertar con parent inst + slotOf y deshacer por encargo (revert)", () => {
  const base = fixture();
  const deleted = run([{ op: "delete", id: "r1" }], base).doc;
  // Lo que hace el aviso «Deshacer»: reinsertar con sus props (slotOf incluido) en el índice plano.
  const saved = structuredClone(node(base, "r1")!);
  const { id: _id, type, children: _c, ...props } = saved;
  const restored = run([{ op: "insert", parent: "c1", index: 0, node: { ...props, type, id: "r1" } }], deleted).doc;
  assert.deepEqual(kids(restored, "c1"), kids(base, "c1"));

  // Punto de control: el agente insertó en el slot; deshacer lo quita, y rehacer un borrado lo devuelve.
  const rec = createRevertRecord();
  const filled = run([{ op: "insert", parent: "c2/card-body", node: { type: "text", id: "agent-t", text: "x" } }], base).doc;
  recordCommit(rec, base, filled);
  const plan = planRevert(rec, filled);
  assert.equal(node(plan.doc, "agent-t"), undefined);

  const rec2 = createRevertRecord();
  recordCommit(rec2, base, deleted);
  const plan2 = planRevert(rec2, deleted);
  assert.deepEqual(kids(plan2.doc, "c1"), kids(base, "c1"));
});

// ---------- Esquema y reparación ----------

test("parseNodeInput: children en instancias y nunca slot/slotOf en overrides", () => {
  const input = parseNodeInput({ type: "instance", ref: "card", children: [{ type: "text", text: "x", slotOf: "card-body" }] });
  assert.equal(input.children?.length, 1);
  assert.throws(() => parseNodeInput({ type: "text", text: "x", children: [] }), /solo los frames, los grupos y las instancias pueden tener children/);
  assert.throws(() => parseNodeInput({ type: "instance", ref: "card", overrides: { "card-body": { slot: {} } } }));
  assert.throws(() => parseNodeInput({ type: "instance", ref: "card", overrides: { "card-title": { slotOf: "card-body" } } }));
  assert.match(errorOf(() => run([{ op: "update", id: "c1/card-free", props: { slot: {} } }])), /slot/);
  assert.match(errorOf(() => run([{ op: "update", id: "c1", props: { overrides: { "card-title": { slotOf: "x" } } } }])), /slotOf/);
});

test("insert de una instancia con children y slotOf", () => {
  const { doc } = run([
    { op: "insert", parent: "screen", node: { type: "instance", id: "c3", ref: "card", x: 0, y: 700, children: [{ type: "text", id: "c3-t", text: "x", slotOf: "card-body" }] } },
  ]);
  assert.deepEqual(kids(doc, "c3"), ["c3-t:card-body"]);
  assert.equal(
    errorOf(() => run([{ op: "insert", parent: "screen", node: { type: "instance", id: "c4", ref: "card", children: [{ type: "text", id: "c4-t", text: "x" }] } }])),
    'op[0]: «c4-t» está dentro de la instancia «c4» sin un slot válido; usa parent "c4/card-body" (slots: card-body, card-actions)',
  );
});

test("repairDocument limpia slot y slotOf inválidos sin impedir abrir", () => {
  const doc = fixture();
  node(doc, "card-title")!.slot = {};
  node(doc, "card-free")!.slot = { suggested: "row" } as never;
  node(doc, "a1")!.slotOf = 42 as never;
  node(doc, "screen")!.children!.push({ id: "stray", type: "rect", slotOf: "card-body" });
  node(doc, "c2")!.overrides = { "card-title": { slotOf: "x", text: "Hola" } as never, "card-free": { slot: {} } as never };
  const dropped = repairDocument(doc);
  assert.ok(dropped.includes("card-title.slot"));
  assert.ok(dropped.includes("stray.slotOf"));
  assert.ok(dropped.includes("c2/card-title.slotOf"));
  assert.ok(dropped.includes("c2/card-free.slot"));
  assert.ok(dropped.includes("card-free.slot"));
  assert.ok(dropped.includes("a1.slotOf"));
  assert.equal(node(doc, "card-free")?.slot, undefined);
  assert.equal(node(doc, "card-title")?.slot, undefined);
  assert.equal(node(doc, "stray")?.slotOf, undefined);
  assert.deepEqual(node(doc, "c2")?.overrides, { "card-title": { text: "Hola" } });
  // Lo válido se conserva.
  assert.deepEqual(node(doc, "card-body")?.slot, { suggested: ["row"] });
  assert.equal(node(doc, "r1")?.slotOf, "card-body");
});

// ---------- Zonas de agentes ----------

test("zona de agente: rellenar un slot dentro de su zona vale; fuera se rechaza", () => {
  const base = fixture();
  const inZone = run([{ op: "insert", parent: "c1/card-body", node: { type: "text", id: "zt", text: "x" } }], base);
  assert.deepEqual(zoneViolations(base, inZone.doc, inZone.changed, "screen"), []);

  const zoned = run([{ op: "insert", node: { type: "frame", id: "zone", x: 5000, width: 400, height: 400 } }], base).doc;
  const outside = run([{ op: "insert", parent: "c1/card-body", node: { type: "text", id: "zt", text: "x" } }], zoned);
  assert.ok(zoneViolations(zoned, outside.doc, outside.changed, "zone").length > 0);

  const comp = run([{ op: "update", id: "card-body", props: { slot: null } }], zoned);
  assert.ok(zoneViolations(zoned, comp.doc, comp.changed, "zone").length > 0);
});

test("duplicate y repeat de un componente con slots: la copia es un frame normal y conserva las capas", () => {
  const source = applyOps(blankDocument("Mínimo"), [
    { op: "insert", node: { type: "frame", id: "tile", name: "Tarjeta", reusable: true, width: 100, height: 100, children: [{ type: "frame", id: "hole", name: "Contenido", width: 50, height: 50, slot: {} }] } },
  ]).doc;
  for (const ops of [[{ op: "duplicate", id: "tile", as: "copy" }], [{ op: "repeat", id: "tile", items: [{ as: "copy" }] }]] as Op[][]) {
    const { doc, bindings } = applyOps(source, ops);
    const copy = locate(doc, bindings.copy)!.node;
    assert.equal(copy.reusable, undefined, ops[0].op);
    assert.deepEqual(copy.children!.map((n) => [n.name, n.width, n.slot]), [["Contenido", 50, undefined]], ops[0].op);
    assert.deepEqual(locate(doc, "hole")!.node.slot, {}, "el original conserva su slot");
  }
  // Si la copia se pide como componente, sigue siendo componente con sus slots.
  for (const ops of [[{ op: "duplicate", id: "tile", as: "copy", props: { reusable: true } }], [{ op: "repeat", id: "tile", items: [{ as: "copy", props: { reusable: true } }] }]] as Op[][]) {
    const { doc, bindings } = applyOps(source, ops);
    const copy = locate(doc, bindings.copy)!.node;
    assert.deepEqual([copy.reusable, copy.children![0].slot], [true, {}], ops[0].op);
  }
});

test("duplicate de un frame con un componente dentro: el componente anidado conserva sus slots", () => {
  const source = applyOps(blankDocument("Anidado"), [
    {
      op: "insert",
      node: {
        type: "frame", id: "wrap", name: "Envoltorio", width: 300, height: 200,
        children: [{ type: "frame", id: "tile", name: "Tarjeta", reusable: true, width: 100, height: 100, children: [{ type: "frame", id: "hole", width: 50, height: 50, slot: {} }] }],
      },
    },
  ]).doc;
  const { doc, bindings } = applyOps(source, [{ op: "duplicate", id: "wrap", as: "copy" }]);
  const inner = locate(doc, bindings.copy)!.node.children![0];
  assert.equal(inner.reusable, true);
  assert.deepEqual(inner.children![0].slot, {});
});
