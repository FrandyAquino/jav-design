import assert from "node:assert/strict";
import { test } from "node:test";
import { zoneViolations } from "../../../src/core/agents/zones.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { describeBatch } from "../../../src/core/operations/batchReport.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { createRevertRecord, planRevert, recordCommit } from "../../../src/core/operations/revert.ts";
import { expandInstance } from "../../../src/core/render/resolve.ts";

const variant = (p: string, size: string, state: string, x: number, withSlot = true): Record<string, unknown> => ({
  type: "frame", id: `${p}`, name: `Botón ${size} ${state}`, reusable: true, x, width: 120, height: 40, fill: state === "hover" ? "#222222" : "#111111",
  variant: { size, state }, layout: "horizontal",
  children: [
    { type: "frame", id: `${p}-content`, name: "Contenido", layout: "horizontal", children: [
      { type: "text", id: `${p}-label`, name: "Etiqueta", text: "Comprar", bind: { text: "label" } },
      { type: "instance", id: `${p}-icon`, name: "Icono", ref: "ico-arrow", bind: { visible: "showIcon", ref: "icon" } },
    ] },
    { type: "rect", id: `${p}-bg`, name: "Fondo", width: 10, height: 10 },
    ...(withSlot ? [{ type: "frame", id: `${p}-actions`, name: "Acciones", width: 40, height: 20, slot: {} }] : []),
  ],
});

/** Conjunto «Botón» (size sm/md/lg · state normal/hover; lg sin slot), iconos y una pantalla con «b1». */
function fixture(): JavDocument {
  return applyOps(blankDocument("Variantes"), [
    { op: "insert", node: { type: "frame", id: "ico-arrow", name: "Flecha", reusable: true, x: 0, y: 3000, width: 16, height: 16, children: [{ type: "rect", id: "ico-arrow-r", width: 16, height: 16 }] } },
    { op: "insert", node: { type: "frame", id: "ico-heart", name: "Corazón", reusable: true, x: 40, y: 3000, width: 16, height: 16, children: [{ type: "ellipse", id: "ico-heart-e", width: 16, height: 16 }] } },
    {
      op: "insert",
      node: {
        type: "frame", id: "set", name: "Botón", x: 0, y: 2000, width: 800, height: 100,
        variantSet: { axes: [{ id: "size", name: "Tamaño", values: ["sm", "md", "lg"] }, { id: "state", name: "Estado", values: ["normal", "hover"] }] },
        componentProps: [
          { id: "label", name: "Etiqueta", type: "text", default: "Comprar" },
          { id: "showIcon", name: "Mostrar icono", type: "boolean", default: true },
          { id: "icon", name: "Icono", type: "swap", default: "ico-arrow", preferred: ["ico-heart"] },
        ],
        children: [variant("sm", "sm", "normal", 0), variant("md", "md", "normal", 150), variant("mdh", "md", "hover", 300), variant("lg", "lg", "normal", 450, false)],
      },
    },
    { op: "insert", node: { type: "frame", id: "screen", name: "Pantalla", x: 1000, width: 400, height: 400, children: [{ type: "instance", id: "b1", ref: "sm", x: 0, y: 0 }] } },
  ]).doc;
}

const node = (doc: JavDocument, id: string): JavNode => {
  const n = locate(doc, id)?.node;
  assert.ok(n, `falta ${id}`);
  return n;
};
const run = (ops: Op[], doc = fixture()) => applyOps(doc, ops);
const errorOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
  assert.fail("se esperaba un error");
};
const find = (root: JavNode, id: string): JavNode | undefined => {
  if (root.id === id) return root;
  for (const c of root.children ?? []) {
    const hit = find(c, id);
    if (hit) return hit;
  }
  return undefined;
};

