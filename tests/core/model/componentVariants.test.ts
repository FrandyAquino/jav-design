import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import {
  checkVariantSets,
  isVariantSet,
  layerPath,
  matchLayer,
  MAX_SET_VARIANTS,
  pickVariant,
  setOfVariant,
  usedValues,
  variantSetInfo,
  variantSets,
} from "../../../src/core/model/componentVariants.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";

const variantNode = (id: string, name: string, variant: Record<string, string>, label = "Comprar"): JavNode => ({
  type: "frame",
  id,
  name,
  reusable: true,
  width: 120,
  height: 40,
  variant,
  children: [
    { type: "frame", id: `${id}-content`, name: "Contenido", children: [{ type: "text", id: `${id}-label`, name: "Etiqueta", text: label }] },
  ],
});

/** Conjunto «Botón» (size sm/md/lg × state normal/hover) con 4 variantes y un frame suelto. */
function fixture(): JavDocument {
  return applyOps(blankDocument("Variantes"), [
    {
      op: "insert",
      node: {
        type: "frame",
        id: "set",
        name: "Botón",
        x: 0,
        y: 0,
        variantSet: {
          axes: [
            { id: "size", name: "Tamaño", values: ["sm", "md", "lg"] },
            { id: "state", name: "Estado", values: ["normal", "hover"] },
          ],
        },
        children: [
          variantNode("b-md", "Botón md", { size: "md", state: "normal" }),
          variantNode("b-sm", "Botón sm", { size: "sm", state: "normal" }),
          variantNode("b-sm-h", "Botón sm hover", { size: "sm", state: "hover" }),
          variantNode("b-lg", "Botón lg", { size: "lg", state: "normal" }),
          { type: "frame", id: "loose", name: "Suelto", width: 10, height: 10 },
        ],
      },
    },
  ]).doc;
}

const node = (doc: JavDocument, id: string) => locate(doc, id)!.node;

test("variantSetInfo: orden de capas, predeterminada primera y solo componentes válidos", () => {
  const doc = fixture();
  assert.ok(isVariantSet(node(doc, "set")));
  assert.ok(!isVariantSet(node(doc, "b-md")));
  const info = variantSetInfo(doc, "set")!;
  assert.equal(info.name, "Botón");
  assert.equal(info.page, doc.pages[0].id);
  assert.deepEqual(info.variants.map((v) => v.id), ["b-md", "b-sm", "b-sm-h", "b-lg"]);
  assert.deepEqual(info.variants[0].values, { size: "md", state: "normal" });
  assert.equal(variantSetInfo(doc, "b-md"), null);
  assert.equal(setOfVariant(doc, "b-sm")?.id, "set");
  assert.equal(setOfVariant(doc, "loose"), null);
  assert.deepEqual(variantSets(doc).map((s) => s.id), ["set"]);
});

test("variantSetInfo: una combinación repetida o incompleta (documento manipulado) no es una variante válida", () => {
  const doc = fixture();
  node(doc, "b-lg").variant = { size: "md", state: "normal" };
  node(doc, "b-sm-h").variant = { size: "sm" };
  const info = variantSetInfo(doc, "set")!;
  assert.deepEqual(info.variants.map((v) => v.id), ["b-md", "b-sm"]);
});

test("pickVariant: todos los pedidos, prioridad por eje, empate por orden y null", () => {
  const info = variantSetInfo(fixture(), "set")!;
  // Desde sm·hover a lg: no hay lg·hover → lg·normal.
  assert.equal(pickVariant(info, { size: "sm", state: "hover" }, { size: "lg" })?.id, "b-lg");
  // Desde md·normal a hover: conserva lo que puede (sm·hover es la única hover).
  assert.equal(pickVariant(info, { size: "md", state: "normal" }, { state: "hover" })?.id, "b-sm-h");
  // Desde sm·hover a sm: conserva hover.
  assert.equal(pickVariant(info, { size: "sm", state: "hover" }, { size: "sm" })?.id, "b-sm-h");
  // Desde lg·hover (imaginario) a normal: el primer eje pesa más → lg·normal.
  assert.equal(pickVariant(info, { size: "lg", state: "hover" }, { state: "normal" })?.id, "b-lg");
  // Sin nada en común: el primero en orden de capas con normal.
  assert.equal(pickVariant(info, {}, { state: "normal" })?.id, "b-md");
  assert.equal(pickVariant(info, {}, { size: "lg", state: "hover" }), null);
  assert.equal(pickVariant(info, {}, { otro: "x" }), null);
});

