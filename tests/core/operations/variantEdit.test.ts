import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { checkComponentProps } from "../../../src/core/model/componentProps.ts";
import { checkVariantSets, variantSetInfo } from "../../../src/core/model/componentVariants.ts";
import { locate, walk } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import {
  addAxisOps,
  addPropOps,
  addValueOps,
  addVariantOps,
  bindOps,
  combineAsVariantsOps,
  createPropFromLayerOps,
  editPropOps,
  removeAxisOps,
  removePropOps,
  removeValueOps,
  renameAxisOps,
  renameValueOps,
  setVariantValuesOps,
  type EditPlan,
} from "../../../src/core/operations/variantEdit.ts";

const run = (doc: JavDocument, ops: Op[]) => applyOps(doc, ops).doc;

/**
 * Pasa el lote por `applyOps` (como el servidor) y, además, por las dos reglas de la spec 031 con todo
 * marcado: así la prueba exige un documento válido aunque `applyOps` todavía no las llamara.
 */
function apply(doc: JavDocument, plan: EditPlan): JavDocument {
  assert.ok(!("problem" in plan), "problem" in plan ? plan.problem : "");
  assert.ok(plan.ops.length > 0, "el lote no puede ir vacío");
  const out = applyOps(doc, plan.ops).doc;
  const all = new Map<string, number>();
  for (const page of out.pages) walk(page.children, (n) => void all.set(n.id, 0));
  const variants = checkVariantSets(structuredClone(out), all);
  const props = checkComponentProps(structuredClone(out), all);
  assert.deepEqual([...variants.errors, ...props.errors], []);
  return out;
}

const problemOf = (plan: EditPlan) => ("problem" in plan ? plan.problem : null);
const node = (doc: JavDocument, id: string): JavNode => {
  const n = locate(doc, id)?.node;
  assert.ok(n, `falta ${id}`);
  return n;
};

const button = (id: string, name: string, x = 0): Record<string, unknown> => ({
  id,
  type: "frame",
  name,
  reusable: true,
  x,
  y: 0,
  width: 120,
  height: 40,
  layout: "horizontal",
  children: [
    { id: `${id}-icon`, type: "instance", name: "Icono", ref: "ico-arrow" },
    { id: `${id}-label`, type: "text", name: "Etiqueta", text: "Comprar" },
  ],
});

/** Iconos y tres botones sueltos en la raíz; un componente dentro de un frame aparte. */
function fixture(): JavDocument {
  return run(blankDocument("Variantes"), [
    { op: "insert", node: { id: "ico-arrow", type: "frame", name: "Flecha", reusable: true, x: 0, y: 500, width: 16, height: 16 } },
    { op: "insert", node: { id: "ico-heart", type: "frame", name: "Corazón", reusable: true, x: 40, y: 500, width: 16, height: 16 } },
    { op: "insert", node: button("b-sm", "Botón sm", 0) },
    { op: "insert", node: button("b-md", "Botón md", 200) },
    { op: "insert", node: button("b-lg", "Botón", 400) },
    { op: "insert", node: { id: "box", type: "frame", name: "Caja", x: 0, y: 300, width: 400, height: 100 } },
    { op: "insert", parent: "box", node: { id: "card", type: "frame", name: "Botón", reusable: true, width: 50, height: 50 } },
  ]);
}

function combined(): { doc: JavDocument; setId: string } {
  const plan = combineAsVariantsOps(fixture(), ["b-md", "b-sm", "b-lg"]);
  const doc = apply(fixture(), plan);
  return { doc, setId: "select" in plan ? plan.select! : "" };
}