test("setInstance · variante por id de eje y por nombre (sin tildes ni mayúsculas)", () => {
  const byId = run([{ op: "setInstance", id: "b1", variant: { size: "md" } }]);
  assert.equal(node(byId.doc, "b1").ref, "md");
  const byName = run([{ op: "setInstance", id: "b1", variant: { tamano: "LG" } }]);
  assert.equal(node(byName.doc, "b1").ref, "lg");
  // D5: desde md·hover, «sm» va a la única sm (normal); desde md·hover, «md» se queda en hover.
  const hover = run([{ op: "setInstance", id: "b1", variant: { size: "md", state: "hover" } }]);
  assert.equal(node(hover.doc, "b1").ref, "mdh");
  assert.equal(node(run([{ op: "setInstance", id: "b1", variant: { Estado: "hover" } }], hover.doc).doc, "b1").ref, "mdh");
  assert.equal(node(run([{ op: "setInstance", id: "b1", variant: { size: "sm" } }], hover.doc).doc, "b1").ref, "sm");
});

test("setInstance · props por id y por nombre, null restablece", () => {
  const set = run([{ op: "setInstance", id: "b1", props: { label: "Pagar", "mostrar icono": false, Icono: "ico-heart" } }]);
  assert.deepEqual(node(set.doc, "b1").propValues, { label: "Pagar", showIcon: false, icon: "ico-heart" });
  const reset = run([{ op: "setInstance", id: "b1", props: { label: null, showIcon: null, icon: null } }], set.doc);
  assert.equal(node(reset.doc, "b1").propValues, undefined);
  const partial = run([{ op: "setInstance", id: "b1", props: { label: null } }], set.doc);
  assert.deepEqual(node(partial.doc, "b1").propValues, { showIcon: false, icon: "ico-heart" });
});

test("setInstance · errores de D4 con su texto", () => {
  assert.equal(errorOf(() => run([{ op: "setInstance", id: "screen", props: { label: "x" } }])), "op[0]: setInstance: «Pantalla» no es una instancia");
  assert.equal(errorOf(() => run([{ op: "setInstance", id: "b1" }])), 'op[0]: setInstance necesita "variant" o "props"');
  assert.equal(errorOf(() => run([{ op: "setInstance", id: "nada", props: {} }])), 'op[0]: nodo "nada" no existe');
  const loose = run([
    { op: "insert", node: { type: "frame", id: "card", name: "Tarjeta", reusable: true, x: 3000, width: 10, height: 10 } },
    { op: "insert", parent: "screen", node: { type: "instance", id: "c1", ref: "card" } },
  ]).doc;
  assert.equal(errorOf(() => run([{ op: "setInstance", id: "c1", variant: { size: "md" } }], loose)), "op[0]: setInstance: «Tarjeta» no tiene variantes");
  assert.equal(
    errorOf(() => run([{ op: "setInstance", id: "b1", variant: { size: "lg", state: "hover" } }])),
    "op[0]: setInstance: ninguna variante de «Botón» tiene size=lg y state=hover (variantes: size=sm, state=normal; size=md, state=normal; size=md, state=hover; size=lg, state=normal)",
  );
  // Tipos de valor y claves desconocidas: checkComponentProps al final del lote.
  assert.equal(errorOf(() => run([{ op: "setInstance", id: "b1", props: { showIcon: "sí" } }])), "op[0]: propValues.showIcon: «Botón» espera true o false");
  assert.match(errorOf(() => run([{ op: "setInstance", id: "b1", props: { nope: "x" } }])), /propValues: "nope" no es una propiedad de «Botón»/);
  assert.match(errorOf(() => run([{ op: "setInstance", id: "b1", props: { icon: "set" } }])), /propValues\.icon: «Botón» espera el id de un componente/);
  assert.match(errorOf(() => run([{ op: "setInstance", id: "b1", props: { __proto__x: 1 } as never }])), /props\.__proto__x/);
  assert.match(errorOf(() => run([{ op: "setInstance", id: "b1", props: JSON.parse('{"__proto__": "x"}') }])), /__proto__/);
});

test("setInstance · variante y props en una op; @alias; informe ««Botón» → size=lg, label»", () => {
  const result = run([
    { op: "insert", parent: "screen", node: { type: "instance", ref: "sm", as: "nuevo" } },
    { op: "setInstance", id: "@nuevo", variant: { size: "lg" }, props: { label: "Pagar" } },
  ]);
  const id = result.bindings.nuevo;
  assert.equal(node(result.doc, id).ref, "lg");
  assert.deepEqual(node(result.doc, id).propValues, { label: "Pagar" });
  assert.deepEqual(result.entries[1].keys, ["size=lg", "label"]);
  const { summary } = describeBatch(result.doc, result.entries, result.bindings, { ids: false });
  assert.equal(summary[1], "«Botón» → size=lg, label");
  assert.equal(describeBatch(result.doc, result.entries, result.bindings).summary[1], `«Botón» (${id}) → size=lg, label`);
});

