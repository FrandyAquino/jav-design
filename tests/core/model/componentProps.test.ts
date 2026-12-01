import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import {
  boundLayers,
  checkComponentProps,
  effectivePropValues,
  MAX_COMPONENT_PROPS,
  MAX_PROP_TEXT,
  MAX_SWAP_PREFERRED,
  PROP_ID,
  propDefsOf,
  propIdFrom,
  propOwnerOf,
  bindingOwnerOf,
  repairComponentModel,
  RESERVED_PROP_IDS,
  swapCandidates,
  swapCycle,
  createSwapCycleCheck,
} from "../../../src/core/model/componentProps.ts";
import { repairDocument } from "../../../src/core/model/schema.ts";
import { components, locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";

const variant = (id: string, size: string): JavNode => ({
  type: "frame",
  id,
  name: `Botón ${size}`,
  reusable: true,
  layout: "horizontal",
  variant: { size },
  children: [
    { type: "instance", id: `${id}-icon`, name: "Icono", ref: "ico-arrow", bind: { visible: "showIcon", ref: "icon" } },
    { type: "text", id: `${id}-label`, name: "Etiqueta", text: "Comprar", bind: { text: "label" } },
  ],
});

/**
 * Iconos «Flecha» y «Corazón»; conjunto «Botón» (size md/lg) con label (texto), showIcon (booleana) e icon
 * (intercambio); «Tarjeta» suelta con una booleana y una instancia del botón; «Pantalla» con instancias.
 */
function fixture(): JavDocument {
  return applyOps(blankDocument("Props"), [
    { op: "insert", node: { type: "frame", id: "ico-arrow", name: "Flecha", reusable: true, x: 0, y: 500, width: 16, height: 16 } },
    { op: "insert", node: { type: "frame", id: "ico-heart", name: "Corazón", reusable: true, x: 40, y: 500, width: 16, height: 16 } },
    {
      op: "insert",
      node: {
        type: "frame",
        id: "set",
        name: "Botón",
        x: 0,
        y: 0,
        variantSet: { axes: [{ id: "size", name: "Tamaño", values: ["md", "lg"] }] },
        componentProps: [
          { id: "label", name: "Etiqueta", type: "text", default: "Comprar" },
          { id: "showIcon", name: "Icono", type: "boolean", default: true },
          { id: "icon", name: "Icono intercambiable", type: "swap", default: "ico-arrow", preferred: ["ico-heart"] },
        ],
        children: [variant("b-md", "md"), variant("b-lg", "lg")],
      },
    },
    {
      op: "insert",
      node: {
        type: "frame",
        id: "card",
        name: "Tarjeta",
        reusable: true,
        x: 400,
        y: 0,
        componentProps: [{ id: "showFooter", name: "Pie", type: "boolean", default: false }],
        children: [
          { type: "frame", id: "card-footer", name: "Pie", bind: { visible: "showFooter" } },
          { type: "instance", id: "card-btn", ref: "b-md" },
        ],
      },
    },
    {
      op: "insert",
      node: {
        type: "frame",
        id: "screen",
        name: "Pantalla",
        x: 0,
        y: 1000,
        children: [
          { type: "instance", id: "i1", name: "Pagar", ref: "b-lg", propValues: { label: "Pagar", showIcon: false } },
          { type: "instance", id: "i2", ref: "b-md", propValues: { icon: "ico-heart" } },
          { type: "instance", id: "i3", ref: "card" },
        ],
      },
    },
  ]).doc;
}

const node = (doc: JavDocument, id: string) => locate(doc, id)!.node;
const touched = (entries: Record<string, number>) => new Map(Object.entries(entries));

test("constantes y PROP_ID", () => {
  assert.equal(MAX_COMPONENT_PROPS, 24);
  assert.equal(MAX_SWAP_PREFERRED, 8);
  assert.equal(MAX_PROP_TEXT, 2000);
  assert.ok(PROP_ID.test("mostrarIcono"));
  assert.ok(!PROP_ID.test("MostrarIcono"));
  assert.ok(!PROP_ID.test("1a"));
  assert.ok(!PROP_ID.test("a".repeat(33)));
  for (const id of ["class", "default", "children", "className", "key", "ref", "constructor", "prototype", "__proto__"]) assert.ok(RESERVED_PROP_IDS.has(id), id);
});

test("propIdFrom: tildes, vacío, choques y reservados", () => {
  assert.equal(propIdFrom("Mostrar icono", new Set()), "mostrarIcono");
  assert.equal(propIdFrom("Título del botón", new Set()), "tituloDelBoton");
  assert.equal(propIdFrom("  ", new Set()), "prop");
  assert.equal(propIdFrom("¡¿?!", new Set(["prop"])), "prop2");
  assert.equal(propIdFrom("Mostrar icono", new Set(["mostrarIcono", "mostrarIcono2"])), "mostrarIcono3");
  assert.equal(propIdFrom("class", new Set()), "class2");
  assert.equal(propIdFrom("Key", new Set()), "key2");
  assert.equal(propIdFrom("3 iconos", new Set()), "iconos");
  const long = propIdFrom("a".repeat(40), new Set(["a".repeat(32)]));
  assert.equal(long, "a".repeat(31) + "2");
  assert.ok(PROP_ID.test(long));
});

test("propOwnerOf / bindingOwnerOf / propDefsOf: suelto y variante → conjunto", () => {
  const doc = fixture();
  assert.equal(propOwnerOf(doc, "b-md")?.id, "set");
  assert.equal(propOwnerOf(doc, "card")?.id, "card");
  assert.equal(propOwnerOf(doc, "screen"), null);
  assert.equal(propOwnerOf(doc, "set"), null);
  assert.equal(bindingOwnerOf(doc, "b-lg-label")?.id, "set");
  assert.equal(bindingOwnerOf(doc, "card-footer")?.id, "card");
  assert.equal(bindingOwnerOf(doc, "card"), null);
  assert.equal(bindingOwnerOf(doc, "i1"), null);
  assert.deepEqual(propDefsOf(doc, "b-lg").map((d) => d.id), ["label", "showIcon", "icon"]);
  assert.deepEqual(propDefsOf(doc, "card").map((d) => d.id), ["showFooter"]);
  assert.deepEqual(propDefsOf(doc, "ico-arrow"), []);
});

test("effectivePropValues: default, valor y valor de tipo erróneo ignorado", () => {
  const doc = fixture();
  assert.deepEqual([...effectivePropValues(doc, node(doc, "i1"))], [["label", "Pagar"], ["showIcon", false], ["icon", "ico-arrow"]]);
  assert.deepEqual([...effectivePropValues(doc, node(doc, "i2"))], [["label", "Comprar"], ["showIcon", true], ["icon", "ico-heart"]]);
  node(doc, "i2").propValues = { label: true as unknown as string, showIcon: "no" as unknown as boolean, icon: "screen" };
  assert.deepEqual([...effectivePropValues(doc, node(doc, "i2"))], [["label", "Comprar"], ["showIcon", true], ["icon", "ico-arrow"]]);
  assert.deepEqual([...effectivePropValues(doc, node(doc, "i3"))], [["showFooter", false]]);
  assert.equal(effectivePropValues(doc, node(doc, "screen")).size, 0);
});

test("boundLayers en todas las variantes", () => {
  const doc = fixture();
  assert.deepEqual(boundLayers(doc, "set", "label").map((n) => n.id), ["b-md-label", "b-lg-label"]);
  assert.deepEqual(boundLayers(doc, "set", "icon").map((n) => n.id), ["b-md-icon", "b-lg-icon"]);
  assert.deepEqual(boundLayers(doc, "card", "showFooter").map((n) => n.id), ["card-footer"]);
  assert.deepEqual(boundLayers(doc, "set", "nada"), []);
});

test("swapCycle: directo, por variante y transitivo por ref y por default", () => {
  const doc = fixture();
  assert.equal(swapCycle(doc, "set", "ico-heart"), false);
  assert.equal(swapCycle(doc, "set", "set"), true);
  assert.equal(swapCycle(doc, "set", "b-lg"), true);
  // La tarjeta contiene una instancia de una variante del botón.
  assert.equal(swapCycle(doc, "set", "card"), true);
  assert.equal(swapCycle(doc, "card", "ico-arrow"), false);
  // Transitivo por `default`: «Contenedor» tiene una propiedad de intercambio cuyo default es la tarjeta.
  const next = applyOps(doc, [
    {
      op: "insert",
      node: {
        type: "frame",
        id: "holder",
        name: "Contenedor",
        reusable: true,
        x: 800,
        y: 0,
        componentProps: [{ id: "slotComp", name: "Hueco", type: "swap", default: "card" }],
      },
    },
  ]).doc;
  assert.equal(swapCycle(next, "card", "holder"), true);
  assert.equal(swapCycle(next, "holder", "ico-heart"), false);
});

test("swapCandidates: preferidos primero, sin el dueño ni ciclos", () => {
  const doc = fixture();
  const { preferred, others } = swapCandidates(doc, "set", "icon");
  assert.deepEqual(preferred.map((n) => n.id), ["ico-heart"]);
  assert.deepEqual(others.map((n) => n.id), ["ico-arrow"]);
  const card = swapCandidates(doc, "card", "showFooter");
  assert.deepEqual(card.preferred, []);
  assert.deepEqual(card.others.map((n) => n.id), ["ico-arrow", "ico-heart", "b-md", "b-lg"]);
});

test("swapCandidates recorre una sola vez las dependencias compartidas por sus candidatos", () => {
  const doc = blankDocument("Dependencias compartidas");
  let reads = 0;
  const shared: JavNode = { id: "shared", type: "frame", reusable: true };
  Object.defineProperty(shared, "componentProps", { get: () => { reads++; return []; } });
  doc.pages[0]!.children = [
    { id: "owner", type: "frame", reusable: true }, shared,
    ...Array.from({ length: 12 }, (_, i): JavNode => ({ id: `candidate-${i}`, type: "frame", reusable: true, children: [{ id: `instance-${i}`, type: "instance", ref: "shared" }] })),
  ];
  const result = swapCandidates(doc, "owner", "");
  assert.equal(result.others.length, 13);
  assert.equal(reads, 1, "las aristas del mismo componente se calculan una vez dentro de esta consulta");
});

test("swapCandidates conserva ciclos de variantes y vuelve a leer el documento mutable en cada consulta", () => {
  const doc = structuredClone(fixture());
  const candidates = () => swapCandidates(doc, "card", "showFooter").others.map(n => n.id);
  const reference = () => components(doc).filter(n => !swapCycle(doc, "card", n.id)).map(n => n.id);
  assert.deepEqual(candidates(), reference());
  assert.deepEqual(candidates(), ["ico-arrow", "ico-heart", "b-md", "b-lg"]);
  doc.variables.accent = { type: "color", value: "#ff0000" };
  assert.deepEqual(candidates(), reference(), "las variables no cambian el grafo de componentes");
  const icon = node(doc, "set").componentProps!.find(def => def.id === "icon")!;
  assert.equal(icon.type, "swap");
  icon.default = "card";
  assert.deepEqual(candidates(), ["ico-arrow", "ico-heart"], "el nuevo default de las variantes ahora llega al dueño");
  assert.deepEqual(candidates(), reference());
  icon.default = "ico-arrow";
  assert.deepEqual(candidates(), reference(), "restaurar el default elimina el ciclo sin cambiar identidad del documento");
  assert.deepEqual(candidates(), ["ico-arrow", "ico-heart", "b-md", "b-lg"]);
});

test("checkComponentProps: documento válido sin errores ni avisos", () => {
  const doc = fixture();
  const all = touched(Object.fromEntries(["set", "b-md", "b-md-icon", "b-md-label", "b-lg-label", "card", "card-footer", "i1", "i2", "i3"].map((id) => [id, 0])));
  assert.deepEqual(checkComponentProps(doc, all), { errors: [], warnings: [] });
});

test("checkComponentProps: componentProps en una variante, fuera de sitio, repetido o igual a un eje", () => {
  const doc = fixture();
  node(doc, "b-md").componentProps = [{ id: "x", name: "X", type: "boolean", default: true }];
  node(doc, "screen").componentProps = [{ id: "x", name: "X", type: "boolean", default: true }];
  let r = checkComponentProps(doc, touched({ "b-md": 1, screen: 2 }));
  assert.deepEqual(r.errors, [{ opIndex: 1, message: "componentProps: «Botón md» es una variante; las propiedades van en el conjunto «Botón»" }]);
  assert.deepEqual(r.warnings, ["componentProps ignorado en «Pantalla»: solo un componente o un conjunto de variantes tiene propiedades"]);
  assert.equal(node(doc, "screen").componentProps, undefined);

  const doc2 = fixture();
  node(doc2, "set").componentProps!.push({ id: "size", name: "Tamaño", type: "text", default: "" });
  r = checkComponentProps(doc2, touched({ set: 0 }));
  assert.deepEqual(r.errors.map((e) => e.message), ['componentProps: "size" está repetido o es un eje del conjunto']);
  node(doc2, "set").componentProps!.pop();
  node(doc2, "set").componentProps!.push({ id: "label", name: "Otra", type: "text", default: "" });
  r = checkComponentProps(doc2, touched({ set: 0 }));
  assert.deepEqual(r.errors.map((e) => e.message), ['componentProps: "label" está repetido o es un eje del conjunto']);
});

test("checkComponentProps: swap con algo que no es componente o que crearía un ciclo", () => {
  const doc = fixture();
  node(doc, "card").componentProps = [{ id: "inner", name: "Dentro", type: "swap", default: "screen" }];
  let r = checkComponentProps(doc, touched({ card: 0 }));
  assert.deepEqual(r.errors.map((e) => e.message), ['componentProps "inner": "screen" no es un componente (reusable: true)']);
  node(doc, "card").componentProps = [{ id: "inner", name: "Dentro", type: "swap", default: "ico-arrow", preferred: ["nada"] }];
  r = checkComponentProps(doc, touched({ card: 0 }));
  assert.deepEqual(r.errors.map((e) => e.message), ['componentProps "inner": "nada" no es un componente (reusable: true)']);
  node(doc, "set").componentProps![2] = { id: "icon", name: "Icono", type: "swap", default: "card" };
  r = checkComponentProps(doc, touched({ set: 3 }));
  assert.deepEqual(r.errors, [{ opIndex: 3, message: 'componentProps "icon": «Tarjeta» contiene a «Botón»; intercambiarlo crearía un ciclo' }]);
});

test("checkComponentProps: bind fuera de un componente o en su raíz se quita con aviso", () => {
  const doc = fixture();
  node(doc, "screen").bind = { visible: "x" };
  node(doc, "card").bind = { visible: "showFooter" };
  const r = checkComponentProps(doc, touched({ screen: 0, card: 1 }));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, [
    "bind ignorado en «Tarjeta»: solo las capas de dentro de un componente se vinculan",
    "bind ignorado en «Pantalla»: solo las capas de dentro de un componente se vinculan",
  ]);
  assert.equal(node(doc, "screen").bind, undefined);
  assert.equal(node(doc, "card").bind, undefined);
});