test("combinar: conjunto en el sitio del primero, en orden de capas, eje «Variante»", () => {
  const before = fixture();
  const plan = combineAsVariantsOps(before, ["b-md", "b-sm", "b-lg"]);
  const doc = apply(before, plan);
  assert.ok("select" in plan && plan.select);
  const set = node(doc, plan.select!);
  assert.equal(set.name, "Botón sm");
  assert.equal(set.layout, "horizontal");
  // Una fila: sin `wrap` (con `hug` + `wrap` el canvas apilaba una variante por fila).
  assert.equal(set.wrap, undefined);
  assert.equal(set.gap, 24);
  assert.equal(set.padding, 24);
  assert.equal(set.width, "hug");
  assert.equal(set.fill, undefined);
  assert.equal(set.x, 0);
  assert.deepEqual(set.children?.map((c) => c.id), ["b-sm", "b-md", "b-lg"]);
  // Antes de los iconos no hay nada: el conjunto ocupa el índice de «Botón sm».
  const roots = doc.pages[0].children.map((n) => n.id);
  assert.equal(roots.indexOf(set.id), before.pages[0].children.findIndex((n) => n.id === "b-sm"));
  assert.deepEqual(set.variantSet, { axes: [{ id: "variante", name: "Variante", values: ["Botón sm", "Botón md", "Botón"] }] });
  assert.deepEqual(node(doc, "b-md").variant, { variante: "Botón md" });
  assert.equal(node(doc, "b-md").x, undefined);
});

test("combinar: nombres repetidos → «Nombre 2»", () => {
  const doc = run(fixture(), [{ op: "update", id: "b-md", props: { name: "Botón sm" } }]);
  const out = apply(doc, combineAsVariantsOps(doc, ["b-sm", "b-md"]));
  assert.deepEqual(node(out, "b-md").variant, { variante: "Botón sm 2" });
});

test("combinar: motivos (ya en un conjunto, otro contenedor)", () => {
  assert.equal(problemOf(combineAsVariantsOps(fixture(), ["b-sm", "card"])), "Elige componentes del mismo contenedor");
  const { doc } = combined();
  assert.equal(problemOf(combineAsVariantsOps(doc, ["b-sm", "ico-arrow"])), "Elige componentes que no estén ya en un conjunto");
});

test("combinar: las propiedades de los componentes pasan al conjunto", () => {
  const doc = run(fixture(), [
    { op: "update", id: "b-sm", props: { componentProps: [{ id: "label", name: "Etiqueta", type: "text", default: "Comprar" }] } },
    { op: "update", id: "b-sm-label", props: { bind: { text: "label" } } },
  ]);
  const plan = combineAsVariantsOps(doc, ["b-sm", "b-md"]);
  const out = apply(doc, plan);
  const set = node(out, "select" in plan ? plan.select! : "");
  assert.equal(set.componentProps?.[0].id, "label");
  assert.equal(node(out, "b-sm").componentProps, undefined);
});

test("añadir variante a un componente suelto: conjunto alrededor y una segunda variante seleccionada", () => {
  const before = fixture();
  const plan = addVariantOps(before, "b-md");
  const doc = apply(before, plan);
  const set = locate(doc, "b-md")!.parent!;
  assert.equal(set.name, "Botón md");
  assert.equal(set.x, 200);
  assert.deepEqual(set.variantSet?.axes, [{ id: "propiedad", name: "Propiedad", values: ["Predeterminado", "Variante 2"] }]);
  assert.equal(set.children?.length, 2);
  const copy = set.children![1];
  assert.ok("select" in plan);
  assert.equal(plan.select, copy.id);
  assert.equal(copy.reusable, true);
  assert.equal(copy.name, "Botón md 2");
  assert.deepEqual(copy.variant, { propiedad: "Variante 2" });
  assert.notEqual(copy.children?.[0].id, "b-md-icon");
  assert.deepEqual(node(doc, "b-md").variant, { propiedad: "Predeterminado" });
});

test("añadir variante en un conjunto: primer valor libre del último eje, si no «Variante N» en el primero", () => {
  let { doc, setId } = combined();
  doc = apply(doc, addAxisOps(doc, setId));
  doc = apply(doc, addValueOps(doc, setId, "propiedad"));
  // Hay «Valor 2» libre en el último eje: «Botón md» + Valor 2.
  let plan = addVariantOps(doc, "b-md");
  doc = apply(doc, plan);
  const first = node(doc, "select" in plan ? plan.select! : "");
  assert.deepEqual(first.variant, { variante: "Botón md", propiedad: "Valor 2" });
  assert.equal(first.name, "Botón md 2");
  assert.equal(locate(doc, first.id)!.index, locate(doc, "b-md")!.index + 1);
  // Ya no queda libre para «Botón md»: «Variante 5» nuevo en el primer eje.
  plan = addVariantOps(doc, "b-md");
  doc = apply(doc, plan);
  const second = node(doc, "select" in plan ? plan.select! : "");
  assert.deepEqual(second.variant, { variante: "Variante 5", propiedad: "Predeterminado" });
  assert.deepEqual(node(doc, setId).variantSet?.axes[0].values, ["Botón sm", "Botón md", "Botón", "Variante 5"]);
});