test("usedValues: valores con al menos una variante", () => {
  const info = variantSetInfo(fixture(), "set")!;
  assert.deepEqual([...usedValues(info, "size")].sort(), ["lg", "md", "sm"]);
  assert.deepEqual([...usedValues(info, "state")].sort(), ["hover", "normal"]);
  assert.deepEqual([...usedValues(info, "nada")], []);
});

test("layerPath/matchLayer: nombres repetidos con ordinal, sin nombre usa el tipo y tipo distinto no casa", () => {
  const a: JavNode = {
    type: "frame",
    id: "a",
    children: [
      { type: "text", id: "a1", name: "Etiqueta", text: "1" },
      { type: "text", id: "a2", name: "Etiqueta", text: "2" },
      { type: "rect", id: "a3" },
      { type: "frame", id: "a4", name: "Caja/#raro", children: [{ type: "icon", id: "a5", name: "Icono" }] },
    ],
  };
  const b: JavNode = {
    type: "frame",
    id: "b",
    children: [
      { type: "rect", id: "b0", name: "Fondo" },
      { type: "text", id: "b1", name: "Etiqueta", text: "x" },
      { type: "rect", id: "b2", name: "Etiqueta" },
      { type: "rect", id: "b3" },
      { type: "frame", id: "b4", name: "Caja/#raro", children: [{ type: "icon", id: "b5", name: "Icono" }] },
    ],
  };
  assert.equal(layerPath(a, "a2"), "Etiqueta#1");
  assert.equal(layerPath(a, "a3"), "rect#0");
  assert.equal(layerPath(a, "a5"), "Caja%2F%23raro#0/Icono#0");
  assert.equal(layerPath(a, "a"), null);
  assert.equal(layerPath(a, "nada"), null);
  assert.equal(matchLayer(a, "a1", b), "b1");
  // La segunda «Etiqueta» de b es un rect: mismo camino, tipo distinto.
  assert.equal(matchLayer(a, "a2", b), null);
  assert.equal(matchLayer(a, "a3", b), "b3");
  assert.equal(matchLayer(a, "a5", b), "b5");
  assert.equal(matchLayer(a, "nada", b), null);
});

test("matchLayer entre variantes hechas duplicando", () => {
  const doc = fixture();
  assert.equal(layerPath(node(doc, "b-md"), "b-md-label"), "Contenido#0/Etiqueta#0");
  assert.equal(matchLayer(node(doc, "b-md"), "b-md-label", node(doc, "b-lg")), "b-lg-label");
});

const touched = (entries: Record<string, number>) => new Map(Object.entries(entries));

test("checkVariantSets: documento válido sin errores ni avisos (salvo el hijo no componente)", () => {
  const doc = fixture();
  assert.deepEqual(checkVariantSets(doc, touched({})), { errors: [], warnings: [] });
  const r = checkVariantSets(doc, touched({ set: 0 }));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, ["«Suelto» está en el conjunto «Botón» pero no es un componente: no es una variante"]);
});

test("checkVariantSets: variantSet en no-frame o en un componente", () => {
  const doc = fixture();
  node(doc, "b-md-label").variantSet = { axes: [{ id: "a", name: "A", values: ["x"] }] };
  node(doc, "b-sm").variantSet = { axes: [{ id: "a", name: "A", values: ["x"] }] };
  const r = checkVariantSets(doc, touched({ "b-md-label": 1, "b-sm": 2 }));
  assert.deepEqual(r.errors, [
    { opIndex: 1, message: 'variantSet: solo un frame que no es componente puede ser un conjunto de variantes (tipo "text")' },
    { opIndex: 2, message: 'variantSet: solo un frame que no es componente puede ser un conjunto de variantes (tipo "frame")' },
  ]);
});