test("checkComponentProps: bind a propiedad inexistente (tocado) es error; quitada por el lote, aviso", () => {
  const doc = fixture();
  node(doc, "card-footer").bind = { visible: "nada" };
  let r = checkComponentProps(doc, touched({ "card-footer": 2 }));
  assert.deepEqual(r.errors, [
    { opIndex: 2, message: 'bind.visible: «Pie» apunta a "nada", que no es una propiedad de «Tarjeta» (propiedades: showFooter)' },
  ]);
  const doc2 = fixture();
  node(doc2, "set").componentProps = node(doc2, "set").componentProps!.filter((d) => d.id !== "label");
  r = checkComponentProps(doc2, touched({ set: 0 }));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, ['2 capas de «Botón» siguen vinculadas a "label", que ya no existe: se ignora el vínculo']);
});

test("checkComponentProps: campo y tipo incompatibles", () => {
  const doc = fixture();
  node(doc, "card-footer").bind = { text: "showFooter" };
  node(doc, "b-md-label").bind = { ref: "icon" };
  node(doc, "b-lg-label").bind = { visible: "label" };
  node(doc, "b-lg-icon").bind = { ref: "showIcon" };
  const r = checkComponentProps(doc, touched({ "card-footer": 0, "b-md-label": 1, "b-lg-label": 2, "b-lg-icon": 3 }));
  assert.deepEqual(r.errors.map((e) => e.message), [
    'bind.text: solo un texto puede vincular su contenido (tipo "frame")',
    'bind.ref: solo una instancia puede ser intercambiable (tipo "text")',
    'bind.visible: "label" es una propiedad de texto; usa una booleana',
    'bind.ref: "showIcon" es una propiedad booleana; usa una de intercambio',
  ]);
});