test("ejes: añadir, renombrar (solo nombre) y quitar con bloqueos", () => {
  let { doc, setId } = combined();
  assert.equal(problemOf(removeAxisOps(doc, setId, "variante")), "Un conjunto necesita al menos una propiedad de variante");
  doc = apply(doc, addAxisOps(doc, setId));
  assert.deepEqual(node(doc, "b-sm").variant, { variante: "Botón sm", propiedad: "Predeterminado" });
  doc = apply(doc, renameAxisOps(doc, setId, "variante", "Tamaño"));
  assert.deepEqual(node(doc, setId).variantSet?.axes.map((a) => [a.id, a.name]), [["variante", "Tamaño"], ["propiedad", "Propiedad"]]);
  assert.deepEqual(renameAxisOps(doc, setId, "variante", "  "), { ops: [] });
  assert.equal(problemOf(removeAxisOps(doc, setId, "variante")), "Quitarla dejaría variantes repetidas: «Botón sm» y «Botón md»");
  doc = apply(doc, removeAxisOps(doc, setId, "propiedad"));
  assert.deepEqual(node(doc, "b-sm").variant, { variante: "Botón sm" });
  assert.equal(node(doc, setId).variantSet?.axes.length, 1);
});

test("valores: añadir, renombrar en todas las variantes y quitar bloqueado si se usa", () => {
  let { doc, setId } = combined();
  doc = apply(doc, renameValueOps(doc, setId, "variante", "Botón sm", "sm"));
  assert.deepEqual(node(doc, setId).variantSet?.axes[0].values, ["sm", "Botón md", "Botón"]);
  assert.deepEqual(node(doc, "b-sm").variant, { variante: "sm" });
  assert.equal(problemOf(renameValueOps(doc, setId, "variante", "sm", "Botón")), "Ya existe «Botón»");
  assert.equal(problemOf(removeValueOps(doc, setId, "variante", "sm")), "1 variante usa «sm»; cámbiala antes");
  doc = apply(doc, addValueOps(doc, setId, "variante"));
  assert.deepEqual(node(doc, setId).variantSet?.axes[0].values, ["sm", "Botón md", "Botón", "Valor 4"]);
  doc = apply(doc, removeValueOps(doc, setId, "variante", "Valor 4"));
  assert.deepEqual(node(doc, setId).variantSet?.axes[0].values, ["sm", "Botón md", "Botón"]);
});

test("valores de una variante: cambia y bloquea la combinación de otra", () => {
  let { doc, setId } = combined();
  doc = apply(doc, addValueOps(doc, setId, "variante"));
  doc = apply(doc, setVariantValuesOps(doc, "b-lg", { variante: "Valor 4" }));
  assert.deepEqual(node(doc, "b-lg").variant, { variante: "Valor 4" });
  assert.equal(problemOf(setVariantValuesOps(doc, "b-lg", { variante: "Botón sm" })), "Ya existe «Botón sm»");
  assert.deepEqual(setVariantValuesOps(doc, "b-lg", { variante: "Valor 4" }), { ops: [] });
});

test("crear propiedad desde una capa: default = su valor y vínculo en todas las variantes", () => {
  let { doc, setId } = combined();
  doc = run(doc, [{ op: "update", id: "b-lg-label", props: { text: "Otro" } }]);
  doc = apply(doc, createPropFromLayerOps(doc, "b-md-label", "text"));
  const def = node(doc, setId).componentProps?.[0];
  assert.deepEqual(def, { id: "etiqueta", name: "Etiqueta", type: "text", default: "Comprar" });
  for (const id of ["b-sm-label", "b-md-label", "b-lg-label"]) assert.deepEqual(node(doc, id).bind, { text: "etiqueta" });
  // D7: las equivalentes pintan el default.
  assert.equal(node(doc, "b-lg-label").text, "Comprar");

  doc = apply(doc, createPropFromLayerOps(doc, "b-md-icon", "visible"));
  assert.deepEqual(node(doc, setId).componentProps?.[1], { id: "icono", name: "Icono", type: "boolean", default: true });
  doc = apply(doc, createPropFromLayerOps(doc, "b-md-icon", "ref"));
  assert.deepEqual(node(doc, setId).componentProps?.[2], { id: "icono2", name: "Icono 2", type: "swap", default: "ico-arrow" });
  assert.deepEqual(node(doc, "b-sm-icon").bind, { visible: "icono", ref: "icono2" });
});