test("setInstance · props quita los overrides que esconderían el valor (D7)", () => {
  const base = run([
    { op: "update", id: "b1/sm-label", props: { text: "Override", color: "#ff0000" } },
    { op: "update", id: "b1/sm-icon", props: { visible: false } },
    { op: "update", id: "b1/sm-bg", props: { fill: "#00ff00" } },
  ]).doc;
  const after = run([{ op: "setInstance", id: "b1", props: { label: "Pagar", showIcon: true } }], base).doc;
  assert.deepEqual(node(after, "b1").overrides, { "sm-label": { color: "#ff0000" }, "sm-bg": { fill: "#00ff00" } });
  const expanded = expandInstance(after, node(after, "b1"))!;
  assert.equal(find(expanded, "b1/sm-label")?.text, "Pagar");
  // Un update de override después sigue ganando (sin magia).
  const over = run([{ op: "update", id: "b1/sm-label", props: { text: "Gana" } }], after).doc;
  assert.equal(find(expandInstance(over, node(over, "b1"))!, "b1/sm-label")?.text, "Gana");
});

test("setInstance · overrides traducidos por camino y descartados con aviso", () => {
  const base = run([
    { op: "update", id: "b1/sm-bg", props: { fill: "#00ff00" } },
    { op: "update", id: "b1/sm-label", props: { color: "#123456" } },
    { op: "update", id: "b1/sm-icon/ico-arrow-r", props: { fill: "#abcdef" } },
  ]).doc;
  const md = run([{ op: "setInstance", id: "b1", variant: { size: "md" } }], base);
  assert.deepEqual(node(md.doc, "b1").overrides, { "md-bg": { fill: "#00ff00" }, "md-label": { color: "#123456" }, "md-icon/ico-arrow-r": { fill: "#abcdef" } });
  assert.deepEqual(md.warnings, []);
  // «Fondo» renombrado en lg: su cambio no tiene equivalente.
  const renamed = run([{ op: "update", id: "lg-bg", props: { name: "Otro" } }], base).doc;
  const lg = run([{ op: "setInstance", id: "b1", variant: { size: "lg" } }], renamed);
  assert.deepEqual(node(lg.doc, "b1").overrides, { "lg-label": { color: "#123456" }, "lg-icon/ico-arrow-r": { fill: "#abcdef" } });
  assert.ok(lg.warnings.includes("«b1»: 1 cambio no tiene capa equivalente en «Botón lg normal» y se quitó"), lg.warnings.join("\n"));
  const two = run([{ op: "update", id: "b1/sm-content", props: { fill: "#000000" } }], base).doc;
  const renamed2 = run([{ op: "update", id: "lg-bg", props: { name: "Otro" } }, { op: "update", id: "lg-content", props: { name: "Otro2" } }], two).doc;
  const lg2 = run([{ op: "setInstance", id: "b1", variant: { size: "lg" } }], renamed2);
  assert.ok(lg2.warnings.some((w) => w.startsWith("«b1»: 4 cambios no tienen capa equivalente en «Botón lg normal» y se quitaron")), lg2.warnings.join("\n"));
});

test("setInstance · contenido de slot conservado al ir y volver (huérfano en medio)", () => {
  const base = run([{ op: "insert", parent: "b1/sm-actions", node: { type: "text", id: "ok", text: "OK" } }]).doc;
  const md = run([{ op: "setInstance", id: "b1", variant: { size: "md" } }], base);
  assert.equal(node(md.doc, "ok").slotOf, "md-actions");
  assert.ok(md.changed.includes("ok"));
  const lg = run([{ op: "setInstance", id: "b1", variant: { size: "lg" } }], md.doc);
  assert.equal(node(lg.doc, "ok").slotOf, "md-actions", "huérfano: conserva su slot");
  assert.ok(lg.warnings.some((w) => w.includes("en un slot que ya no existe")), lg.warnings.join("\n"));
  // Desde lg (sin slot) a otra variante que lo tiene: vuelve a su sitio por camino.
  const back = run([{ op: "setInstance", id: "b1", variant: { size: "sm" } }], lg.doc);
  assert.equal(node(back.doc, "ok").slotOf, "sm-actions");
  const hover = run([{ op: "setInstance", id: "b1", variant: { size: "md", state: "hover" } }], lg.doc);
  assert.equal(node(hover.doc, "ok").slotOf, "mdh-actions");
  const exp = expandInstance(back.doc, node(back.doc, "b1"))!;
  assert.deepEqual(find(exp, "b1/sm-actions")?.children?.map((c) => c.id), ["ok"]);
});