test("checkComponentProps: instancia intercambiable con cambios propios", () => {
  const doc = fixture();
  Object.assign(node(doc, "b-md-icon"), { x: 4, width: 16, fill: "#f00", overrides: { a: { visible: false } } });
  const r = checkComponentProps(doc, touched({ "b-md-icon": 5 }));
  assert.deepEqual(r.errors, [{ opIndex: 5, message: '«Icono» es intercambiable ("icon"): solo admite posición y tamaño propios; quita fill, overrides' }]);
});

test("checkComponentProps: propValues fuera de sitio, clave, tipo y ciclo", () => {
  const doc = fixture();
  node(doc, "screen").propValues = { label: "x" };
  let r = checkComponentProps(doc, touched({ screen: 0 }));
  assert.deepEqual(r.warnings, ["propValues ignorado en «Pantalla»: solo las instancias tienen valores de propiedades"]);
  assert.equal(node(doc, "screen").propValues, undefined);

  node(doc, "i1").propValues = { nada: true };
  r = checkComponentProps(doc, touched({ i1: 1 }));
  assert.deepEqual(r.errors.map((e) => e.message), ['propValues: "nada" no es una propiedad de «Botón» (propiedades: label, showIcon, icon)']);
  node(doc, "i3").propValues = { nada: true };
  r = checkComponentProps(doc, touched({ i3: 1 }));
  assert.deepEqual(r.errors.map((e) => e.message), ['propValues: "nada" no es una propiedad de «Tarjeta» (propiedades: showFooter)']);

  const expect = (values: Record<string, string | boolean>, message: string) => {
    node(doc, "i1").propValues = values;
    assert.deepEqual(checkComponentProps(doc, touched({ i1: 0 })).errors.map((e) => e.message), [message]);
  };
  expect({ showIcon: "sí" }, "propValues.showIcon: «Botón» espera true o false");
  expect({ label: false }, "propValues.label: «Botón» espera un texto");
  expect({ icon: "screen" }, "propValues.icon: «Botón» espera el id de un componente");
  expect({ icon: "card" }, "propValues.icon: «Tarjeta» contiene a «Botón»; crearía un ciclo");
});

