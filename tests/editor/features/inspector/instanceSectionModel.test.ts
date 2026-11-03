import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import type { JavDocument } from "../../../../src/core/model/types.ts";
import { applyOps, type Op } from "../../../../src/core/operations/ops.ts";
import {
  NO_CHANGES,
  NO_OTHER_COMPONENTS,
  OVERRIDE_NOTE,
  axisControl,
  insideInstanceNote,
  instanceSectionModel,
  noVariantWith,
  propValueFor,
  resetPatch,
  type InstanceSectionModel,
  type PropRow,
} from "../../../../src/editor/features/inspector/instanceSectionModel.ts";
import { locate } from "../../../../src/core/model/tree.ts";

const variant = (id: string, size: string, state: string, x: number): Record<string, unknown> => ({
  type: "frame", id, name: `Botón ${size} ${state}`, reusable: true, x, width: 120, height: 40, variant: { size, state }, layout: "horizontal",
  children: [
    { type: "text", id: `${id}-label`, name: "Etiqueta", text: "Comprar", bind: { text: "label" } },
    { type: "instance", id: `${id}-icon`, name: "Icono", ref: "ico-arrow", bind: { visible: "showIcon", ref: "icon" } },
  ],
});

/** Conjunto «Botón» (Tamaño sm/md/lg · Estado normal/hover/desactivado, sin variante desactivada), iconos, un suelto y una pantalla. */
function fixture(extra: Op[] = []): JavDocument {
  return applyOps(blankDocument("Instancias"), [
    { op: "insert", node: { type: "frame", id: "ico-arrow", name: "Flecha", reusable: true, x: 0, y: 3000, width: 16, height: 16 } },
    { op: "insert", node: { type: "frame", id: "ico-heart", name: "Corazón", reusable: true, x: 40, y: 3000, width: 16, height: 16 } },
    {
      op: "insert",
      node: {
        type: "frame", id: "set", name: "Botón", x: 0, y: 2000, width: 800, height: 100,
        variantSet: {
          axes: [
            { id: "size", name: "Tamaño", values: ["sm", "md", "lg"] },
            { id: "state", name: "Estado", values: ["normal", "hover", "desactivado"] },
          ],
        },
        componentProps: [
          { id: "label", name: "Etiqueta", type: "text", default: "Comprar" },
          { id: "showIcon", name: "Mostrar icono", type: "boolean", default: true },
          { id: "icon", name: "Icono", type: "swap", default: "ico-arrow", preferred: ["ico-heart"] },
        ],
        children: [variant("sm", "sm", "normal", 0), variant("md", "md", "normal", 150), variant("mdh", "md", "hover", 300), variant("lg", "lg", "normal", 450)],
      },
    },
    { op: "insert", node: { type: "frame", id: "plain", name: "Tarjeta", reusable: true, x: 0, y: 4000, width: 100, height: 100 } },
    {
      op: "insert",
      node: {
        type: "frame", id: "badge", name: "Insignia", reusable: true, x: 200, y: 4000, width: 60, height: 20,
        componentProps: [{ id: "text", name: "Texto", type: "text", default: "Nuevo" }],
        children: [{ type: "text", id: "badge-label", text: "Nuevo", bind: { text: "text" } }],
      },
    },
    {
      op: "insert",
      node: {
        type: "frame", id: "screen", name: "Pantalla", x: 1000, width: 400, height: 400,
        children: [
          { type: "instance", id: "b1", ref: "sm" },
          { type: "instance", id: "p1", ref: "plain" },
          { type: "instance", id: "g1", ref: "badge" },
        ],
      },
    },
    ...extra,
  ]).doc;
}

const model = (doc: JavDocument, id: string): InstanceSectionModel => {
  const m = instanceSectionModel(doc, id);
  assert.ok(m, `sin modelo para ${id}`);
  return m;
};
const row = <K extends PropRow["kind"]>(m: InstanceSectionModel, propId: string, kind: K): Extract<PropRow, { kind: K }> => {
  const r = m.props?.rows.find((x) => x.propId === propId);
  assert.ok(r && r.kind === kind, `falta la fila ${propId}`);
  return r as Extract<PropRow, { kind: K }>;
};