test("checkVariantSets: conjunto dentro de un componente", () => {
  const doc = fixture();
  node(doc, "b-md-content").variantSet = { axes: [{ id: "a", name: "A", values: ["x"] }] };
  const r = checkVariantSets(doc, touched({ "b-md-content": 3 }));
  assert.deepEqual(r.errors, [
    { opIndex: 3, message: "variantSet: «Contenido» está dentro del componente «Botón md»; un conjunto de variantes va fuera de los componentes" },
  ]);
});

test("checkVariantSets: variante sin valor, clave que no es eje, valor fuera del eje", () => {
  const doc = fixture();
  node(doc, "b-sm").variant = { size: "sm" };
  node(doc, "b-sm-h").variant = { size: "sm", state: "hover", color: "rojo" };
  node(doc, "b-lg").variant = { size: "xl", state: "normal" };
  const r = checkVariantSets(doc, touched({ "b-sm": 0, "b-sm-h": 1, "b-lg": 2 }));
  assert.deepEqual(r.errors.map((e) => e.message), [
    '«Botón sm» no tiene valor para "state" en el conjunto «Botón»; añade "variant": {"state": "normal"}',
    '«Botón sm hover»: "color" no es una propiedad de variante de «Botón» (ejes: size, state)',
    '«Botón lg»: "xl" no es un valor de "size" (valores: sm, md, lg)',
  ]);
});

test("checkVariantSets: combinación repetida (también con la otra después en capas)", () => {
  const doc = fixture();
  node(doc, "b-md").variant = { size: "lg", state: "normal" };
  const r = checkVariantSets(doc, touched({ "b-md": 4 }));
  assert.deepEqual(r.errors, [
    { opIndex: 4, message: "«Botón md» y «Botón lg» tienen la misma combinación (size=lg, state=normal); cada variante necesita una distinta" },
  ]);
});

test("checkVariantSets: más de 64 variantes", () => {
  const doc = fixture();
  const set = node(doc, "set");
  set.variantSet = { axes: [{ id: "n", name: "N", values: ["x"] }] };
  set.children = Array.from({ length: MAX_SET_VARIANTS + 1 }, (_, i) => variantNode(`v${i}`, `V${i}`, { n: "x" }));
  const r = checkVariantSets(doc, touched({ set: 0 }));
  assert.equal(r.errors[0].message, "el conjunto «Botón» tiene 65 variantes; máximo 64");
});

test("checkVariantSets: variant fuera de sitio se quita con aviso (solo si está tocado)", () => {
  const doc = fixture();
  node(doc, "loose").variant = { size: "sm" };
  node(doc, "b-md-label").variant = { size: "sm" };
  let r = checkVariantSets(doc, touched({}));
  assert.deepEqual(r.warnings, []);
  assert.ok(node(doc, "loose").variant);
  r = checkVariantSets(doc, touched({ loose: 0, "b-md-label": 1 }));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, [
    "«Suelto» está en el conjunto «Botón» pero no es un componente: no es una variante",
    "variant ignorado en «Etiqueta»: no es un componente dentro de un conjunto de variantes",
    "variant ignorado en «Suelto»: no es un componente dentro de un conjunto de variantes",
  ]);
  assert.equal(node(doc, "loose").variant, undefined);
  assert.equal(node(doc, "b-md-label").variant, undefined);
});

test("checkVariantSets: lo no tocado no da error", () => {
  const doc = fixture();
  node(doc, "b-lg").variant = { size: "xl", state: "normal" };
  assert.deepEqual(checkVariantSets(doc, touched({ "b-md": 0 })).errors, []);
});

test("checkVariantSets: 10 000 nodos en menos de 50 ms", () => {
  const doc = fixture();
  const children: JavNode[] = [];
  for (let i = 0; i < 2000; i++) {
    children.push({ type: "frame", id: `f${i}`, children: Array.from({ length: 4 }, (_, j) => ({ type: "rect", id: `r${i}-${j}` }) as JavNode) });
  }
  doc.pages[0].children.push(...children);
  const marks = touched({ set: 0, "b-md": 0, f10: 0 });
  checkVariantSets(doc, marks);
  const start = performance.now();
  checkVariantSets(doc, marks);
  assert.ok(performance.now() - start < 50);
});
