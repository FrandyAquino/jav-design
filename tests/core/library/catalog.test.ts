import assert from "node:assert/strict";
import { test } from "node:test";
import { canContain, clickTarget, dropTarget, kitInDocument, kitMatcher, matchesQuery, type Rect } from "../../../src/core/library/catalog.ts";
import { kitDocument } from "../../../src/core/library/kits.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

const frame = (id: string, extra: Partial<JavNode> = {}): JavNode => ({ id, type: "frame", ...extra });

const leaf = (id: string): JavNode => ({ id, type: "rect" });

function sample(): JavDocument {
  const doc = starterDocument();
  doc.pages[0]!.children = [
    frame("B", { reusable: true, children: [frame("b-inner")] }),
    frame("A", { reusable: true, children: [{ id: "a-use-b", type: "instance", ref: "B" }, frame("a-inner")] }),
    frame("C", { reusable: true, children: [frame("c-inner")] }),
    frame("page", {
      children: [
        frame("hflow", { layout: "horizontal", children: [leaf("h1"), leaf("h2")] }),
        frame("vflow", { layout: "vertical", children: [leaf("v1"), leaf("v2")] }),
        { id: "txt", type: "text", text: "hola" },
        { id: "inst", type: "instance", ref: "C" },
      ],
    }),
  ];
  return doc;
}

const RECTS: Record<string, Rect> = {
  page: { x: 0, y: 0, w: 1000, h: 800 },
  hflow: { x: 100, y: 100, w: 200, h: 50 },
  h1: { x: 100, y: 100, w: 100, h: 50 },
  h2: { x: 200, y: 100, w: 100, h: 50 },
  vflow: { x: 500, y: 100, w: 100, h: 200 },
  v1: { x: 500, y: 100, w: 100, h: 100 },
  v2: { x: 500, y: 200, w: 100, h: 100 },
};
const rectOf = (id: string) => RECTS[id] ?? null;
const SIZE = { w: 40, h: 20 };

test("canContain: solo frames, no dentro de instancias", () => {
  const doc = sample();
  assert.equal(canContain(doc, "page"), true);
  assert.equal(canContain(doc, "txt"), false);
  assert.equal(canContain(doc, "inst"), false);
  assert.equal(canContain(doc, "inst/c-inner"), false);
  assert.equal(canContain(doc, "nope"), false);
});

test("canContain: ciclo directo y transitivo", () => {
  const doc = sample();
  assert.equal(canContain(doc, "C", "C"), false);
  assert.equal(canContain(doc, "c-inner", "C"), false);
  assert.equal(canContain(doc, "C", "A"), true);
  // A usa B: una instancia de A dentro de B (o de lo que B contiene) crearía un ciclo.
  assert.equal(canContain(doc, "B", "A"), false);
  assert.equal(canContain(doc, "b-inner", "A"), false);
  assert.equal(canContain(doc, "A", "B"), true);
  assert.equal(canContain(doc, "page", "A"), true);
});

test("dropTarget: raíz cuando no hay path", () => {
  const t = dropTarget(sample(), [], { x: 300, y: 200 }, SIZE, rectOf);
  assert.deepEqual(t, { parent: null, x: 280, y: 190 });
});

test("dropTarget: frame libre, relativo al padre y centrado", () => {
  const t = dropTarget(sample(), ["page"], { x: 300, y: 200 }, SIZE, rectOf);
  assert.deepEqual(t, { parent: "page", x: 280, y: 190 });
  const nested = dropTarget(sample(), ["page", "hflow", "h1"], { x: 120, y: 110 }, SIZE, rectOf);
  assert.equal(nested.parent, "hflow"); // h1 no es frame: el más profundo válido es hflow
});

test("dropTarget: auto layout horizontal, índice y marker", () => {
  const doc = sample();
  const first = dropTarget(doc, ["page", "hflow"], { x: 120, y: 120 }, SIZE, rectOf);
  assert.deepEqual(first, { parent: "hflow", index: 0, marker: { x: 100, y: 100, w: 0, h: 50 } });
  const second = dropTarget(doc, ["page", "hflow"], { x: 180, y: 120 }, SIZE, rectOf);
  assert.equal(second.index, 1);
  assert.deepEqual(second.marker, { x: 200, y: 100, w: 0, h: 50 });
  const end = dropTarget(doc, ["page", "hflow"], { x: 290, y: 120 }, SIZE, rectOf);
  assert.equal(end.index, undefined);
  assert.deepEqual(end.marker, { x: 300, y: 100, w: 0, h: 50 });
});

test("dropTarget: auto layout vertical, índice y marker", () => {
  const doc = sample();
  const t = dropTarget(doc, ["page", "vflow"], { x: 520, y: 140 }, SIZE, rectOf);
  assert.deepEqual(t, { parent: "vflow", index: 0, marker: { x: 500, y: 100, w: 100, h: 0 } });
  const end = dropTarget(doc, ["page", "vflow"], { x: 520, y: 290 }, SIZE, rectOf);
  assert.equal(end.index, undefined);
  assert.deepEqual(end.marker, { x: 500, y: 300, w: 100, h: 0 });
});