test("setInstance · propValues se conservan y el tamaño propio también", () => {
  const base = run([
    { op: "setInstance", id: "b1", props: { label: "Pagar" } },
    { op: "update", id: "b1", props: { width: 333 } },
  ]).doc;
  const md = run([{ op: "setInstance", id: "b1", variant: { size: "md" } }], base).doc;
  assert.deepEqual(node(md, "b1").propValues, { label: "Pagar" });
  assert.equal(node(md, "b1").width, 333);
  assert.equal(expandInstance(md, node(md, "b1"))!.width, 333);
});

test("update { ref } y { propValues } en bruto se validan igual", () => {
  const raw = run([{ op: "update", id: "b1", props: { ref: "mdh", propValues: { label: "Hola" } } }]).doc;
  assert.equal(node(raw, "b1").ref, "mdh");
  assert.match(errorOf(() => run([{ op: "update", id: "b1", props: { propValues: { label: 3 } } }])), /propValues/);
  assert.match(errorOf(() => run([{ op: "update", id: "b1", props: { propValues: { nope: "x" } } }])), /propValues: "nope" no es una propiedad/);
});

test("⌘D y pegar una variante no fallan: avisan y quitan la clave fuera de sitio", () => {
  const dup = run([{ op: "duplicate", id: "lg", parent: "screen" }]);
  const copy = node(dup.doc, dup.entries[0].created![0]);
  assert.equal(copy.variant, undefined);
  assert.ok(dup.warnings.some((w) => w.startsWith("variant ignorado en")), dup.warnings.join("\n"));
  // Duplicar dentro del conjunto: componente nuevo con la misma combinación → la copia pierde reusable y avisa.
  const inside = run([{ op: "duplicate", id: "lg" }]);
  assert.ok(inside.warnings.some((w) => w.includes("no es un componente: no es una variante") || w.startsWith("variant ignorado")), inside.warnings.join("\n"));
  const pasted = run([{ op: "insert", parent: "screen", node: { type: "frame", name: "Pegado", variant: { size: "md" }, children: [{ type: "text", text: "x", bind: { text: "label" } }] } }]);
  assert.ok(pasted.warnings.some((w) => w.startsWith("variant ignorado")), pasted.warnings.join("\n"));
  assert.ok(pasted.warnings.some((w) => w.startsWith("bind ignorado")), pasted.warnings.join("\n"));
});

test("revert: recordCommit/planRevert restaura ref, propValues y overrides", () => {
  const base = run([{ op: "update", id: "b1/sm-bg", props: { fill: "#00ff00" } }]).doc;
  const agent = run([{ op: "setInstance", id: "b1", variant: { size: "md" }, props: { label: "Pagar" } }], base).doc;
  assert.equal(node(agent, "b1").ref, "md");
  const rec = createRevertRecord();
  recordCommit(rec, base, agent);
  const plan = planRevert(rec, agent);
  assert.deepEqual(plan.conflicts, []);
  const b1 = node(plan.doc, "b1");
  assert.equal(b1.ref, "sm");
  assert.equal(b1.propValues, undefined);
  assert.deepEqual(b1.overrides, { "sm-bg": { fill: "#00ff00" } });
});