test("no aplica: capa que no es instancia, instancia sin variantes ni propiedades, interno de instancia, componente borrado", () => {
  const doc = fixture();
  assert.equal(instanceSectionModel(doc, "screen"), null);
  assert.equal(instanceSectionModel(doc, "sm"), null);
  assert.equal(instanceSectionModel(doc, "p1"), null);
  assert.equal(instanceSectionModel(doc, "b1/sm-icon"), null);
  assert.equal(instanceSectionModel(doc, "nope"), null);
  const gone = structuredClone(doc);
  const g1 = locate(gone, "g1")!.node;
  g1.ref = "borrado";
  assert.equal(instanceSectionModel(gone, "g1"), null);
});

test("Variante · una fila por eje con el valor de su ref; Segmented con ≤ 3 valores cortos, SelectInput si hay bloqueo", () => {
  const m = model(fixture(), "b1");
  assert.equal(m.instId, "b1");
  assert.equal(m.variant?.setId, "set");
  const [size, state] = m.variant!.rows;
  assert.deepEqual([size.axisId, size.name, size.value, size.control], ["size", "Tamaño", "sm", "segmented"]);
  assert.deepEqual(size.options.map((o) => o.blocker), [null, null, null]);
  // «desactivado» no tiene variante: bloqueado con motivo y el eje sale como SelectInput.
  assert.deepEqual([state.axisId, state.value, state.control], ["state", "normal", "select"]);
  assert.deepEqual(
    state.options.map((o) => [o.value, o.blocker]),
    [["normal", null], ["hover", null], ["desactivado", noVariantWith("desactivado")]],
  );
  assert.equal(noVariantWith("lg"), "Ninguna variante tiene «lg»");
});

test("axisControl · más de 3 valores o valores largos → SelectInput", () => {
  const o = (value: string, blocker: string | null = null) => ({ value, label: value, blocker });
  assert.equal(axisControl([o("sm"), o("md"), o("lg")]), "segmented");
  assert.equal(axisControl([o("a"), o("b"), o("c"), o("d")]), "select");
  assert.equal(axisControl([o("pequeño"), o("muygrande")]), "select");
  assert.equal(axisControl([o("12345678")]), "segmented");
  assert.equal(axisControl([o("sm"), o("lg", "Ninguna variante tiene «lg»")]), "select");
});

test("Propiedades · controles por tipo con valores heredados (default)", () => {
  const m = model(fixture(), "b1");
  assert.deepEqual(m.props?.rows.map((r) => [r.kind, r.propId, r.name]), [
    ["text", "label", "Etiqueta"],
    ["boolean", "showIcon", "Mostrar icono"],
    ["swap", "icon", "Icono"],
  ]);
  const label = row(m, "label", "text");
  assert.deepEqual([label.value, label.placeholder, label.isDefault], ["", "Comprar", true]);
  const show = row(m, "showIcon", "boolean");
  assert.deepEqual([show.value, show.isDefault], [true, true]);
  const icon = row(m, "icon", "swap");
  assert.deepEqual([icon.value, icon.current, icon.isDefault, icon.missing, icon.blocker], ["ico-arrow", "Flecha", true, false, null]);
  assert.equal(m.props?.resetBlocker, NO_CHANGES);
});

test("Propiedades · valores explícitos de la instancia y Restablecer activo", () => {
  const doc = fixture([{ op: "setInstance", id: "b1", props: { label: "Pagar", showIcon: false, icon: "ico-heart" } }]);
  const m = model(doc, "b1");
  const label = row(m, "label", "text");
  assert.deepEqual([label.value, label.isDefault], ["Pagar", false]);
  assert.deepEqual(row(m, "showIcon", "boolean").value, false);
  assert.equal(row(m, "showIcon", "boolean").isDefault, false);
  const icon = row(m, "icon", "swap");
  assert.deepEqual([icon.value, icon.current, icon.isDefault], ["ico-heart", "Corazón", false]);
  assert.equal(m.props?.resetBlocker, null);
  assert.deepEqual(resetPatch(locate(doc, "b1")!.node), { label: null, showIcon: null, icon: null });
});

test("Propiedades · un valor de una propiedad que ya no existe se ignora (no activa Restablecer, pero se limpia)", () => {
  const doc = fixture();
  const inst = locate(doc, "b1")!.node;
  inst.propValues = { viejo: "x" };
  assert.equal(model(doc, "b1").props?.resetBlocker, NO_CHANGES);
  assert.deepEqual(resetPatch(inst), { viejo: null });
  assert.equal(resetPatch(locate(doc, "g1")!.node), null);
});