test("dropTarget: auto layout con un hijo visible:false usa el índice de la lista completa", () => {
  const doc = sample();
  const vflow = doc.pages[0]!.children.find((n) => n.id === "page")!.children!.find((n) => n.id === "vflow")!;
  vflow.children = [leaf("v1"), { ...leaf("vh"), visible: false }, leaf("v2")];
  // Antes de v2: el oculto queda por delante, así que el índice es 2 (no 1).
  const mid = dropTarget(doc, ["page", "vflow"], { x: 520, y: 240 }, SIZE, rectOf);
  assert.equal(mid.index, 2);
  assert.deepEqual(mid.marker, { x: 500, y: 200, w: 100, h: 0 });
  const first = dropTarget(doc, ["page", "vflow"], { x: 520, y: 120 }, SIZE, rectOf);
  assert.equal(first.index, 0);
  // Al final no hay índice; el marker sale del último visible.
  const end = dropTarget(doc, ["page", "vflow"], { x: 520, y: 290 }, SIZE, rectOf);
  assert.equal(end.index, undefined);
  assert.deepEqual(end.marker, { x: 500, y: 300, w: 100, h: 0 });
});

test("dropTarget: en auto layout un hijo con x/y sigue en flujo (no se trata como absoluto)", () => {
  const doc = sample();
  const hflow = doc.pages[0]!.children.find((n) => n.id === "page")!.children!.find((n) => n.id === "hflow")!;
  hflow.children = [{ ...leaf("h1"), x: 900, y: 900 }, leaf("h2")];
  const t = dropTarget(doc, ["page", "hflow"], { x: 180, y: 120 }, SIZE, rectOf);
  assert.equal(t.index, 1);
  assert.deepEqual(t.marker, { x: 200, y: 100, w: 0, h: 50 });
});

test("dropTarget: descarta nodos dentro de instancia y no-frames", () => {
  const t = dropTarget(sample(), ["page", "inst", "inst/c-inner"], { x: 50, y: 50 }, SIZE, rectOf);
  assert.equal(t.parent, "page");
  const onText = dropTarget(sample(), ["page", "txt"], { x: 50, y: 50 }, SIZE, rectOf);
  assert.equal(onText.parent, "page");
});

test("dropTarget: ciclos devuelven el ancestro válido o la raíz", () => {
  const doc = sample();
  // Instancia de C soltada en C/c-inner: no hay ancestro válido -> raíz.
  assert.equal(dropTarget(doc, ["C", "c-inner"], { x: 0, y: 0 }, SIZE, rectOf, "C").parent, null);
  // Instancia de A sobre B/b-inner: raíz.
  assert.equal(dropTarget(doc, ["B", "b-inner"], { x: 0, y: 0 }, SIZE, rectOf, "A").parent, null);
  // Instancia de C sobre page/hflow/h1: hflow es válido (C no está en su cadena).
  assert.equal(dropTarget(doc, ["page", "hflow", "h1"], { x: 0, y: 0 }, SIZE, rectOf, "C").parent, "hflow");
});

test("clickTarget: selección vacía o múltiple va a la raíz en el centro", () => {
  const doc = sample();
  assert.deepEqual(clickTarget(doc, [], { x: 400, y: 300 }, SIZE, rectOf), { parent: null, x: 380, y: 290 });
  assert.equal(clickTarget(doc, ["page", "hflow"], { x: 400, y: 300 }, SIZE, rectOf).parent, null);
});

test("clickTarget: frame libre seleccionado, centrado y relativo", () => {
  const t = clickTarget(sample(), ["page"], { x: 400, y: 300 }, SIZE, rectOf);
  assert.deepEqual(t, { parent: "page", x: 380, y: 290 });
});

test("clickTarget: punto fuera del frame destino usa el centro del frame", () => {
  const t = clickTarget(sample(), ["hflow"], { x: 900, y: 700 }, SIZE, rectOf);
  // hflow es auto layout -> al final, sin coordenadas.
  assert.deepEqual(t, { parent: "hflow" });
  const free = sample();
  const outside = clickTarget(free, ["page"], { x: 5000, y: 5000 }, SIZE, rectOf);
  assert.deepEqual(outside, { parent: "page", x: 480, y: 390 });
});

test("clickTarget: hijo de auto layout inserta justo después", () => {
  const t = clickTarget(sample(), ["h1"], { x: 0, y: 0 }, SIZE, rectOf);
  assert.deepEqual(t, { parent: "hflow", index: 1 });
  const last = clickTarget(sample(), ["v2"], { x: 0, y: 0 }, SIZE, rectOf);
  assert.deepEqual(last, { parent: "vflow", index: 2 });
});

test("clickTarget: nodo no frame en frame libre va a su padre", () => {
  const t = clickTarget(sample(), ["txt"], { x: 400, y: 300 }, SIZE, rectOf);
  assert.equal(t.parent, "page");
  assert.equal(t.index, undefined);
  assert.equal(t.x, 380);
});