test("crear propiedad de intercambio: bloqueada si la anidada tiene cambios propios", () => {
  const doc = run(fixture(), [{ op: "update", id: "b-sm-icon", props: { fill: "#ff0000" } }]);
  assert.equal(problemOf(createPropFromLayerOps(doc, "b-sm-icon", "ref")), "Quita sus cambios propios para hacerla intercambiable");
});

test("añadir propiedad desde el menú: nombres por defecto e intercambio sin candidatos", () => {
  let doc = fixture();
  doc = apply(doc, addPropOps(doc, "b-sm", "boolean"));
  doc = apply(doc, addPropOps(doc, "b-sm", "boolean"));
  doc = apply(doc, addPropOps(doc, "b-sm", "text"));
  doc = apply(doc, addPropOps(doc, "b-sm", "swap"));
  assert.deepEqual(
    node(doc, "b-sm").componentProps?.map((d) => [d.id, d.name, d.type, d.default]),
    [
      ["visible", "Visible", "boolean", true],
      ["visible2", "Visible 2", "boolean", true],
      ["texto", "Texto", "text", "Texto"],
      ["componente", "Componente", "swap", "ico-arrow"],
    ],
  );
  const lonely = run(blankDocument("Solo"), [{ op: "insert", node: { id: "only", type: "frame", name: "Único", reusable: true } }]);
  assert.equal(problemOf(addPropOps(lonely, "only", "swap")), "No hay otros componentes en el documento");
});

test("añadir propiedad: tope de 24", () => {
  const props = Array.from({ length: 24 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, type: "boolean", default: true }));
  const doc = run(fixture(), [{ op: "update", id: "b-sm", props: { componentProps: props } }]);
  assert.equal(problemOf(addPropOps(doc, "b-sm", "text")), "Máximo 24 propiedades");
});

test("editar default actualiza las capas vinculadas; nombre y preferidos", () => {
  let { doc, setId } = combined();
  doc = apply(doc, createPropFromLayerOps(doc, "b-md-label", "text"));
  doc = apply(doc, editPropOps(doc, setId, "etiqueta", { default: "Pagar", name: "Etiqueta CTA" }));
  assert.equal(node(doc, setId).componentProps?.[0].name, "Etiqueta CTA");
  for (const id of ["b-sm-label", "b-md-label", "b-lg-label"]) assert.equal(node(doc, id).text, "Pagar");
  doc = apply(doc, createPropFromLayerOps(doc, "b-md-icon", "visible"));
  doc = apply(doc, editPropOps(doc, setId, "icono", { default: false }));
  assert.equal(node(doc, "b-sm-icon").visible, false);
  doc = apply(doc, createPropFromLayerOps(doc, "b-md-icon", "ref"));
  doc = apply(doc, editPropOps(doc, setId, "icono2", { preferred: ["ico-heart"] }));
  assert.deepEqual(node(doc, setId).componentProps?.[2], { id: "icono2", name: "Icono 2", type: "swap", default: "ico-arrow", preferred: ["ico-heart"] });
  doc = apply(doc, editPropOps(doc, setId, "icono2", { default: "ico-heart" }));
  assert.equal(node(doc, "b-lg-icon").ref, "ico-heart");
  assert.equal(problemOf(editPropOps(doc, setId, "icono2", { preferred: Array.from({ length: 9 }, (_, i) => `x${i}`) })), "Máximo 8 preferidos");
  assert.deepEqual(editPropOps(doc, setId, "icono2", { name: "Icono 2" }), { ops: [] });
});

test("renombrar propiedad: el nombre queda libre entre las demás", () => {
  let { doc, setId } = combined();
  doc = apply(doc, addPropOps(doc, setId, "boolean"));
  doc = apply(doc, addPropOps(doc, setId, "text"));
  doc = apply(doc, editPropOps(doc, setId, "texto", { name: "Visible" }));
  assert.deepEqual(node(doc, setId).componentProps?.map((d) => d.name), ["Visible", "Visible 2"]);
  // Su propio nombre no cuenta como ocupado: renombrarla igual no cambia nada.
  assert.deepEqual(editPropOps(doc, setId, "visible", { name: "Visible" }), { ops: [] });
});