test("Intercambio · candidatos Preferidos/Todos sin el dueño, sus variantes ni ciclos", () => {
  const m = model(fixture(), "b1");
  const icon = row(m, "icon", "swap");
  assert.deepEqual(icon.preferred.map((c) => c.id), ["ico-heart"]);
  const others = icon.others.map((c) => c.id);
  assert.ok(others.includes("ico-arrow"));
  assert.ok(others.includes("plain"));
  for (const own of ["set", "sm", "md", "mdh", "lg"]) assert.ok(!others.includes(own), `${own} no debería ofrecerse`);
  assert.equal(icon.preferred[0]?.name, "Corazón");
  assert.equal(typeof icon.preferred[0]?.page, "string");
});

test("Intercambio · sin otros componentes, disparador bloqueado con motivo", () => {
  const doc = applyOps(blankDocument("Solo"), [
    { op: "insert", node: { type: "frame", id: "ico", name: "Icono", reusable: true, width: 16, height: 16 } },
    {
      op: "insert",
      node: {
        type: "frame", id: "card", name: "Tarjeta", reusable: true, width: 100, height: 100,
        componentProps: [{ id: "icon", name: "Icono", type: "swap", default: "ico" }],
        children: [{ type: "instance", id: "card-icon", ref: "ico", bind: { ref: "icon" } }],
      },
    },
    { op: "insert", node: { type: "instance", id: "c1", ref: "card", x: 300 } },
  ]).doc;
  const icon = row(model(doc, "c1"), "icon", "swap");
  assert.equal(icon.blocker, NO_OTHER_COMPONENTS);
  assert.equal(NO_OTHER_COMPONENTS, "No hay otros componentes en el documento");
});

test("Componente suelto con propiedades: solo «Propiedades»", () => {
  const m = model(fixture(), "g1");
  assert.equal(m.variant, null);
  assert.deepEqual(m.props?.rows.map((r) => r.propId), ["text"]);
});

test("propValueFor · el default (o un texto vacío) vuelve a null", () => {
  const m = model(fixture(), "b1");
  const label = row(m, "label", "text");
  assert.equal(propValueFor(label, ""), null);
  assert.equal(propValueFor(label, "Comprar"), null);
  assert.equal(propValueFor(label, "Pagar"), "Pagar");
  const show = row(m, "showIcon", "boolean");
  assert.equal(propValueFor(show, true), null);
  assert.equal(propValueFor(show, false), false);
  const icon = row(m, "icon", "swap");
  assert.equal(propValueFor(icon, "ico-arrow"), null);
  assert.equal(propValueFor(icon, "ico-heart"), "ico-heart");
});

test("Cada control produce un lote setInstance que applyOps acepta", () => {
  const doc = fixture();
  const variantLote = applyOps(doc, [{ op: "setInstance", id: "b1", variant: { size: "lg" } }]);
  assert.equal(locate(variantLote.doc, "b1")!.node.ref, "lg");
  const propLote = applyOps(doc, [{ op: "setInstance", id: "b1", props: { label: "Pagar" } }]);
  assert.deepEqual(locate(propLote.doc, "b1")!.node.propValues, { label: "Pagar" });
  const reset = applyOps(propLote.doc, [{ op: "setInstance", id: "b1", props: resetPatch(locate(propLote.doc, "b1")!.node)! }]);
  assert.equal(locate(reset.doc, "b1")!.node.propValues, undefined);
});

test("Nota de capa interna: override, o propiedad si el campo está vinculado (D14)", () => {
  const doc = fixture();
  assert.equal(insideInstanceNote(doc, "b1"), null);
  assert.equal(insideInstanceNote(doc, "b1/sm-label"), "Vinculada a «Etiqueta»: se guarda como propiedad de la instancia. El resto, como override.");
  // Solo `visible` se guarda como propiedad desde el editor; el intercambio (`ref`) no cuenta.
  assert.equal(insideInstanceNote(doc, "b1/sm-icon"), "Vinculada a «Mostrar icono»: se guarda como propiedad de la instancia. El resto, como override.");
  assert.equal(insideInstanceNote(doc, "g1/badge-label"), "Vinculada a «Texto»: se guarda como propiedad de la instancia. El resto, como override.");
  // Capa de otra variante o sin vínculo: override.
  assert.equal(insideInstanceNote(doc, "b1/md-label"), OVERRIDE_NOTE);
  const unbound = fixture([{ op: "update", id: "badge-label", props: { bind: null } }]);
  assert.equal(insideInstanceNote(unbound, "g1/badge-label"), OVERRIDE_NOTE);
});
