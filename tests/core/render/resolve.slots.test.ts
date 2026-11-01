import assert from "node:assert/strict";
import { test } from "node:test";
import { locate, walk } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode, ThemeAxis } from "../../../src/core/model/types.ts";
import { expandInstance, findResolved } from "../../../src/core/render/resolve.ts";
import { modesAt } from "../../../src/core/render/theme.ts";

const AXES: ThemeAxis[] = [{ id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] }];

/**
 * «Tarjeta» (card) con el slot «Cuerpo» en tema Oscuro y el slot «Acciones»; «Panel» (panel) es un componente
 * que contiene una instancia de la tarjeta con su cuerpo relleno; «Fila» (row) sin slots.
 */
function fixture(): JavDocument {
  const children: JavNode[] = [
    { id: "row", type: "frame", name: "Fila", reusable: true, width: 200, height: 32, children: [{ id: "row-label", type: "text", text: "Fila" }] },
    {
      id: "card",
      type: "frame",
      name: "Tarjeta",
      reusable: true,
      width: 240,
      height: 300,
      layout: "vertical",
      children: [
        { id: "card-title", type: "text", text: "Título" },
        { id: "card-body", type: "frame", name: "Cuerpo", width: 240, height: 120, layout: "vertical", theme: { modo: "oscuro" }, slot: {}, children: [] },
        { id: "card-actions", type: "frame", name: "Acciones", width: 240, height: 40, slot: {}, children: [] },
      ],
    },
    {
      id: "panel",
      type: "frame",
      name: "Panel",
      reusable: true,
      width: 400,
      height: 400,
      children: [
        {
          id: "p-card",
          type: "instance",
          ref: "card",
          children: [{ id: "p-content", type: "text", text: "Del panel", slotOf: "card-body" }],
        },
      ],
    },
    {
      id: "screen",
      type: "frame",
      name: "Pantalla",
      width: 400,
      height: 800,
      children: [
        {
          id: "c1",
          type: "instance",
          ref: "card",
          overrides: { "card-title": { text: "Otro título" }, "card-body": { fill: "#FF0000" } },
          children: [
            { id: "r1", type: "instance", ref: "row", slotOf: "card-body" },
            { id: "a1", type: "text", text: "OK", slotOf: "card-actions" },
            { id: "orph", type: "text", text: "Huérfano", slotOf: "gone" },
            { id: "r2", type: "frame", width: 10, height: 10, slotOf: "card-body", children: [{ id: "r2-t", type: "text", text: "x" }] },
          ],
        },
        { id: "c2", type: "instance", ref: "card" },
        { id: "pi", type: "instance", ref: "panel", overrides: { "p-content": { text: "Cambiado" } } },
      ],
    },
  ];
  return {
    format: "jav",
    version: 2,
    name: "t",
    variables: {},
    themes: AXES,
    pages: [{ id: "page-1", name: "Página 1", children }],
    meta: { createdWith: "Jav Design", createdAt: "x", updatedAt: "x" },
  };
}

const node = (doc: JavDocument, id: string): JavNode => locate(doc, id)!.node;
const find = (root: JavNode, id: string): JavNode | undefined => {
  let hit: JavNode | undefined;
  walk([root], (n) => {
    if (n.id === id) hit = n;
  });
  return hit;
};

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

test("expandInstance coloca el contenido en su slot con las mismas referencias, sin mutar el documento", () => {
  const doc = fixture();
  const before = structuredClone(doc);
  deepFreeze(doc);
  const expanded = expandInstance(doc, node(doc, "c1"))!;
  const body = find(expanded, "c1/card-body")!;
  const actions = find(expanded, "c1/card-actions")!;
  assert.deepEqual(body.children?.map((c) => c.id), ["r1", "r2"]);
  assert.equal(body.children![0], node(doc, "r1"));
  assert.equal(body.children![1], node(doc, "r2"));
  assert.equal(actions.children![0], node(doc, "a1"));
  // El frame slot conserva `slot` (lo lee el canvas) y los overrides del slot se aplican al frame, no al contenido.
  assert.deepEqual(body.slot, {});
  assert.equal(body.fill, "#FF0000");
  assert.equal(node(doc, "r1").fill, undefined);
  assert.equal(find(expanded, "c1/card-title")?.text, "Otro título");
  // El contenido no se prefija ni se duplica.
  assert.equal(find(expanded, "c1/r1"), undefined);
  assert.deepEqual(doc, before);
});