test("quitar propiedad: definición, vínculos y valores de las instancias", () => {
  let { doc, setId } = combined();
  doc = apply(doc, createPropFromLayerOps(doc, "b-md-label", "text"));
  doc = apply(doc, createPropFromLayerOps(doc, "b-md-icon", "visible"));
  doc = run(doc, [
    { op: "insert", node: { id: "i1", type: "instance", ref: "b-sm", x: 0, y: 900, propValues: { etiqueta: "Pagar", icono: false } } },
    { op: "insert", node: { id: "i2", type: "instance", ref: "b-lg", x: 200, y: 900, propValues: { etiqueta: "Ya" } } },
  ]);
  doc = apply(doc, removePropOps(doc, setId, "etiqueta"));
  assert.deepEqual(node(doc, setId).componentProps?.map((d) => d.id), ["icono"]);
  for (const id of ["b-sm-label", "b-md-label", "b-lg-label"]) assert.equal(node(doc, id).bind, undefined);
  assert.deepEqual(node(doc, "i1").propValues, { icono: false });
  assert.equal(node(doc, "i2").propValues, undefined);
  doc = apply(doc, removePropOps(doc, setId, "icono"));
  assert.equal(node(doc, setId).componentProps, undefined);
  assert.equal(node(doc, "b-sm-icon").bind, undefined);
});

test("vincular a una propiedad existente y soltar el vínculo", () => {
  let { doc, setId } = combined();
  doc = apply(doc, addPropOps(doc, setId, "text"));
  doc = apply(doc, bindOps(doc, "b-sm-label", "text", "texto"));
  for (const id of ["b-sm-label", "b-md-label", "b-lg-label"]) {
    assert.deepEqual(node(doc, id).bind, { text: "texto" });
    assert.equal(node(doc, id).text, "Texto");
  }
  assert.equal(problemOf(bindOps(doc, "b-sm-icon", "visible", "texto")), '"texto" es una propiedad de texto; usa una booleana');
  doc = apply(doc, bindOps(doc, "b-sm-label", "text", null));
  for (const id of ["b-sm-label", "b-md-label", "b-lg-label"]) assert.equal(node(doc, id).bind, undefined);
  assert.equal(problemOf(bindOps(doc, "b-sm", "visible", "texto")), "Solo las capas de dentro de un componente se vinculan");
});

test("las variantes del conjunto quedan válidas para variantSetInfo", () => {
  const { doc, setId } = combined();
  const info = variantSetInfo(doc, setId);
  assert.deepEqual(info?.variants.map((v) => v.id), ["b-sm", "b-md", "b-lg"]);
});

test("U11: añadir variante remapea las capas de los requisitos (sin huérfanos falsos)", () => {
  const before = fixture();
  node(before, "b-md").devRequirements = [{ id: "r1", text: "Icono visible", layer: "b-md-icon" }];
  const plan = addVariantOps(before, "b-md");
  const doc = apply(before, plan);
  const copy = locate(doc, "b-md")!.parent!.children![1]!;
  const layer = copy.devRequirements![0]!.layer!;
  assert.notEqual(layer, "b-md-icon");
  assert.equal(copy.children!.some((c) => c.id === layer), true);
});

test("U10: añadir variante remapea las capas del recibo de importación", () => {
  const before = fixture();
  node(before, "b-md").importReceipt = {
    v: 1, kind: "web", origin: "https://example.com", scope: "page", device: "desktop", width: 1280,
    counts: { nodes: 2, texts: 0, images: 1, svgs: 0, placeholders: 1, blocked: 0 },
    issues: [], missing: { ids: ["b-md-icon"], total: 3 },
  };
  const doc = apply(before, addVariantOps(before, "b-md"));
  const copy = locate(doc, "b-md")!.parent!.children![1]!;
  const { ids, total } = copy.importReceipt!.missing;
  assert.equal(total, 3);
  assert.equal(ids.length, 1);
  assert.notEqual(ids[0], "b-md-icon");
  assert.equal(copy.children!.some((c) => c.id === ids[0]), true);
  assert.deepEqual(locate(doc, "b-md")!.node.importReceipt!.missing.ids, ["b-md-icon"]);
});