test("checkComponentProps: lo no tocado no da error", () => {
  const doc = fixture();
  node(doc, "i1").propValues = { nada: true };
  node(doc, "card-footer").bind = { visible: "nada" };
  assert.deepEqual(checkComponentProps(doc, touched({ i2: 0 })), { errors: [], warnings: [] });
});

test("repairComponentModel: claves en overrides y en tipos imposibles", () => {
  const doc = fixture();
  Object.assign(node(doc, "b-md-label"), { variantSet: { axes: [] }, variant: { size: "md" }, componentProps: [], propValues: { a: true } });
  node(doc, "i1").overrides = { "b-lg-label": { text: "Hola", bind: { text: "label" } }, "b-lg-icon": { propValues: { a: true } } } as JavNode["overrides"];
  const dropped: string[] = [];
  repairComponentModel(doc.pages, dropped);
  assert.deepEqual(dropped.sort(), [
    "b-md-label.componentProps",
    "b-md-label.propValues",
    "b-md-label.variant",
    "b-md-label.variantSet",
    "i1/b-lg-icon.propValues",
    "i1/b-lg-label.bind",
  ]);
  assert.deepEqual(node(doc, "i1").overrides, { "b-lg-label": { text: "Hola" } });
  // Lo estructural se conserva.
  assert.deepEqual(node(doc, "b-lg-label").bind, { text: "label" });
  assert.ok(node(doc, "set").variantSet);
});