test("clickTarget: frame que crearía ciclo sube al ancestro válido", () => {
  const doc = sample();
  assert.equal(clickTarget(doc, ["c-inner"], { x: 0, y: 0 }, SIZE, rectOf, "C").parent, null);
  assert.equal(clickTarget(doc, ["inst/c-inner"], { x: 0, y: 0 }, SIZE, rectOf).parent, "page");
});

test("matchesQuery: sin mayúsculas ni tildes, todas las palabras", () => {
  assert.equal(matchesQuery("Encabezado de sección", "SECCION"), true);
  assert.equal(matchesQuery("Encabezado de sección", "encabezado seccion"), true);
  assert.equal(matchesQuery("Encabezado de sección", "botón"), false);
  assert.equal(matchesQuery("arrow-right", "arrow right"), true);
  assert.equal(matchesQuery("arrow-left", "arrow right"), false);
  assert.equal(matchesQuery("Jav/Button", "jav button"), true);
  assert.equal(matchesQuery("lo que sea", ""), true);
  assert.equal(matchesQuery("lo que sea", "  - "), true);
});

test("kitInDocument: el documento inicial tiene Jav y no shadcn", () => {
  const doc = starterDocument();
  assert.equal(kitInDocument(doc, "jav"), true);
  assert.equal(kitInDocument(doc, "shadcn"), false);
  assert.equal(kitInDocument(doc, "nope"), false);
});

test("Librerías consulta el kit completo y los ids ocupados aunque la página de trabajo esté vacía", () => {
  const doc = kitDocument("arc", "Proyecto");
  doc.pages.push({ id: "page-2", name: "Página 2", children: [] });
  const has = kitMatcher(doc);
  assert.ok(has("arc"));
  assert.ok(has("arc-forms"));
  assert.equal(has("shadcn"), false);
  const partial = kitMatcher({ ...doc, pages: [
    { ...doc.pages[0], children: doc.pages[0].children.filter(n => n.id !== "arc-forms-kit") },
    { ...doc.pages[1], children: [leaf("sh-button")] },
  ] });
  assert.equal(partial("arc"), false);
  assert.ok(partial("shadcn"));
  assert.equal(has("shadcn"), false);
});

test("dropTarget: en auto layout salta los hijos absolutos (índice y línea) (spec 015)", () => {
  const doc = sample();
  const hflow = doc.pages[0]!.children.find((n) => n.id === "page")!.children!.find((n) => n.id === "hflow")!;
  // h0 es absoluto y su caja está delante de h1: no cuenta como destino.
  hflow.children = [{ ...leaf("h0"), absolute: true, x: 0, y: 0 }, leaf("h1"), leaf("h2")];
  const rects = (id: string) => (id === "h0" ? { x: 100, y: 100, w: 20, h: 20 } : rectOf(id));
  const first = dropTarget(doc, ["page", "hflow"], { x: 105, y: 120 }, SIZE, rects);
  assert.equal(first.index, 1);
  assert.deepEqual(first.marker, { x: 100, y: 100, w: 0, h: 50 });
  // Absoluto al final: la línea de «al final» sale tras el último hijo en flujo.
  hflow.children = [leaf("h1"), leaf("h2"), { ...leaf("h0"), absolute: true, x: 0, y: 0 }];
  const end = dropTarget(doc, ["page", "hflow"], { x: 290, y: 120 }, SIZE, (id) => (id === "h0" ? { x: 400, y: 100, w: 20, h: 20 } : rectOf(id)));
  assert.equal(end.index, undefined);
  assert.deepEqual(end.marker, { x: 300, y: 100, w: 0, h: 50 });
});

test("placeIn: padre libre desplazado suma su scroll; sin scroll, igual que antes (spec 017 · D9)", () => {
  const scrolled = (id: string): Rect | null => (id === "page" ? { ...RECTS.page!, scrollY: 300 } : rectOf(id));
  const plain = dropTarget(sample(), ["page"], { x: 300, y: 200 }, SIZE, rectOf);
  const drop = dropTarget(sample(), ["page"], { x: 300, y: 200 }, SIZE, scrolled);
  assert.deepEqual(drop, { parent: "page", x: plain.x, y: plain.y! + 300 });
  const click = clickTarget(sample(), ["page"], { x: 400, y: 300 }, SIZE, scrolled);
  assert.deepEqual(click, { parent: "page", x: 380, y: 590 });
  const both = (id: string): Rect | null => (id === "page" ? { ...RECTS.page!, scrollX: 120, scrollY: 0 } : rectOf(id));
  assert.deepEqual(dropTarget(sample(), ["page"], { x: 300, y: 200 }, SIZE, both), { parent: "page", x: 400, y: 190 });
  // En auto layout el scroll no cambia el índice ni la línea (cajas visuales en mundo).
  const flowScrolled = (id: string): Rect | null => (id === "hflow" ? { ...RECTS.hflow!, scrollX: 50 } : rectOf(id));
  assert.deepEqual(
    dropTarget(sample(), ["page", "hflow"], { x: 120, y: 110 }, SIZE, flowScrolled),
    dropTarget(sample(), ["page", "hflow"], { x: 120, y: 110 }, SIZE, rectOf),
  );
});