test("los huérfanos no se colocan y una instancia vacía deja sus slots vacíos", () => {
  const doc = fixture();
  const expanded = expandInstance(doc, node(doc, "c1"))!;
  assert.equal(find(expanded, "orph"), undefined);
  const empty = expandInstance(doc, node(doc, "c2"))!;
  assert.deepEqual(find(empty, "c2/card-body")?.children, []);
  assert.deepEqual(find(empty, "c2/card-actions")?.children, []);
});

test("una instancia dentro del contenido se expande aparte, como cualquier instancia", () => {
  const doc = fixture();
  const expanded = expandInstance(doc, node(doc, "c1"))!;
  const r1 = find(expanded, "r1")!;
  assert.equal(r1.type, "instance");
  const inner = expandInstance(doc, r1)!;
  assert.equal(find(inner, "r1/row-label")?.text, "Fila");
  assert.equal(findResolved(doc, "r1/row-label")?.text, "Fila");
  assert.equal(findResolved(doc, "r2-t")?.text, "x");
});

test("un componente con una instancia que rellena su slot: el contenido viaja con las instancias del componente", () => {
  const doc = fixture();
  deepFreeze(doc);
  const expanded = expandInstance(doc, node(doc, "pi"))!;
  const body = find(expanded, "pi/p-card/card-body")!;
  assert.deepEqual(body.children?.map((c) => c.id), ["pi/p-content"]);
  // Dentro del componente el contenido es interno de la instancia de fuera: sus overrides lo alcanzan.
  assert.equal(body.children![0].text, "Cambiado");
  assert.equal(node(doc, "p-content").text, "Del panel");
  // Y la instancia del propio componente lo pinta tal cual.
  const own = expandInstance(doc, node(doc, "p-card"))!;
  assert.equal(find(own, "p-card/card-body")?.children?.[0], node(doc, "p-content"));
});

test("modesAt del contenido = modos del slot (tema en el componente)", () => {
  const doc = fixture();
  assert.deepEqual(modesAt(doc, "c1/card-body"), { modo: "oscuro" });
  assert.deepEqual(modesAt(doc, "r1"), { modo: "oscuro" });
  assert.deepEqual(modesAt(doc, "r2-t"), { modo: "oscuro" });
  assert.deepEqual(modesAt(doc, "r1/row-label"), { modo: "oscuro" });
  assert.deepEqual(modesAt(doc, "a1"), { modo: "claro" });
  // Un huérfano hereda de la instancia; su propio tema manda.
  assert.deepEqual(modesAt(doc, "orph"), { modo: "claro" });
  node(doc, "a1").theme = { modo: "oscuro" };
  assert.deepEqual(modesAt(doc, "a1"), { modo: "oscuro" });
  // El tema de la instancia llega al contenido de un slot sin tema propio.
  node(doc, "c1").theme = { modo: "oscuro" };
  node(doc, "a1").theme = undefined;
  assert.deepEqual(modesAt(doc, "a1"), { modo: "oscuro" });
});

test("documentos sin slots: expandInstance igual que antes", () => {
  const doc = fixture();
  const plain = expandInstance(doc, node(doc, "c2"))!;
  assert.deepEqual(
    plain.children?.map((c) => c.id),
    ["c2/card-title", "c2/card-body", "c2/card-actions"],
  );
  assert.equal(plain.reusable, undefined);
});