test("repairDocument: un documento con variantes válido y uno actual no cambian", () => {
  for (const doc of [fixture(), blankDocument("Actual")]) {
    const before = JSON.stringify(doc);
    assert.deepEqual(repairDocument(doc), []);
    assert.equal(JSON.stringify(doc), before);
  }
});

test("repairDocument: quita valores con forma inválida y claves en overrides", () => {
  const doc = fixture();
  (node(doc, "set") as unknown as Record<string, unknown>).variantSet = { axes: [{ id: "class", name: "x", values: ["a"] }] };
  node(doc, "i2").overrides = { "b-md-label": { text: "x", propValues: { label: "y" } } } as JavNode["overrides"];
  const dropped = repairDocument(doc);
  assert.ok(dropped.includes("set.variantSet"));
  assert.ok(dropped.includes("i2/b-md-label.propValues"));
  assert.deepEqual(node(doc, "i2").overrides, { "b-md-label": { text: "x" } });
});

test("índice de ciclos por snapshot conserva transitividad y no sobrevive a otra exportación", () => {
  const doc = blankDocument("Ciclos");
  doc.pages[0]!.children = [
    { id: "a", type: "frame", reusable: true, children: [] },
    { id: "b", type: "frame", reusable: true, children: [{ id: "ba", type: "instance", ref: "a" }] },
    { id: "c", type: "frame", reusable: true, children: [{ id: "cb", type: "instance", ref: "b" }] },
  ];
  const check = createSwapCycleCheck(doc);
  for (let i = 0; i < 100; i++) {
    assert.equal(check("a", "c"), true);
    assert.equal(check("c", "a"), false);
  }
  const next = structuredClone(doc);
  next.pages[0]!.children[1]!.children = [];
  assert.equal(createSwapCycleCheck(next)("a", "c"), false);
  assert.equal(check("a", "c"), true);
});