test("zonas: setInstance dentro de la zona vale; definir componentProps fuera se rechaza", () => {
  const base = fixture();
  const inZone = run([{ op: "setInstance", id: "b1", variant: { size: "lg" }, props: { showIcon: false } }], base);
  assert.deepEqual(zoneViolations(base, inZone.doc, inZone.changed, "screen"), []);
  const outside = run([{ op: "update", id: "set", props: { componentProps: [{ id: "x", name: "X", type: "boolean", default: true }] } }], base);
  assert.ok(zoneViolations(base, outside.doc, outside.changed, "screen").length > 0);
});

test("«Mostrar» se vincula en vectores y grupos (D12.4)", () => {
  const doc = run([
    { op: "insert", parent: "sm", node: { type: "path", id: "sm-path", name: "Trazo", paths: "M0 0 L10 10 L0 10 Z", width: 10, height: 10, bind: { visible: "showIcon" } } },
    { op: "insert", parent: "sm", node: { type: "group", id: "sm-group", name: "Grupo", bind: { visible: "showIcon" }, children: [{ type: "rect", id: "sm-g-r", width: 4, height: 4 }] } },
    { op: "setInstance", id: "b1", props: { showIcon: false } },
  ]).doc;
  assert.deepEqual(node(doc, "sm-path").bind, { visible: "showIcon" });
  assert.deepEqual(node(doc, "sm-group").bind, { visible: "showIcon" });
  const exp = expandInstance(doc, node(doc, "b1"))!;
  assert.equal(find(exp, "b1/sm-path")?.visible, false);
  assert.equal(find(exp, "b1/sm-group")?.visible, false);
});

/** #31: dos variantes con una instancia anidada «Contenido»; `sharedRef` decide si apuntan al mismo componente. */
function nestedFixture(sharedRef: boolean): JavDocument {
  const variantWith = (id: string, v: string, ref: string) => ({
    type: "frame", id, name: `Tarjeta ${v}`, reusable: true, width: 100, height: 40, variant: { tone: v },
    children: [{ type: "instance", id: `${id}-content`, name: "Contenido", ref }],
  });
  return applyOps(blankDocument("Anidadas"), [
    { op: "insert", node: { type: "frame", id: "inner-a", name: "Interior A", reusable: true, y: 3000, width: 50, height: 20, children: [{ type: "text", id: "inner-a-t", name: "Texto", text: "Uno" }] } },
    { op: "insert", node: { type: "frame", id: "inner-b", name: "Interior B", reusable: true, x: 80, y: 3000, width: 50, height: 20, children: [{ type: "text", id: "inner-b-t", name: "Texto", text: "Dos" }] } },
    { op: "insert", node: { type: "frame", id: "cards", name: "Tarjeta", y: 2000, width: 400, height: 100, variantSet: { axes: [{ id: "tone", name: "Tono", values: ["a", "b"] }] },
      children: [variantWith("va", "a", "inner-a"), variantWith("vb", "b", sharedRef ? "inner-a" : "inner-b")] } },
    { op: "insert", node: { type: "instance", id: "card", ref: "va", x: 0, y: 0 } },
    { op: "update", id: "card/va-content/inner-a-t", props: { text: "Personalizado" } },
  ] as Op[]).doc;
}

test("setInstance · avisa si un override anidado se queda sin capa al cambiar de variante (#31)", () => {
  const result = applyOps(nestedFixture(false), [{ op: "setInstance", id: "card", variant: { tone: "b" } }]);
  assert.equal(node(result.doc, "card").ref, "vb");
  assert.ok(Object.hasOwn(node(result.doc, "card").overrides ?? {}, "vb-content/inner-a-t"), "el override se conserva para volver con ⌘Z o con otra variante");
  assert.equal(result.warnings.filter((w) => /capa/.test(w) && w.includes("Tarjeta b")).length, 1, result.warnings.join("\n"));
});

test("setInstance · sin aviso cuando la anidada comparte referencia y el override sigue aplicándose (#31)", () => {
  const result = applyOps(nestedFixture(true), [{ op: "setInstance", id: "card", variant: { tone: "b" } }]);
  assert.deepEqual(result.warnings, []);
  const expanded = expandInstance(result.doc, node(result.doc, "card"))!;
  const texts: string[] = [];
  const visit = (n: JavNode) => { if (n.type === "text") texts.push(String(n.text)); n.children?.forEach(visit); };
  visit(expanded);
  assert.deepEqual(texts, ["Personalizado"]);
});
